// Pure-data Super Chat helpers — safe to import from anywhere.
//
// This module exists because `src/lib/super-chats.ts` imports the
// Supabase *admin* client to do the broadcast, which transitively
// pulls in `next/headers` and is therefore SERVER-ONLY. Until we
// extracted these constants the SuperChatComposer (a "use client"
// component) was inadvertently dragging the server module into the
// Pages-Router test page (`TestAudioSpaceRoom.tsx`), which Next.js
// rejects with:
//   "You're importing a component that needs 'next/headers'.
//    That only works in a Server Component which is not supported
//    in the pages/ directory."
//
// Rule of thumb:
//   • client / shared (composer, components, browser code) →
//     import from `@/lib/super-chats-shared`
//   • server only (route handlers, Stripe webhook) →
//     import from `@/lib/super-chats` (which re-exports everything
//     here AND adds `broadcastSuperChat`)
//
// Nothing in this file touches process / next/headers / Supabase /
// Prisma / any I/O, so it's safe in any runtime — Edge, Node,
// browser, or the Pages Router.

/**
 * Allowed Super Chat amount RANGE (in whole USD). The composer slider
 * lets the user pick any whole-dollar amount in this range; the API
 * validator enforces it server-side too.
 *
 * Quick-pick chips inside the composer (currently [5, 10, 20, 50, 100])
 * are a UX convenience layered on top of this range; they're defined
 * client-side in SuperChatComposer.tsx and don't constrain the
 * backend.
 */
export const SUPER_CHAT_MIN_USD = 1;
export const SUPER_CHAT_MAX_USD = 5000;

/**
 * Revenue split for Super Chats. Creators get 75%; the platform takes 25%.
 * If the percentages ever change, every payout report will continue to read
 * the *historical* values stored on the SuperChat row at creation time.
 */
export const SUPER_CHAT_CREATOR_PCT = 75;
export const SUPER_CHAT_PLATFORM_PCT = 25;

/**
 * Compute the split for a super chat given the gross amount in cents.
 * Uses banker's-style rounding via Math.round so $5 → 375/125, $7 → 525/175,
 * always summing back to exactly the gross.
 */
export function splitSuperChatCents(grossCents: number): {
  creatorCents: number;
  platformCents: number;
} {
  const creatorCents = Math.round(
    (grossCents * SUPER_CHAT_CREATOR_PCT) / 100
  );
  const platformCents = grossCents - creatorCents;
  return { creatorCents, platformCents };
}

/* ─── Mobile-app markup ─────────────────────────────────────────────
 *
 * When a Super Chat is sent from inside our native iOS / Android
 * wrapper, the user is forced through Apple Pay / Google Play Billing,
 * which takes a ~30% cut off the top. To keep the platform whole-ish
 * (and to give the creator something close to a full payout) we mark
 * up the displayed price by 15% and use a different split:
 *
 *   web $100 super chat:
 *     - charged: $100
 *     - creator: $75   (75% of $100)
 *     - platform: $25  (25% of $100)
 *
 *   mobile $100 super chat:
 *     - charged: $115  ($100 base × 1.15)
 *     - Apple/Google: $34.50   (30% of $115)
 *     - platform: $15          (15% of $100 base)
 *     - creator: $65.50        ($115 × 70% after store fee, minus platform's $15)
 *
 * Mobile *browser* visitors (Safari/Chrome on a phone) keep the web
 * split — the markup ONLY fires when the request comes from the
 * wrapped native app. The composer detects this via `usePlatform()`
 * and the API trusts the `clientPlatform` field on the request body.
 */

/** % markup applied on top of the base price when the sender is on
 *  the native iOS / Android app. */
export const MOBILE_SUPER_CHAT_MARKUP_PCT = 15;

/** % of the BASE (web-equivalent) amount the platform takes on mobile. */
export const MOBILE_SUPER_CHAT_PLATFORM_PCT_OF_BASE = 15;

/** % of the GROSS (post-markup) amount that survives the Apple/Google
 *  in-app billing cut. Apple's standard cut is 30% so we keep 70%. */
export const MOBILE_SUPER_CHAT_AFTER_STORE_PCT = 70;

/**
 * Apply the mobile markup to a base USD amount. Returns the gross
 * USD amount the user is actually charged on the native app.
 */
export function applyMobileMarkup(baseUsd: number): number {
  const gross = baseUsd * (1 + MOBILE_SUPER_CHAT_MARKUP_PCT / 100);
  return Math.round(gross * 100) / 100;
}

/**
 * Compute the mobile-app split for a super chat, given the BASE
 * (web-equivalent) amount in cents. See header comment for the
 * full math; on a $100-base mobile super chat:
 *   grossCents     = 11500
 *   storeFeeCents  =  3450  ($34.50 to Apple/Google)
 *   platformCents  =  1500  ($15.00 to Sigma)
 *   creatorCents   =  6550  ($65.50 to the creator)
 */
export function splitMobileSuperChatCents(baseCents: number): {
  grossCents: number;
  creatorCents: number;
  platformCents: number;
  storeFeeCents: number;
} {
  const grossCents = Math.round(
    (baseCents * (100 + MOBILE_SUPER_CHAT_MARKUP_PCT)) / 100
  );
  const platformCents = Math.round(
    (baseCents * MOBILE_SUPER_CHAT_PLATFORM_PCT_OF_BASE) / 100
  );
  const afterStoreCents = Math.round(
    (grossCents * MOBILE_SUPER_CHAT_AFTER_STORE_PCT) / 100
  );
  const creatorCents = afterStoreCents - platformCents;
  const storeFeeCents = grossCents - afterStoreCents;
  return { grossCents, creatorCents, platformCents, storeFeeCents };
}

/** Tiny disclosure note rendered at the very top of the Super Chat
 *  composer when the sender is on the native iOS / Android app. */
export const MOBILE_SUPER_CHAT_DISCLAIMER =
  "Best price available on the website using USDC";
