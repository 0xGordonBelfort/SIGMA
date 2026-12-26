// Whether a request provably comes from this app's own pages. For routes
// whose session is a cookie: this app has no CSRF token, so a route that
// starts or records something on a member's say-so asks for both checks
// before it believes the request is the member's own.
//
// The same two checks POST /api/me/ai-keys/[provider] makes. That route keeps
// its own copy, where its gate reads it.

/** Fetch Metadata first (every current browser sends it); Origin for the
 *  ones that do not. A request with neither is not a browser's cross-site
 *  one: browsers send Origin on every cross-site POST, and no HTML form can
 *  send a JSON body (isJsonRequest). "same-site" is refused too: another
 *  host under the same domain is not this app. */
export function isSameOrigin(req: Request): boolean {
  const site = req.headers.get("sec-fetch-site");
  if (site !== null && site !== "same-origin") return false;
  const origin = req.headers.get("origin");
  if (origin === null) return true;
  try {
    return new URL(origin).host === new URL(req.url).host;
  } catch {
    // "null" (a sandboxed frame, a privacy redirect) or garbage.
    return false;
  }
}

/** Content-Type application/json: no HTML form can send that type, and a
 *  script on another origin cannot send it without a preflight. */
export function isJsonRequest(req: Request): boolean {
  const type = req.headers.get("content-type");
  return !!type && type.split(";")[0]!.trim().toLowerCase() === "application/json";
}
