// Stripe client + helpers for $18/mo subscription
import Stripe from "stripe";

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
