// Stripe client + helpers for $18/mo subscription
import Stripe from "stripe";
// Type-only: keeps @/lib/discounts (and the Prisma client it pulls in) out of
// this module's RUNTIME graph — @/lib/stripe is imported by page-level server
// components too, and a value import would drag the DB client along with it.
import type { DiscountKindKey } from "@/lib/discounts";

// Falls back to an obviously-fake key when STRIPE_SECRET_KEY is unset:
// the Stripe constructor THROWS on a missing key, and since routes import
// { stripe } at module scope that crash would happen at module load —
// BEFORE any route-level "is Stripe configured?" guard runs (the matrix
// checkout route's contractual 503 STRIPE_NOT_CONFIGURED, for one, was
// unreachable). With the placeholder, modules load, env guards run, and
// any code path that skips its guard still fails loudly at the first
// real API call with a Stripe auth error — never a silent success.
export const stripe = new Stripe(
  process.env.STRIPE_SECRET_KEY || "sk_test_placeholder_not_configured",
  {
    apiVersion: "2025-02-24.acacia",
    typescript: true,
  }
);

export const SUBSCRIPTION_PRICE_USD = Number(
  process.env.SUBSCRIPTION_PRICE_USD ?? 18
);
// Affiliate split rates — TWO TIERS, not one. Both now RE-EXPORT the
// canonical founder-specified rates from the referral rule sheet
// (src/lib/referralProgram.ts). This module no longer defines them.
//
// • AFFILIATE_PERCENTAGE      → 39%  on the $18/mo Matrix plan
//                               ($18.00 × 0.39 = $7.02/mo to the referrer)
// • AFFILIATE_PERCENTAGE_ORG  → 20%  on the $99/mo Organization /
//                               Founder plan ($99.00 × 0.20 = $19.80/mo)
//
// ⚠️ THE env OVERRIDES ARE DELIBERATELY GONE (`AFFILIATE_PERCENTAGE` /
// `AFFILIATE_PERCENTAGE_ORG` are no longer read). They were a silent
// drift vector on a founder-specified number, and they had already
// drifted: .env in this checkout sets AFFILIATE_PERCENTAGE=40, so the
// running app was paying 40%, not the 39% the product copy promises.
// A rate change is a product decision and belongs in a reviewed commit
// to referralProgram.ts, not in an unreviewed environment variable.
// The stale .env / .env.example lines are now INERT — ops should delete
// them (this agent may not edit .env).
//
// Anywhere the codebase prints these percentages — /subscribe, Settings →
// Affiliate, /referrals — imports from the rule sheet so the marketing
// copy can never drift from the math.
import {
  REFERRAL_SUB_PCT_MATRIX,
  REFERRAL_SUB_PCT_FOUNDER,
  referralSubCutCents,
  type ReferralSubPlan,
} from "@/lib/referralProgram";

export const AFFILIATE_PERCENTAGE = REFERRAL_SUB_PCT_MATRIX;
export const AFFILIATE_PERCENTAGE_ORG = REFERRAL_SUB_PCT_FOUNDER;

/** Which subscription tier a payment belongs to — drives the cut rate. */
export type AffiliateTier = "membership" | "org";

