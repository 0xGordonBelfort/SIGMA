// GET /api/x/connect — start the X OAuth 2.0 (PKCE) round trip.
//
// Signed-in users only: the callback has to attach the X account to a Sigma
// user, and starting the dance for an anonymous browser would end in a
// consent screen whose result nobody can store. Config gaps answer 503, not a
// redirect — sending someone to X when the token exchange or the token store
// cannot complete is worse than saying so up front.
//
// State + PKCE verifier go into the signed httpOnly cookie
// (src/lib/marketing/x/oauth.ts). The optional `next` path is validated HERE,
// before sealing, so the callback can follow it without re-deriving trust.
//
// Node runtime: node:crypto (PKCE, HMAC) in the oauth helpers.

import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { rateLimit, rateLimited } from "@/lib/rateLimit";
import {
  X_OAUTH_COOKIE,
  buildAuthorizeUrl,
  createPkce,
  createState,
  oauthCookieAttributes,
  sealOAuthCookie,
  xOAuthConfig,
  xRedirectUri,
} from "@/lib/marketing/x/oauth";
import { xTokenKeyProblem } from "@/lib/marketing/x/tokenCrypto";
import { safeNextPath } from "../_lib/redirect";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const me = await getCurrentUser();
  if (!me) {
    return NextResponse.json({ error: "UNAUTHENTICATED" }, { status: 401 });
  }

  // A human clicks "Continue to X" once; a loop of connect calls is a broken
  // client, and each one mints a fresh state the user never consumes.
  const gate = await rateLimit(`x:connect:${me.id}`, { max: 10, windowMs: 60_000 });
  if (!gate.ok) return rateLimited(gate.retryAfterMs);

  const cfg = xOAuthConfig();
  if (!cfg) {
    return NextResponse.json({ error: "X_NOT_CONFIGURED" }, { status: 503 });
  }
  const keyProblem = xTokenKeyProblem();
  if (keyProblem) {
    // Refuse before the consent screen: the callback would have to store the
    // tokens and tokenCrypto throws rather than write plaintext. The two codes
    // are distinct on purpose — "malformed" is a paste error in a key ops
    // believes is in force, and the fix is different from "unset".
    return NextResponse.json(
      { error: keyProblem === "malformed" ? "X_TOKEN_KEY_MALFORMED" : "X_TOKEN_KEY_MISSING" },
      { status: 503 }
    );
  }

  const url = new URL(req.url);
  const next = safeNextPath(url.searchParams.get("next"));
  const { verifier, challenge } = createPkce();
  const state = createState();

  const authorizeUrl = buildAuthorizeUrl({
    clientId: cfg.clientId,
    redirectUri: xRedirectUri(url.origin, cfg),
    state,
    challenge,
  });

  const res = NextResponse.redirect(authorizeUrl, 302);
  res.cookies.set(
    X_OAUTH_COOKIE,
    sealOAuthCookie({ state, verifier, next, iat: Date.now() }, cfg.clientSecret),
    oauthCookieAttributes(url.origin)
  );
  return res;
}
