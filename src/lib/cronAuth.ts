// Shared bearer-token auth for the scheduled cron routes.
//
// This lived as a copy-pasted local helper in every cron route, and the copies
// drifted: four of them lowercased BOTH the incoming header and the configured
// secret before an `Array.includes()` membership test. That is wrong twice
// over — case-folding discards the case bit of every alphabetic character in
// the token, and `includes`/`===` short-circuits at the first differing byte,
// which leaks how much of a guess was correct.
//
// ONE COPY since 2027-01-01: the eleven local ones are gone, and nothing but
// this file compares an `Authorization` header. scripts/verify-api-auth.ts
// holds it: every route under a /cron/ folder asks isCronAuthorized first, in
// every handler.
//
// Three routes that are not under /cron/ let in less than a cron does, and use
// the part they need:
//   ledger/reconcile, streams/hls-ready   hasCronToken: a token, and no admin
//   subscriptions/usdc/payment-failed     bearerTokenMatches with
//                                         SIGMA_INTERNAL_TOKEN alone, or an admin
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
 * True when the request carries a valid cron bearer token: nobody signed in,
 * an admin included, gets past it.
 *
 * Accepts SIGMA_INTERNAL_TOKEN or CRON_SECRET; whichever are configured. With
 * neither set nothing passes: an empty `tokens` list makes `.some()` false.
 */
export function hasCronToken(req: Request): boolean {
  const authHeader = req.headers.get("authorization") ?? "";
  const tokens = [process.env.SIGMA_INTERNAL_TOKEN, process.env.CRON_SECRET].filter(
    (t): t is string => !!t
  );
  return tokens.some((t) => bearerTokenMatches(authHeader, t));
}

/**
 * True when the request carries a valid cron bearer token (hasCronToken), or is
 * being made by a signed-in admin (the manual "run it now" path the ops tooling
 * relies on). With no token configured, only an admin can authorize.
 */
export async function isCronAuthorized(req: Request): Promise<boolean> {
  if (hasCronToken(req)) return true;
  const me = await getCurrentUser();
  return !!me && isAdminUser(me);
}
