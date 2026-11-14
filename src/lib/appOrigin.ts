// The origin to send a user BACK to (Stripe success/cancel URLs, form-post
// redirects). Server-side counterpart of nftCoreClient's canonicalOrigin
// guard: NEXT_PUBLIC_APP_URL wins only when it is a real public https
// origin. Unset, it produced "undefined/settings?…" (NextResponse.redirect
// throws → 500); set to a dev value (beta's has read http://localhost:3000),
// it sent paying customers to localhost after Stripe checkout. Otherwise
// the request's own origin — the host the user is actually on.
export function appOrigin(req: Request): string {
  const configured = process.env.NEXT_PUBLIC_APP_URL?.trim().replace(/\/+$/, "") ?? "";
  const usable =
    /^https:\/\/[^/]+$/.test(configured) &&
    !/localhost|127\.0\.0\.1|\[::1\]/.test(configured);
  return usable ? configured : new URL(req.url).origin;
}

/** True when NEXT_PUBLIC_APP_URL is a real public https origin. */
function configuredOrigin(): string | null {
  const configured = process.env.NEXT_PUBLIC_APP_URL?.trim().replace(/\/+$/, "") ?? "";
  return /^https:\/\/[^/]+$/.test(configured) &&
    !/localhost|127\.0\.0\.1|\[::1\]/.test(configured)
    ? configured
    : null;
}

/** appOrigin for server components / helpers with no Request in hand: the
 *  same rule (a real public https NEXT_PUBLIC_APP_URL wins), else the
 *  incoming request's own host from the forwarded headers. Never a bare
 *  relative path and never a dev value — a referral link handed out as
 *  http://localhost:3000/signup?ref=… is a link no referee can follow. */
export async function appOriginFromHeaders(): Promise<string> {
  const configured = configuredOrigin();
  if (configured) return configured;
  const { headers } = await import("next/headers");
  const h = await headers();
  const host = h.get("x-forwarded-host") ?? h.get("host");
  if (!host) return "";
  const proto =
    h.get("x-forwarded-proto")?.split(",")[0]?.trim() ??
    (/^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/.test(host) ? "http" : "https");
  return `${proto}://${host}`;
}

/** The public referral link for a code — built at every site that hands
 *  one out (nav pill, /referrals, settings card, referrals-summary). */
export async function referralLink(code: string): Promise<string> {
  return `${await appOriginFromHeaders()}/signup?ref=${code}`;
}
