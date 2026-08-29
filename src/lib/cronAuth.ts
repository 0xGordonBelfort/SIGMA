// Shared bearer-token auth for the scheduled cron routes.
//
// This lived as a copy-pasted local helper in every cron route, and the copies
// drifted: four of them lowercased BOTH the incoming header and the configured
// secret before an `Array.includes()` membership test. That is wrong twice
// over — case-folding discards the case bit of every alphabetic character in
// the token, and `includes`/`===` short-circuits at the first differing byte,
// which leaks how much of a guess was correct.
//
// STATUS, MEASURED 2026-08-28 — this file is NOT yet imported everywhere, and
// an earlier version of this comment claimed it was. Of the 16 routes reading
// CRON_SECRET / SIGMA_INTERNAL_TOKEN, 5 import this module and 11 still carry
// a local copy:
//
//   ledger/reconcile              streams/hls-ready
//   streams/cron/capture-peaks    diamonds/cron/reconcile-vault
//   subscriptions/usdc/payment-failed
//   subscriptions/cron/freeze-overdue
//   subscriptions/cron/renewals   alerts/cron/evaluate
//   feed/cron/score               market-tokens/cron/sync
//   creator-subs/cron/renewals
//
// The DIVERGENCE described above is gone — all 11 were read and every one uses
// timingSafeEqual with no case folding, filters unset env vars before the
// membership test, and carries the same admin fallback. They are duplicates,
// not variants. What has not happened is the consolidation.
//
// Left as-is deliberately: rewriting the auth guard in 11 live routes to save
// duplication is a change with real downside and no behavioural upside. If a
// future change alters this file's semantics, it must be applied to the 11
// listed above as well — that is the actual cost of the copies, and it is why
// this list is written down instead of being asserted away.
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
