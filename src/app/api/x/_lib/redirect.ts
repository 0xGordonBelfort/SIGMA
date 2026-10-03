// Shared by /api/x/connect and /api/x/callback: where the browser lands when
// the OAuth round trip ends, and the one cookie both routes set and clear.
//
// `_lib` is a Next private folder (underscore prefix), so nothing here is
// routable — it exists so the two handlers cannot drift on the redirect rule.
//
// WHY THE next PATH IS CHECKED HERE AND NOT JUST TRUSTED FROM THE COOKIE
// The cookie is HMAC-signed, so a value that survives openOAuthCookie was
// sealed by the connect route, which validated it. Re-checking in the callback
// costs four string tests and keeps the redirect same-origin even if the
// sealing side is ever loosened. Same rule as src/app/auth/callback/route.ts:
// only a single-slash relative path, because `${origin}${next}` with a next of
// "//evil.com" or "/\\evil.com" resolves to a FOREIGN origin — an open
// redirect carrying a freshly-linked user off-site.

import { NextResponse } from "next/server";
import { X_OAUTH_COOKIE, oauthCookieAttributes } from "@/lib/marketing/x/oauth";

/** The path if it is a safe same-origin path, else null. */
export function safeNextPath(raw: string | null | undefined): string | null {
  if (!raw || !raw.startsWith("/") || raw.startsWith("//") || raw.startsWith("/\\")) return null;
  return raw;
}

/** The connect result codes the profile button reads from `?x=`. */
export type XResult = "connected" | "already_linked" | "error";

/**
 * `path` with `?x=<result>` (and `x_reason` when given) merged into whatever
 * query it already carries. Parsed against a throwaway base so a path with its
 * own `?` or `#` is extended, not doubled. Reason codes are short identifiers
 * — never a token, a code or an X response body.
 */
export function withXResult(path: string, result: XResult, reason?: string): string {
  const u = new URL(path, "http://sigma.invalid");
  u.searchParams.set("x", result);
  if (reason) u.searchParams.set("x_reason", reason);
  else u.searchParams.delete("x_reason");
  return `${u.pathname}${u.search}${u.hash}`;
}

/**
 * 302 to `${origin}${path}` with the OAuth cookie expired on the response.
 * Every exit of the callback goes through here, success or failure, so a
 * cooperating browser drops the state and cannot present it again. A client
 * that ignores Set-Cookie can — the server keeps no record of consumed states
 * — which is why the callback also rate-limits per user and why X's own
 * single-use code is the real backstop (see the callback header).
 */
export function redirectClearingOAuthCookie(origin: string, path: string): NextResponse {
  const res = NextResponse.redirect(`${origin}${path}`, 302);
  res.cookies.set(X_OAUTH_COOKIE, "", { ...oauthCookieAttributes(origin), maxAge: 0 });
  return res;
}
