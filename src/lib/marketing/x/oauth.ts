// X (Twitter) OAuth 2.0 — authorization code with PKCE, confidential client.
//
// SERVER-ONLY: this is the one module that reads X_CLIENT_SECRET, in the same
// spirit as src/lib/privy/server.ts bounding PRIVY_APP_SECRET to one file. The
// routes under src/app/api/x/** call these helpers and never see the secret.
//
// WHY PKCE ON A CONFIDENTIAL CLIENT
// X requires PKCE for every OAuth 2.0 user-context flow, confidential or not.
// The client secret authenticates the APP at the token endpoint (Basic auth);
// the code_verifier binds the CODE to the browser session that started it. Both
// are needed and neither replaces the other.
//
// WHY A SIGNED COOKIE AND NOT A DATABASE ROW
// State + verifier live for ten minutes and belong to one browser. A signed,
// httpOnly cookie is exactly that scope with no table, no cleanup and no way
// for a different browser to present it. The HMAC key is a domain-separated
// SHA-256 of X_CLIENT_SECRET, so a forged cookie needs the app secret, and a
// leaked cookie is useless once the ten minutes pass. "Consumed" is enforced
// only by the callback expiring the cookie on the browser — there is no
// server-side nonce store, so within the window a non-cooperating client can
// replay it; the callback's per-user rate limit and X's single-use code bound
// what that replay can do.
//
// NEVER log a token or a code. Errors below carry status + body TYPE only.

import "server-only";
import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { X_OAUTH_SCOPES, X_REQUEST_TIMEOUT_MS } from "@/lib/marketing/constants";

/* ── Endpoints (X API v2, read live 2026-09) ─────────────────────────── */

export const X_AUTHORIZE_URL = "https://x.com/i/oauth2/authorize";
export const X_TOKEN_URL = "https://api.x.com/2/oauth2/token";
export const X_REVOKE_URL = "https://api.x.com/2/oauth2/revoke";
export const X_ME_URL = "https://api.x.com/2/users/me?user.fields=username";

/** Cookie the connect route sets and the callback consumes. */
export const X_OAUTH_COOKIE = "sigma_x_oauth";
/** Ten minutes: long enough for the X consent screen, short enough that a
 *  stolen cookie is stale before anyone could use it. */
export const X_OAUTH_COOKIE_MAX_AGE_SECS = 600;

const COOKIE_HMAC_DOMAIN = "sigma:x-oauth-cookie:v1:";

/** Minimal fetch shape so scripts/verify-marketing.ts can stub the network. */
export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

/* ── Config ──────────────────────────────────────────────────────────── */

export interface XOAuthConfig {
  clientId: string;
  clientSecret: string;
  /** Explicit X_OAUTH_REDIRECT_URL, or null to derive from the request origin. */
  redirectUrl: string | null;
}

/** Null when X_CLIENT_ID / X_CLIENT_SECRET are unset — the connect route
 *  answers 503 rather than sending the user to a consent screen that cannot
 *  complete. */
export function xOAuthConfig(): XOAuthConfig | null {
  const clientId = process.env.X_CLIENT_ID?.trim();
  const clientSecret = process.env.X_CLIENT_SECRET?.trim();
  if (!clientId || !clientSecret) return null;
  const redirectUrl = process.env.X_OAUTH_REDIRECT_URL?.trim() || null;
  return { clientId, clientSecret, redirectUrl };
}

export function isXOAuthConfigured(): boolean {
  return xOAuthConfig() !== null;
}

/** The redirect URI X must be told at authorize AND token time (they must be
 *  byte-identical or the exchange fails). Env override first, for deployments
 *  where the server-side request origin is not the public origin (reverse
 *  proxy, tunnel, canonical host). It must resolve to the SAME host the user
 *  is browsing: the state/PKCE cookie and the Supabase session are host-only,
 *  so a callback on another deployment (e.g. a preview pointed at production)
 *  finds neither and can never complete — it fails with x_reason=state or
 *  unauthenticated, never with a hint about the env var. */
