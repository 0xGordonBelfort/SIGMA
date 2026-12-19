// DELETE /api/x/disconnect — unlink the viewer's X account.
//
// Best-effort revoke at X first (refresh token, then access token — revoking
// the refresh token is what actually ends the grant), then the row is marked
// revoked and its tokens are blanked. The row is NOT deleted: XPost history
// survives (schema comment on XAccount), the leaderboard shows the user's
// points without a handle, and a re-connect of the same X account updates the
// row in place.
//
// `accessToken` is a required column, so "nulled" means an empty string:
// decryptXToken("") is null exactly like a missing envelope, and the poll
// never loads a revoked row anyway (`revokedAt IS NULL`).
//
// Always 200 { ok: true } once the row is written — a failed revoke at X is
// logged, not surfaced: a token Sigma no longer holds cannot be used by Sigma,
// which is the guarantee the user is asking for.
//
// THE BINDING (XAccountLink, 2026-10-17 — docs/pre-launch-marketing-
// 2026-10-17.md §3.5) is soft-released: `unlinkedAt` is stamped, the row
// stays, and the X account stays bound to this Sigma account for good
// (X_AUTHORIZATION_SPEC §3.5 — it can never bind to another account, and
// re-connecting the same X account clears the stamp). Score already earned
// stays attached: the grind pull attributes through live AND unlinked links.
// Disconnecting stops Sigma holding a token; it does not take back points.
//
// Node runtime: AES-GCM decrypt (node:crypto) + Prisma.

import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { rateLimit, rateLimited } from "@/lib/rateLimit";
import { revokeXToken } from "@/lib/marketing/x/oauth";
import { decryptXToken } from "@/lib/marketing/x/tokenCrypto";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function DELETE() {
  const me = await getCurrentUser();
  if (!me) {
    return NextResponse.json({ error: "UNAUTHENTICATED" }, { status: 401 });
  }
  const gate = await rateLimit(`x:disconnect:${me.id}`, { max: 10, windowMs: 60_000 });
  if (!gate.ok) return rateLimited(gate.retryAfterMs);

  // The soft release first — idempotent, and true whatever the token row says.
  await prisma.xAccountLink.updateMany({
    where: { userId: me.id, unlinkedAt: null },
    data: { unlinkedAt: new Date() },
  });

  const row = await prisma.xAccount.findUnique({
    where: { userId: me.id },
    select: { id: true, accessToken: true, refreshToken: true, revokedAt: true },
  });
  if (!row || row.revokedAt) {
    return NextResponse.json({ ok: true, wasConnected: false });
  }

  // Unreadable envelopes (rotated key) yield null and are simply skipped —
  // there is nothing to hand X, and the row is blanked regardless.
  const refresh = decryptXToken(row.refreshToken);
  const access = decryptXToken(row.accessToken);
  let revokedAtX = false;
  if (refresh) revokedAtX = await revokeXToken({ token: refresh, tokenTypeHint: "refresh_token" });
  if (access) revokedAtX = (await revokeXToken({ token: access, tokenTypeHint: "access_token" })) || revokedAtX;
  if ((refresh || access) && !revokedAtX) {
    console.warn(`[x/disconnect] X did not acknowledge revoke for xAccount ${row.id}; tokens blanked locally`);
  }

  await prisma.xAccount.update({
    where: { id: row.id },
    data: {
      revokedAt: new Date(),
      accessToken: "",
      refreshToken: null,
      tokenExpiresAt: null,
    },
  });

  return NextResponse.json({ ok: true, wasConnected: true, revokedAtX });
}