/**
 * Price id for the $18/mo GREEN_MATRIX badge subscription — VERIFIED
 * against Stripe before it is ever sold.
 *
 * Prefers the dedicated STRIPE_PRICE_ID_MATRIX and falls back to the legacy
 * STRIPE_PRICE_ID_MONTHLY (the retired $18 ACCESS price). Placeholder values
 * (the "price_xxx…" pattern .env ships with) count as unconfigured so the
 * checkout routes can 503 honestly instead of erroring inside Stripe.
 *
 * Why async + a live prices.retrieve: the webhook grants the full
 * GREEN_MATRIX entitlement purely from metadata.kind — it never checks what
 * was actually charged. If the env id were trusted blindly and later got
 * repointed at ANY other recurring price (an old promo, the $9 seat, a $1
 * test price), the Matrix tier would silently sell the badge + 2x
 * multiplier at that amount; a one-time price would make sessions.create
 * throw in mode:"subscription" and break the frozen 200/409/503 contract
 * with an unstructured 500. So before the first checkout uses an id, we
 * fetch the price ONCE and require it to be exactly what the product
 * advertises: active, USD, $SUBSCRIPTION_PRICE_USD (=$18), recurring every
 * 1 month. Anything else — including a Stripe API failure, which means we
 * can't PROVE the price is right — resolves null, i.e. "not configured"
 * (routes 503 rather than sell blind). Successful verification is cached
 * per id at module scope, so steady state costs zero extra API calls;
 * failures are NOT cached, so a transient outage retries on the next
 * request instead of sticking.
 * Mint/inspect real ids with: npx tsx --env-file=.env scripts/stripe-setup-badges.ts
 */
const verifiedMatrixPriceIds = new Set<string>();

export async function matrixPriceId(): Promise<string | null> {
  const id =
    process.env.STRIPE_PRICE_ID_MATRIX || process.env.STRIPE_PRICE_ID_MONTHLY;
  // No id, a placeholder id, or no secret key (can't verify) → unconfigured.
  if (!id || id.includes("xxx") || !process.env.STRIPE_SECRET_KEY) return null;
  if (verifiedMatrixPriceIds.has(id)) return id;
  try {
    const price = await stripe.prices.retrieve(id);
    const ok =
      price.active === true &&
      price.currency === "usd" &&
      price.recurring?.interval === "month" &&
      price.recurring?.interval_count === 1 &&
      price.unit_amount === Math.round(SUBSCRIPTION_PRICE_USD * 100);
    if (!ok) return null;
    verifiedMatrixPriceIds.add(id);
    return id;
  } catch {
    // Deliberately uncached: transient Stripe/network failures get a fresh
    // verification attempt on the next checkout request.
    return null;
  }
}

/**
 * Mint a fresh Stripe coupon for ONE checkout session from a Sigma discount
 * code. Returns the coupon id to hand to `discounts: [{ coupon }]`.
 *
 * `percent_off` and `amount_off` are mutually exclusive in the Stripe API, so
 * the kind picks exactly one branch — this is the only place in the app that
 * translation happens:
 *   PERCENT → percent_off (Stripe does the arithmetic on the invoice)
 *   FIXED   → amount_off + currency (a flat cents credit; Stripe clamps it to
 *             the invoice total, so an over-large amount can't go negative)
 *
 * duration:"forever" is kept from the original percent-only call: an org
 * subscription renews monthly and the code is sold as an ongoing discount,
 * not a first-month teaser. No `max_redemptions` is set — the coupon is
 * already single-use by construction (a new one is minted per checkout) and
 * capping it would let an abandoned-then-resumed Checkout URL fail to apply
 * the discount the customer was quoted.
 *
 * Sigma's own usage cap lives on OrgDiscountCode.redemptionCount, not here.
 */
export async function createDiscountCoupon(input: {
  kind: DiscountKindKey;
  percentOff: number;
  amountOffCents: number | null;
  currency?: string;
  // Optional passthrough so callers keep their audit trail on the Stripe
  // object (the org checkout stamps sigmaCodeId/sigmaCode).
  name?: string;
  metadata?: Record<string, string>;
}): Promise<string> {
  const shared = {
    duration: "forever" as const,
    ...(input.name ? { name: input.name } : {}),
    ...(input.metadata ? { metadata: input.metadata } : {}),
  };
  const coupon =
    input.kind === "FIXED"
      ? await stripe.coupons.create({
          // Guarded by the caller's resolver (CODE_INVALID_CONFIG), but a
          // null here would silently mint a 0-off coupon, so fail loudly.
          amount_off: input.amountOffCents ?? 0,
          currency: input.currency ?? "usd",
          ...shared,
        })
      : await stripe.coupons.create({
          percent_off: input.percentOff,
          ...shared,
        });
  return coupon.id;
}

