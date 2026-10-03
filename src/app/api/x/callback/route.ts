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
// `x_reason` on errors; a token, a code or an X response body never appears in
// a query string or a log line — the log carries status + X's error code only.
//
// WHO OWNS AN X ACCOUNT
// XAccount.xUserId is unique and is the identity (handles rename). Linking is
// proof of control of that X account right now, so:
//   • the same Sigma user re-linking (after a disconnect, or to refresh
//     tokens) updates their row in place and keeps the poll cursor;
//   • a Sigma user linking a DIFFERENT X account than before replaces their
//     row — the old account's posts stop crediting them at the next poll,
//     which is the honest outcome of unlinking it;
//   • an X account currently linked to ANOTHER Sigma user is refused
//     (`already_linked`) — the other link has to be disconnected first;
//   • an X account whose link to another user was REVOKED moves to whoever
//     proves control now, carrying its stored posts with it (they are that X
//     account's posts; credit follows the account, not the abandoned link).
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
  const gate = rateLimit(`x:callback:${me.id}`, { max: 10, windowMs: 60_000 });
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

  let outcome: "connected" | "already_linked";
  try {
    outcome = await prisma.$transaction(async (tx) => {
      const byX = await tx.xAccount.findUnique({
        where: { xUserId: xme.id },
        select: { id: true, userId: true, revokedAt: true },
      });
      if (byX && byX.userId !== me.id && !byX.revokedAt) return "already_linked" as const;

      const mine = await tx.xAccount.findUnique({
        where: { userId: me.id },
        select: { id: true, xUserId: true },
      });
      if (mine && mine.xUserId !== xme.id) {
        // Switching X accounts — see the header. Cascade drops the old
        // account's posts and scores for this user.
        await tx.xAccount.delete({ where: { id: mine.id } });
      }

      if (byX && byX.userId !== me.id) {
        // Revoked elsewhere: the row (and its posts) moves to the user who
        // proved control now. The cursor resets so the first poll re-walks
        // the timeline from the earliest registration under the new owner.
        await tx.xAccount.update({
          where: { id: byX.id },
          data: { ...stored, userId: me.id, linkedAt: now, pollSinceId: null, lastPolledAt: null },
        });
        return "connected" as const;
      }

      await tx.xAccount.upsert({
        where: { userId: me.id },
        create: { ...stored, userId: me.id, linkedAt: now },
        update: { ...stored, linkedAt: now },
      });
      return "connected" as const;
    });
  } catch (e) {
    // P2002 here is two callbacks for the same X account racing; either way
    // the row is not in the state this request was promised.
    console.error(
      "[x/callback] XAccount write failed:",
      e instanceof Prisma.PrismaClientKnownRequestError ? e.code : e instanceof Error ? e.message : e
    );
    return fail("storage");
  }

  return redirectClearingOAuthCookie(origin, withXResult(next, outcome));
}