export function xRedirectUri(origin: string, cfg: XOAuthConfig | null = xOAuthConfig()): string {
  return cfg?.redirectUrl ?? `${origin.replace(/\/$/, "")}/api/x/callback`;
}

/* ── PKCE ────────────────────────────────────────────────────────────── */

export interface Pkce {
  /** 43–128 chars of [A-Za-z0-9-._~]; base64url of 32 random bytes is 43. */
  verifier: string;
  /** base64url(SHA-256(verifier)) — the S256 method. */
  challenge: string;
}

/** RFC 7636 §4.2 S256: challenge = BASE64URL(SHA256(ASCII(verifier))). Exported
 *  separately so the gate can pin the RFC's appendix-B vector. */
export function pkceChallenge(verifier: string): string {
  return createHash("sha256").update(verifier, "ascii").digest("base64url");
}

export function createPkce(): Pkce {
  const verifier = randomBytes(32).toString("base64url");
  return { verifier, challenge: pkceChallenge(verifier) };
}

/** Opaque CSRF token carried through X and back. */
export function createState(): string {
  return randomBytes(16).toString("base64url");
}

/* ── Authorize URL ───────────────────────────────────────────────────── */

export function buildAuthorizeUrl(a: {
  clientId: string;
  redirectUri: string;
  state: string;
  challenge: string;
}): string {
  const u = new URL(X_AUTHORIZE_URL);
  u.searchParams.set("response_type", "code");
  u.searchParams.set("client_id", a.clientId);
  u.searchParams.set("redirect_uri", a.redirectUri);
  u.searchParams.set("scope", X_OAUTH_SCOPES.join(" "));
  u.searchParams.set("state", a.state);
  u.searchParams.set("code_challenge", a.challenge);
  u.searchParams.set("code_challenge_method", "S256");
  return u.toString();
}

/* ── Signed cookie ───────────────────────────────────────────────────── */

export interface XOAuthCookiePayload {
  state: string;
  verifier: string;
  /** Same-origin path to return to; the connect route validates it before
   *  sealing so the callback can trust it. */
  next: string | null;
  /** Issued-at, epoch ms. */
  iat: number;
}

function cookieKey(clientSecret: string): Buffer {
  return createHash("sha256").update(`${COOKIE_HMAC_DOMAIN}${clientSecret}`).digest();
}

function sign(body: string, clientSecret: string): string {
  return createHmac("sha256", cookieKey(clientSecret)).update(body).digest("base64url");
}

/** `<base64url(json)>.<hmac>` — one cookie value. */
export function sealOAuthCookie(payload: XOAuthCookiePayload, clientSecret: string): string {
  const body = Buffer.from(JSON.stringify(payload), "utf8").toString("base64url");
  return `${body}.${sign(body, clientSecret)}`;
}

/**
 * Verify and decode a cookie value. Null on a missing/malformed value, a bad
 * signature, or an issued-at older than the cookie's max age (the browser
 * should have dropped it, but a replayed header must still be refused).
 */
export function openOAuthCookie(
  value: string | null | undefined,
  clientSecret: string,
  now: Date = new Date()
): XOAuthCookiePayload | null {
  if (!value) return null;
  const dot = value.lastIndexOf(".");
  if (dot <= 0) return null;
  const body = value.slice(0, dot);
  const mac = value.slice(dot + 1);
  const expected = sign(body, clientSecret);
  const a = Buffer.from(mac);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !timingSafeEqual(a, b)) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(Buffer.from(body, "base64url").toString("utf8"));
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== "object") return null;
  const p = parsed as Record<string, unknown>;
  if (typeof p.state !== "string" || typeof p.verifier !== "string" || typeof p.iat !== "number") {
    return null;
  }
  if (now.getTime() - p.iat > X_OAUTH_COOKIE_MAX_AGE_SECS * 1000 || p.iat > now.getTime() + 60_000) {
    return null;
  }
  return {
    state: p.state,
    verifier: p.verifier,
    next: typeof p.next === "string" ? p.next : null,
    iat: p.iat,
  };
}

