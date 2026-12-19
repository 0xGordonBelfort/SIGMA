// GET /api/x/me — the viewer's own X link, for the profile button and the
// leaderboard footer.
//
//   { connected, handle, xUserId, linkedAt, wallet, configured }
//
// `wallet` is the address a snapshot leaf would pay this user on `?chain=`
// (default solana) — the same resolveWalletForUser the poll uses, so the
// modal's "your X handle is linked to your Sigma wallet" names the wallet
// that will actually be in the tree. `configured` lets the button render an
// honest disabled state on a deployment with no X app credentials instead of
// a click that 503s.
//
// Never returns a token, encrypted or not — the select below cannot reach
// those columns.

import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { rateLimit, rateLimited } from "@/lib/rateLimit";
import { resolveWalletForUser } from "@/lib/marketing/campaigns";
import { isXOAuthConfigured } from "@/lib/marketing/x/oauth";
import { isXTokenCryptoConfigured } from "@/lib/marketing/x/tokenCrypto";
import { SIGMA_CHAINS, type SigmaChain } from "@/lib/wallets/chains";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function parseChain(raw: string | null): SigmaChain | null {
  if (raw === null || raw === "") return "solana";
  return (SIGMA_CHAINS as readonly string[]).includes(raw) ? (raw as SigmaChain) : null;
}

export async function GET(req: Request) {
  const me = await getCurrentUser();
  if (!me) {
    return NextResponse.json({ error: "UNAUTHENTICATED" }, { status: 401 });
  }
  // Read on mount by the profile button and the board footer; generous, but
  // a client re-rendering in a loop should not become two queries per tick.
  const gate = await rateLimit(`x:me:${me.id}`, { max: 60, windowMs: 60_000 });
  if (!gate.ok) return rateLimited(gate.retryAfterMs);

  const chain = parseChain(new URL(req.url).searchParams.get("chain"));
  if (!chain) {
    return NextResponse.json({ error: "BAD_CHAIN" }, { status: 400 });
  }

  const [row, wallet] = await Promise.all([
    prisma.xAccount.findUnique({
      where: { userId: me.id },
      select: { handle: true, xUserId: true, linkedAt: true, revokedAt: true },
    }),
    resolveWalletForUser(me.id, chain),
  ]);
  const connected = !!row && !row.revokedAt;

  return NextResponse.json({
    connected,
    handle: connected ? row.handle : null,
    xUserId: connected ? row.xUserId : null,
    linkedAt: connected ? row.linkedAt.toISOString() : null,
    chain,
    wallet,
    configured: isXOAuthConfigured() && isXTokenCryptoConfigured(),
  });
}
