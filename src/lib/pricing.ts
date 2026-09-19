// Platform-aware pricing for Sigma's paid surfaces.
//
// Why this file exists
// --------------------
// Apple and Google both charge a 15–30% commission on in-app purchases
// processed through their billing systems. To keep our take-home roughly
// constant after the store cut, we surface higher prices to users who
// are subscribing from inside the iOS / Android app (where the only
// allowed payment method is Apple Pay / Google Play Billing), while
// keeping the original prices on the web (where users can pay with
// Stripe or USDC and bypass the store fees entirely).
//
// The price difference is intentional and disclosed: when a mobile user
// hits the paywall, we show a small "Subscribe with USDC on the website
// for the best price" upsell that points them at the web checkout. This
// is allowed under both stores' "external link account entitlement"
// programs as long as the link is informational and doesn't try to
// process the payment in-app.
//
// Single source of truth
// ----------------------
// Anywhere in the codebase that prints a price (UI labels, marketing
// copy, checkout buttons, settings rows, signup paywall, organization
// dashboards, etc.) MUST import from this file rather than hard-code
// "$18" / "$99" / "$9". That way bumping a price is a one-line change
// here, and it's impossible for the marketing site to drift from the
// settings panel.
//
// Server-side note
// ----------------
// On the server, the canonical billed amount still comes from
// `process.env.SUBSCRIPTION_PRICE_USD` (see `src/lib/stripe.ts`). The
// constants below are the *displayed* / *quoted* amounts. If you want
// to charge a different price on mobile vs web you'd configure that at
// the Stripe / App Store Connect / Play Console level — this file only
// controls what the UI renders.

/**
 * The runtime client surface a user is currently seeing prices from.
 * - "web" — desktop browser, mobile browser, or anything that is NOT
 *   running inside our wrapped iOS / Android app.
 * - "ios" / "android" — running inside our native wrapper, so any
 *   purchase has to go through Apple / Google billing, which means
 *   we surface the higher price to cover the store fee.
 */
export type Platform = "web" | "ios" | "android";

/**
 * Whether a Platform should see the marked-up mobile-app prices.
 * Mobile *web* (Safari / Chrome on a phone) still pays web prices —
 * only the in-app wrapper triggers the markup.
 */
export function isMobileAppPlatform(p: Platform): boolean {
  return p === "ios" || p === "android";
}

/**
 * Per-platform price table. Values are USD and chosen to leave us
 * roughly whole after Apple / Google's standard cut PLUS Stripe fees
 * stacked on top of the in-app billing flow. Update both branches
 * together so they stay in lockstep.
 *
 * The mobile membership price ($26.99) is non-integer because we want
 * to net ~$18/mo after Apple/Google's 30% take + Stripe processing.
 * The other mobile prices keep round-dollar amounts where the math
 * still works out cleanly (Org $149, Delta $14).
 */
const PRICE_TABLE = {
  web: {
    /** Sigma membership — base account access. */
    membershipMonthly: 18,
    /** Org affiliate program base fee (per org, not per seat). */
    orgBaseMonthly: 99,
    /** Org affiliate program per-team-member seat add-on. */
    orgPerSeatMonthly: 9,
    /** Delta verification badge add-on. */
    deltaBadgeMonthly: 9,
  },
  mobile: {
    // 26.99 nets ~$18 after Apple / Google's 30% in-app cut + Stripe
    // processing fees that the wrapper still has to pay on top.
    membershipMonthly: 26.99,
    orgBaseMonthly: 149,
    orgPerSeatMonthly: 14,
    deltaBadgeMonthly: 14,
  },
} as const;

export type PriceKey = keyof typeof PRICE_TABLE.web;

/**
 * Pick the right price table for a given Platform. Mobile-app users
 * see the marked-up prices; everyone else sees the web prices.
 */
export function priceTableFor(p: Platform) {
  return isMobileAppPlatform(p) ? PRICE_TABLE.mobile : PRICE_TABLE.web;
}

