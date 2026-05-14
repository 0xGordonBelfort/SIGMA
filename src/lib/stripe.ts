// Stripe client + helpers for $18/mo subscription
import Stripe from "stripe";

export const stripe = new Stripe(process.env.STRIPE_SECRET_KEY!, {
  apiVersion: "2024-09-30.acacia",
  typescript: true,
});

export const SUBSCRIPTION_PRICE_USD = Number(
  process.env.SUBSCRIPTION_PRICE_USD ?? 18
);
// Affiliate split rates — TWO TIERS, not one.
//
// • AFFILIATE_PERCENTAGE      → 39%  on the $18/mo Sigma Membership
//                               ($18 * 0.39 = $7.02 → floored to 702¢
//                                so the referrer takes home a clean $7)
// • AFFILIATE_PERCENTAGE_ORG  → 20%  on the $99/mo Organization /
//                               Founder tier ($99 * 0.20 = $19.80 →
//                                1980¢, marketed as "$20/mo")
//
// Both can be overridden at deploy time via env vars if product tweaks
// the splits later. Anywhere the codebase prints these percentages —
// /subscribe page, Settings → Affiliate, profile referrals page,
// landing page — must be updated together so the marketing copy
// never drifts from the math.
export const AFFILIATE_PERCENTAGE = Number(
  process.env.AFFILIATE_PERCENTAGE ?? 39
);
export const AFFILIATE_PERCENTAGE_ORG = Number(
  process.env.AFFILIATE_PERCENTAGE_ORG ?? 20
);

/** Which subscription tier a payment belongs to — drives the cut rate. */
export type AffiliateTier = "membership" | "org";

/**
 * Compute the affiliate payout for a payment (in USD cents).
 *
 * The `tier` argument selects the rate:
 *   - "membership" (default — back-compat with existing callers) → 39%
 *   - "org"                                                       → 20%
 */
export function affiliateCutCents(
  amountUsdCents: number,
  tier: AffiliateTier = "membership"
) {
  const pct =
    tier === "org" ? AFFILIATE_PERCENTAGE_ORG : AFFILIATE_PERCENTAGE;
  return Math.floor((amountUsdCents * pct) / 100);
}