/** Constant-time state comparison for the callback. */
export function stateMatches(fromQuery: string | null | undefined, fromCookie: string): boolean {
  if (!fromQuery) return false;
  const a = Buffer.from(fromQuery);
  const b = Buffer.from(fromCookie);
  return a.length === b.length && timingSafeEqual(a, b);
}

/** Attributes for `cookies().set(...)` / `Set-Cookie`. `secure` follows the
 *  scheme so a plain-http localhost dev loop still round-trips. */
export function oauthCookieAttributes(origin: string): {
  httpOnly: true;
  sameSite: "lax";
  secure: boolean;
  path: "/";
  maxAge: number;
} {
  return {
    httpOnly: true,
    sameSite: "lax",
    secure: origin.startsWith("https://"),
    path: "/",
    maxAge: X_OAUTH_COOKIE_MAX_AGE_SECS,
  };
}

/* ── Token endpoint ──────────────────────────────────────────────────── */

export class XOAuthError extends Error {
  constructor(
    public readonly status: number,
    /** X's `error` code when it sent one (e.g. "invalid_request",
     *  "invalid_grant"); never the body itself — it may echo a code. */
    public readonly code: string | null,
    message: string
  ) {
    super(message);
    this.name = "XOAuthError";
  }
}

export interface XTokenSet {
  accessToken: string;
  /** Present when `offline.access` was granted (it is in X_OAUTH_SCOPES). */
  refreshToken: string | null;
  /** Absolute expiry derived from `expires_in`; X access tokens live 2h. */
  expiresAt: Date | null;
  /** Space-separated scopes X actually granted. */
  scope: string;
}

function basicAuth(cfg: XOAuthConfig): string {
  return "Basic " + Buffer.from(`${cfg.clientId}:${cfg.clientSecret}`, "utf8").toString("base64");
}

async function postTokenEndpoint(
  cfg: XOAuthConfig,
  form: Record<string, string>,
  fetchImpl: FetchLike,
  now: Date
): Promise<XTokenSet> {
  const res = await fetchImpl(X_TOKEN_URL, {
    method: "POST",
    headers: {
      Authorization: basicAuth(cfg),
      "Content-Type": "application/x-www-form-urlencoded",
      Accept: "application/json",
    },
    body: new URLSearchParams(form).toString(),
    // Bounded like the timeline read (constants.ts, X_REQUEST_TIMEOUT_MS):
    // the poll awaits a refresh inside an account's time budget, and a hung
    // token endpoint would otherwise outlive the cron function. A timeout
    // rejects the way a dropped connection does; callers already treat that.
    signal: AbortSignal.timeout(X_REQUEST_TIMEOUT_MS),
  });
  let json: Record<string, unknown> = {};
  try {
    json = (await res.json()) as Record<string, unknown>;
  } catch {
    // A non-JSON body is an error either way; fall through to the status check.
  }
  if (!res.ok) {
    const code = typeof json.error === "string" ? json.error : null;
    throw new XOAuthError(res.status, code, `x oauth token endpoint answered ${res.status}${code ? ` (${code})` : ""}`);
  }
  const accessToken = typeof json.access_token === "string" ? json.access_token : "";
  if (!accessToken) throw new XOAuthError(res.status, null, "x oauth token endpoint returned no access_token");
  const expiresIn = typeof json.expires_in === "number" ? json.expires_in : null;
  return {
    accessToken,
    refreshToken: typeof json.refresh_token === "string" ? json.refresh_token : null,
    expiresAt: expiresIn !== null ? new Date(now.getTime() + expiresIn * 1000) : null,
    scope: typeof json.scope === "string" ? json.scope : X_OAUTH_SCOPES.join(" "),
  };
}

