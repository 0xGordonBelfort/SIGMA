// Shared bearer-token auth for the scheduled cron routes.
//
// This lived as a copy-pasted local helper in every cron route, and the copies
// drifted: four of them lowercased BOTH the incoming header and the configured
// secret before an `Array.includes()` membership test. That is wrong twice
// over — case-folding discards the case bit of every alphabetic character in
// the token, and `includes`/`===` short-circuits at the first differing byte,
// which leaks how much of a guess was correct. One implementation, imported
// everywhere, is what stops that divergence recurring.
//
// Node runtime only: node:crypto. Every route importing this must declare
// `export const runtime = "nodejs"` (they all already do, for Prisma).
import { timingSafeEqual } from "crypto";
import { getCurrentUser } from "@/lib/auth";
import { isAdminUser } from "@/lib/admin";

/**
 * Constant-time, exact-case `Authorization: Bearer <token>` match.
 *
 * Length is compared first because timingSafeEqual throws on a length
 * mismatch rather than returning false; the length of a bearer header is not
 * itself the secret.
 */
export function bearerTokenMatches(authHeader: string, token: string): boolean {
  const provided = Buffer.from(authHeader);
  const expected = Buffer.from(`Bearer ${token}`);
  return provided.length === expected.length && timingSafeEqual(provided, expected);
}

/**
 * True when the request carries a valid cron bearer token, or is being made by
 * a signed-in admin (the manual "run it now" path the ops tooling relies on).
 *
 * Accepts SIGMA_INTERNAL_TOKEN or CRON_SECRET; whichever are configured. With
 * neither set, only the admin fallback can authorize — the token branch cannot
 * silently pass, because an empty `tokens` list makes `.some()` false.
 */
export async function isCronAuthorized(req: Request): Promise<boolean> {
  const authHeader = req.headers.get("authorization") ?? "";
  const tokens = [process.env.SIGMA_INTERNAL_TOKEN, process.env.CRON_SECRET].filter(
    (t): t is string => !!t
  );
  if (tokens.some((t) => bearerTokenMatches(authHeader, t))) return true;
  const me = await getCurrentUser();
  return !!me && isAdminUser(me);
}
