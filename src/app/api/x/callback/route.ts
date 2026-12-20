// GET /api/x/callback — X sends the browser back here with `code` + `state`.
//
// Every exit is a 302 that EXPIRES the OAuth cookie (redirectClearingOAuthCookie),
// success or failure, so a cooperating browser cannot re-present the state. That
// is the browser's guarantee, not the server's: nothing here records a consumed
// state (see oauth.ts on why there is no table), so a client that ignores
// Set-Cookie can replay the same cookie for the cookie's 10-minute `iat` window.
// What bounds that replay is (a) X's authorization code being single-use — a
// replayed REAL code fails the exchange with invalid_grant — and (b) the per-user
// rate limit below, so a loop of bogus codes cannot spend app-authenticated
// POSTs at X's token endpoint unmetered. Outcomes reach the
// profile button as `?x=connected | already_linked | error` with a short
// `x_reason` on errors (`bound_to_other_x` among them, below); a token, a code or an X response body never appears in
// a query string or a log line — the log carries status + X's error code only.
//
// WHO OWNS AN X ACCOUNT — THE BINDING IS FOREVER (2026-10-17;
// docs/pre-launch-marketing-2026-10-17.md §3.5; X_AUTHORIZATION_SPEC §3.5)
// Pre-launch marketing is keyed on the HASHTAG, scored by the grind pull and
// attributed through XAccountLink — so this callback now writes that link
// beside XAccount, and the link's rule wins: one X account per Sigma account
// AND one Sigma account per X account, across live and unlinked rows,
// because "grind with A, bank the score, unlink, rebind A to a second
// account, grind again" is the laundering vector the spec closes. Branch by
// branch, every refusal BEFORE any write:
//   • a link (live or unlinked) for ME and a DIFFERENT X account → refused,
//     `x_reason=bound_to_other_x`: a Sigma account can no longer switch X
//     accounts (§3.10 #16 — the founder confirms or corrects, §5 Q4);
//   • a link for ANOTHER user and THIS X account, live or unlinked →
//     `already_linked`. This REPLACES XAccount's old "a revoked X account
//     moves to whoever proves control now": an XAccount row of another user,
//     revoked or not, is `already_linked` too, so the two tables cannot
//     disagree about who an X account belongs to;
//   • the same pair → the link's `unlinkedAt` is cleared (a re-link resumes
//     the original attribution) and XAccount is updated in place, keeping
//     the poll cursor;
//   • no link yet → one is created. A user with a pre-link XAccount for a
//     different X account (linked before this rule) still replaces that row
//     — the legacy switch — and is bound to the new account from here on.
// A P2002 on either XAccountLink index (two callbacks racing) is re-read and
// mapped to those outcomes, never to `storage`. Then BACK-ATTRIBUTION: every
// GrindScore row for this X author that has no owner (or is already mine)
// gets my userId, so posts tagged before I connected count from now on
// (spec §6.6) — never a row another account owns.
//
// Node runtime: node:crypto (HMAC verify, AES-GCM) and Prisma.