/**
 * Look up a single price for a given key on a given platform.
 *
 * Example:
 *   priceUsd("membershipMonthly", "ios")  → 26.99
 *   priceUsd("membershipMonthly", "web")  → 18
 */
export function priceUsd(key: PriceKey, p: Platform): number {
  return priceTableFor(p)[key];
}

/**
 * Format a USD price as a display string. Whole-dollar prices render
 * without decimals ("$18", "$149"); fractional prices render with two
 * decimals ("$26.99"). This is the right behaviour for the iOS App
 * Store membership tier (which is $26.99 to net us ~$18 after Apple's
 * 30% cut + Stripe fees) without forcing every other price string to
 * grow a ".00" tail it didn't need before.
 */
export function formatUsd(n: number): string {
  const isWhole = Number.isInteger(n);
  const formatted = isWhole
    ? n.toLocaleString()
    : n.toLocaleString(undefined, {
        minimumFractionDigits: 2,
        maximumFractionDigits: 2,
      });
  return `$${formatted}`;
}

/**
 * Convenience: a full "$18 / month" or "$26.99 / month" string. Useful
 * for headers, CTAs, and settings rows where the cadence is monthly.
 */
export function priceLabelMonthly(key: PriceKey, p: Platform): string {
  return `${formatUsd(priceUsd(key, p))} / month`;
}

/* ── Creator subscriptions (badge-billing phase 3) ─────────────────
 * Fan-facing per-creator subscriptions. The platform keeps a flat fee
 * of the gross, the creator receives the rest — split at PAYMENT time
 * into two SPL transfer legs of one transaction (creator + treasury),
 * so the platform never custodies the creator's share. */

/** Platform fee on creator subscriptions, in basis points (700 = 7%).
 *  NEVER hardcode 7%/93% anywhere — derive via creatorSubSplit(). */
export const CREATOR_SUB_PLATFORM_FEE_BPS = 700;

/** Creator-set monthly price bounds (USD). */
export const CREATOR_SUB_MIN_USD = 1;
export const CREATOR_SUB_MAX_USD = 500;

/** Split a gross creator-sub amount (cents) into the platform fee and
 *  the creator's net. Fee rounds DOWN so rounding dust always favors
 *  the creator; the two legs always sum exactly to the gross. */
export function creatorSubSplit(grossCents: number): {
  platformFeeCents: number;
  creatorNetCents: number;
} {
  const platformFeeCents = Math.floor(
    (grossCents * CREATOR_SUB_PLATFORM_FEE_BPS) / 10_000
  );
  return { platformFeeCents, creatorNetCents: grossCents - platformFeeCents };
}

/**
 * The upsell shown to users on iOS / Android when they hit the
 * subscription paywall. Encourages them to subscribe on the web for
 * the cheaper USDC price while still leaving the in-app Apple Pay /
 * Google Play path available.
 *
 * Keep this copy tight — Apple's review team has historically pushed
 * back on overly aggressive "buy elsewhere" messaging in-app, and
 * this wording is deliberately factual: it states the web price, the
 * mobile price, and explains why the gap exists. No verbs that try
 * to push a payment outside the app.
 */
export const MOBILE_UPSELL_MESSAGE =
  "Subscribe with USDC on the website for $18/month. Mobile price is $26.99 to cover Apple/Google fees.";

/**
 * Build a tailored upsell line for the user's platform. On iOS/Android
 * this returns the standard MOBILE_UPSELL_MESSAGE; on Android we keep
 * the same wording (Apple Pay reads as "the in-app option" to most
 * users — using the iOS-flavored copy avoids platform-flag UI churn,
 * and it's still factually correct that USDC on the web is the best
 * price). On the web we return null because the user is already
 * looking at the cheaper option.
 */
export function mobileUpsellMessageFor(p: Platform): string | null {
  return isMobileAppPlatform(p) ? MOBILE_UPSELL_MESSAGE : null;
}