/** Authorization code → tokens. `redirectUri` must equal the one sent to
 *  /authorize. */
export function exchangeCodeForTokens(a: {
  code: string;
  verifier: string;
  redirectUri: string;
  cfg?: XOAuthConfig | null;
  fetchImpl?: FetchLike;
  now?: Date;
}): Promise<XTokenSet> {
  const cfg = a.cfg ?? xOAuthConfig();
  if (!cfg) return Promise.reject(new XOAuthError(0, "not_configured", "X OAuth is not configured"));
  return postTokenEndpoint(
    cfg,
    {
      grant_type: "authorization_code",
      code: a.code,
      redirect_uri: a.redirectUri,
      code_verifier: a.verifier,
      client_id: cfg.clientId,
    },
    a.fetchImpl ?? fetch,
    a.now ?? new Date()
  );
}

/** Refresh token → new token set. X ROTATES refresh tokens: the returned
 *  refreshToken replaces the stored one, and the old one is dead. Callers must
 *  persist the new pair before using it, or a crash between the two loses the
 *  grant. */
export function refreshAccessToken(a: {
  refreshToken: string;
  cfg?: XOAuthConfig | null;
  fetchImpl?: FetchLike;
  now?: Date;
}): Promise<XTokenSet> {
  const cfg = a.cfg ?? xOAuthConfig();
  if (!cfg) return Promise.reject(new XOAuthError(0, "not_configured", "X OAuth is not configured"));
  return postTokenEndpoint(
    cfg,
    { grant_type: "refresh_token", refresh_token: a.refreshToken, client_id: cfg.clientId },
    a.fetchImpl ?? fetch,
    a.now ?? new Date()
  );
}

/** Best-effort revoke at X. Returns whether X acknowledged it; the caller
 *  nulls the stored tokens regardless, because a token we no longer hold is
 *  as good as revoked from Sigma's side. */
export async function revokeXToken(a: {
  token: string;
  tokenTypeHint: "access_token" | "refresh_token";
  cfg?: XOAuthConfig | null;
  fetchImpl?: FetchLike;
}): Promise<boolean> {
  const cfg = a.cfg ?? xOAuthConfig();
  if (!cfg) return false;
  try {
    const res = await (a.fetchImpl ?? fetch)(X_REVOKE_URL, {
      method: "POST",
      headers: {
        Authorization: basicAuth(cfg),
        "Content-Type": "application/x-www-form-urlencoded",
      },
      body: new URLSearchParams({
        token: a.token,
        token_type_hint: a.tokenTypeHint,
        client_id: cfg.clientId,
      }).toString(),
    });
    return res.ok;
  } catch {
    return false;
  }
}

/* ── /2/users/me ─────────────────────────────────────────────────────── */

export interface XMe {
  /** The stable numeric id (as a string) — XAccount.xUserId. */
  id: string;
  /** The @handle without the @. Mutable; refreshed on every connect. */
  username: string;
  name: string;
}

export async function fetchXMe(a: { accessToken: string; fetchImpl?: FetchLike }): Promise<XMe> {
  const res = await (a.fetchImpl ?? fetch)(X_ME_URL, {
    headers: { Authorization: `Bearer ${a.accessToken}`, Accept: "application/json" },
  });
  if (!res.ok) throw new XOAuthError(res.status, null, `GET /2/users/me answered ${res.status}`);
  const json = (await res.json()) as { data?: { id?: unknown; username?: unknown; name?: unknown } };
  const d = json.data;
  if (!d || typeof d.id !== "string" || typeof d.username !== "string") {
    throw new XOAuthError(res.status, null, "GET /2/users/me returned no id/username");
  }
  return { id: d.id, username: d.username, name: typeof d.name === "string" ? d.name : d.username };
}