import type { NextRequest } from "next/server";
import { Prisma } from "@prisma/client";
import { getCurrentUser } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { rateLimit } from "@/lib/rateLimit";
import {
  X_OAUTH_COOKIE,
  XOAuthError,
  exchangeCodeForTokens,
  fetchXMe,
  openOAuthCookie,
  stateMatches,
  xOAuthConfig,
  xRedirectUri,
} from "@/lib/marketing/x/oauth";
import { encryptXToken } from "@/lib/marketing/x/tokenCrypto";
import { redirectClearingOAuthCookie, safeNextPath, withXResult } from "../_lib/redirect";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const url = new URL(req.url);
  const origin = url.origin;
  const cfg = xOAuthConfig();
  const me = await getCurrentUser();

  // Open the cookie before anything else so a valid `next` is honoured even
  // on the failure paths. A missing/forged/expired cookie yields null, and
  // the destination falls back to the user's own profile.
  const cookie = cfg ? openOAuthCookie(req.cookies.get(X_OAUTH_COOKIE)?.value, cfg.clientSecret) : null;
  const next = safeNextPath(cookie?.next) ?? (me ? `/profile/${me.username}` : "/feed");
  const fail = (reason: string) => redirectClearingOAuthCookie(origin, withXResult(next, "error", reason));

  if (!me) {
    // The session was lost between connect and callback (cookie cleared,
    // signed out in another tab). Nothing to attach the account to.
    return redirectClearingOAuthCookie(origin, withXResult("/login", "error", "unauthenticated"));
  }

  // One human completes one callback per connect; a loop of callbacks with a
  // replayed cookie is a broken or abusive client, and each one spends an
  // app-authenticated POST at X's token endpoint. Same cap as /api/x/connect.
  // Denied via the 302 contract, not a JSON 429 — this is a top-level
  // navigation, and the cookie must still be expired on the way out.
  const gate = await rateLimit(`x:callback:${me.id}`, { max: 10, windowMs: 60_000 });
  if (!gate.ok) return fail("rate_limited");

  if (!cfg) return fail("not_configured");

  // X reports a declined consent screen as ?error=access_denied — no code,
  // nothing to exchange.
  const xError = url.searchParams.get("error");
  if (xError) return fail(xError === "access_denied" ? "denied" : "provider");

  if (!cookie) return fail("state");
  if (!stateMatches(url.searchParams.get("state"), cookie.state)) return fail("state");
  const code = url.searchParams.get("code");
  if (!code) return fail("no_code");

  let tokens;
  try {
    tokens = await exchangeCodeForTokens({
      code,
      verifier: cookie.verifier,
      redirectUri: xRedirectUri(origin, cfg),
      cfg,
    });
  } catch (e) {
    if (e instanceof XOAuthError) {
      console.error(`[x/callback] token exchange failed: status=${e.status} code=${e.code ?? "-"}`);
    } else {
      console.error("[x/callback] token exchange threw:", e instanceof Error ? e.message : e);
    }
    return fail("exchange");
  }

  let xme;
  try {
    xme = await fetchXMe({ accessToken: tokens.accessToken });
  } catch (e) {
    console.error(
      "[x/callback] /2/users/me failed:",
      e instanceof XOAuthError ? `status=${e.status}` : e instanceof Error ? e.message : e
    );
    return fail("profile");
  }

  const now = new Date();
  // Envelope both tokens BEFORE the transaction so a key problem surfaces as
  // a thrown XTokenKeyMissingError here, with no half-written row.
  let stored: Omit<Prisma.XAccountUncheckedCreateInput, "id" | "userId" | "linkedAt">;
  try {
    stored = {
      xUserId: xme.id,
      handle: xme.username,
      handleLower: xme.username.toLowerCase(),
      accessToken: encryptXToken(tokens.accessToken),
      refreshToken: tokens.refreshToken ? encryptXToken(tokens.refreshToken) : null,
      tokenExpiresAt: tokens.expiresAt,
      scopes: tokens.scope,
      revokedAt: null,
      lastPollError: null,
    };
  } catch (e) {
    console.error("[x/callback] could not envelope tokens:", e instanceof Error ? e.message : e);
    return fail("storage");
  }

  let outcome: "connected" | "already_linked" | "bound_to_other_x";
  try {
    outcome = await prisma.$transaction(async (tx) => {
      // ── The binding first: refusals before any write (header). ──
      const [linkMine, linkX] = await Promise.all([
        tx.xAccountLink.findUnique({ where: { userId: me.id }, select: { xUserId: true } }),
        tx.xAccountLink.findUnique({ where: { xUserId: xme.id }, select: { userId: true } }),
      ]);
      if (linkMine && linkMine.xUserId !== xme.id) return "bound_to_other_x" as const;
      if (linkX && linkX.userId !== me.id) return "already_linked" as const;

      const byX = await tx.xAccount.findUnique({
        where: { xUserId: xme.id },
        select: { id: true, userId: true },
      });
      // Another user's XAccount for this X account, revoked or not: the
      // revoked-move is gone — the X account stays theirs.
      if (byX && byX.userId !== me.id) return "already_linked" as const;

      const mine = await tx.xAccount.findUnique({
        where: { userId: me.id },
        select: { id: true, xUserId: true },
      });
      if (mine && mine.xUserId !== xme.id) {
        // The LEGACY switch: an XAccount from before the binding existed (no
        // link, checked above). Cascade drops the old account's posts and
        // scores for this user — the honest outcome of leaving it — and the
        // link written below binds this account from now on.
        await tx.xAccount.delete({ where: { id: mine.id } });
      }

      await tx.xAccount.upsert({
        where: { userId: me.id },
        create: { ...stored, userId: me.id, linkedAt: now },
        update: { ...stored, linkedAt: now },
      });
      if (linkMine) {
        // The same pair: resume the original attribution.
        await tx.xAccountLink.update({
          where: { userId: me.id },
          data: { handle: xme.username, unlinkedAt: null },
        });
      } else {
        await tx.xAccountLink.create({
          data: { userId: me.id, xUserId: xme.id, handle: xme.username, linkedAt: now },
        });
      }
      // Back-attribution (spec §6.6): unowned rows, or rows already mine —
      // never one another account owns.
      await tx.grindScore.updateMany({
        where: { xAuthorId: xme.id, OR: [{ userId: null }, { userId: me.id }] },
        data: { userId: me.id },
      });
      return "connected" as const;
    });
  } catch (e) {
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002") {
      // Two callbacks raced on an index. Re-read the binding the other one
      // wrote and answer what it means for THIS request — never `storage`.
      const raced = await classifyBindingRace(me.id, xme.id).catch(() => null);
      if (raced) return finish(raced);
    }
    console.error(
      "[x/callback] X binding write failed:",
      e instanceof Prisma.PrismaClientKnownRequestError ? e.code : e instanceof Error ? e.message : e
    );
    return fail("storage");
  }

  return finish(outcome);

  function finish(o: "connected" | "already_linked" | "bound_to_other_x") {
    if (o === "bound_to_other_x") return fail("bound_to_other_x");
    return redirectClearingOAuthCookie(origin, withXResult(next, o));
  }
}

/** After a P2002: what the binding that won the race says about (me, x). */
async function classifyBindingRace(
  userId: string,
  xUserId: string
): Promise<"connected" | "already_linked" | "bound_to_other_x" | null> {
  const [mine, theirs] = await Promise.all([
    prisma.xAccountLink.findUnique({ where: { userId }, select: { xUserId: true } }),
    prisma.xAccountLink.findUnique({ where: { xUserId }, select: { userId: true } }),
  ]);
  if (mine && mine.xUserId !== xUserId) return "bound_to_other_x";
  if (theirs && theirs.userId !== userId) return "already_linked";
  if (mine && mine.xUserId === xUserId) return "connected";
  // An XAccount index fired instead (the other table): the same reading.
  const byX = await prisma.xAccount.findUnique({ where: { xUserId }, select: { userId: true } });
  if (byX && byX.userId !== userId) return "already_linked";
  return null;
}