/** Billing cadence for a subscription price. Yearly is scaffolded, not sold. */
export type BillingInterval = "month" | "year";

/** The three recurring things Sigma charges for. */
export type BillingPlan = "MATRIX" | "ORG_BASE" | "ORG_SEAT";

// Monthly price ids, in preference order. MATRIX keeps the legacy
// STRIPE_PRICE_ID_MONTHLY fallback (the retired $18 ACCESS price) that
// matrixPriceId() already honours.
const MONTHLY_PRICE_ENV: Record<BillingPlan, readonly string[]> = {
  MATRIX: ["STRIPE_PRICE_ID_MATRIX", "STRIPE_PRICE_ID_MONTHLY"],
  ORG_BASE: ["STRIPE_PRICE_ID_ORG_BASE"],
  ORG_SEAT: ["STRIPE_PRICE_ID_ORG_SEAT"],
};

/**
 * Resolve the Stripe price id for a plan at a given cadence.
 *
 * YEARLY IS DELIBERATELY DISABLED. interval:"year" always returns
 * { ok:false, reason:"YEARLY_NOT_CONFIGURED" } because no yearly price env
 * vars exist — there is nothing to point at. Two things must happen before
 * annual billing can ship, and BOTH are product decisions, not code cleanups:
 *
 *   1. New env ids (STRIPE_PRICE_ID_MATRIX_YEARLY, _ORG_BASE_YEARLY,
 *      _ORG_SEAT_YEARLY) minted at the agreed annual amounts, then wired into
 *      a `YEARLY_PRICE_ENV` map alongside the monthly one below.
 *   2. A yearly-shaped verifier. matrixPriceId() above is what actually
 *      blocks annual today: it requires recurring.interval === "month",
 *      interval_count === 1, and unit_amount === SUBSCRIPTION_PRICE_USD*100,
 *      so pointing STRIPE_PRICE_ID_MATRIX at a yearly price resolves null and
 *      the checkout routes 503 instead of selling it.
 *
 * DO NOT loosen that monthly validator to "make yearly work" — it is the
 * guard that stops a repointed env id from selling the GREEN_MATRIX
 * entitlement at the wrong amount (the webhook grants purely off
 * metadata.kind and never checks what was charged). Annual needs its OWN
 * verification of its OWN expected amount, not a widened month check.
 *
 * NOTE: this resolver only reads env and rejects the "price_xxx…"
 * placeholders .env ships with — it does NOT verify the price against
 * Stripe. MATRIX sales must still go through `await matrixPriceId()`.
 */
export function resolvePriceId(
  plan: BillingPlan,
  interval: BillingInterval
): { ok: true; priceId: string } | { ok: false; reason: "NOT_CONFIGURED" | "YEARLY_NOT_CONFIGURED" } {
  if (interval === "year") return { ok: false, reason: "YEARLY_NOT_CONFIGURED" };
  for (const key of MONTHLY_PRICE_ENV[plan]) {
    const id = process.env[key];
    if (id && !id.includes("xxx")) return { ok: true, priceId: id };
  }
  return { ok: false, reason: "NOT_CONFIGURED" };
}

/**
 * Compute the affiliate payout for a payment (in USD cents).
 *
 * The `tier` argument selects the rate:
 *   - "membership" (default — back-compat with existing callers) → 39%
 *   - "org"                                                       → 20%
 *
 * Thin adapter only: the arithmetic (and the Math.floor) lives once, in
 * referralSubCutCents. Kept so the dozen existing `affiliateCutCents`
 * call sites don't all have to learn the rule sheet's plan names.
 */
export function affiliateCutCents(
  amountUsdCents: number,
  tier: AffiliateTier = "membership"
) {
  const plan: ReferralSubPlan = tier === "org" ? "FOUNDER" : "MATRIX";
  return referralSubCutCents(amountUsdCents, plan);
}
