// VIEWER COPY for marketplace payloads that is NOT a gap reason — chart
// subtitles, explore rail subtitles, buy refusals, route messages.
//
// Every string here reaches a browser, so it is short plain English with no
// model, table, column, route, env or file names (founder 2026-11-12: "no raw
// internals reaching the client"). The developer explanation for each one
// stays as a comment at the call site that picks it.
//
// Constants only, and no runtime imports, on purpose: the loaders that use
// these are `server-only`, so a gate script cannot import them — it imports
// this file instead and checks every string directly
// (`scripts/verify-viewer-copy.ts`). The one import below is type-only and is
// erased at compile time.

import type { BuyRefusalCode } from "./purchase";

/* ────────────────────────────────────────────────────────────────────
   ANALYTICS SERIES SUBTITLES  (analytics.ts)
   ──────────────────────────────────────────────────────────────────── */

export const ANALYTICS_SUBTITLES = {
  volumeFailed: "Couldn't load mint volume right now — this isn't $0. Try again shortly.",
  volume: "USD paid to mint from this drop, per day. Resale volume isn't tracked yet.",
  mintsFailed: "Couldn't load mints right now — this isn't zero mints. Try again shortly.",
  mints: "Mints per day from this drop. Resales aren't tracked yet.",
  ownersFailed: "Couldn't load owners right now. Try again shortly.",
  owners:
    "Wallets holding a piece right now, counted by who minted it. Transfers aren't reflected yet.",
  floor: "No floor yet — it appears once pieces are listed for sale.",
} as const;

/* ────────────────────────────────────────────────────────────────────
   EXPLORE RAIL SUBTITLES  (explore.ts)
   ──────────────────────────────────────────────────────────────────── */

export const EXPLORE_SUBTITLES = {
  bestDealsSample:
    "Priced furthest below what their rarity suggests. Rarity is real; prices are samples until listings go live.",
  bestDeals: "Listed furthest below the price their rarity rank implies.",
  rarestSample:
    "Rarest first. Ranks are real; which pieces are for sale is a sample until listings go live.",
  rarest: "Ranked by rarity rank, lowest first.",
  topSales7d: "This week's largest mints, by price paid. Resales aren't tracked yet.",
  recentSales: "Newest mints first. Resales and transfers aren't tracked yet.",
} as const;

/** Appended to the top-sales rail when some of the week's mints could not be
 *  matched to a piece. Leading space is deliberate (it follows a sentence). */
export function exploreAttributionNote(shown: number, total: number): string {
  return ` Showing ${shown} of ${total} mints this week — the rest can't be matched to a specific piece yet.`;
}

/* ────────────────────────────────────────────────────────────────────
   BUY REFUSALS  (purchase.ts)
   ──────────────────────────────────────────────────────────────────── */

/** Human prose per refusal code, sent as `quote.refusal` and as the execute
 *  result's `message` — PROSE ONLY, never prefixed with the code. The
 *  developer reasoning behind each one is in purchase.ts above its import. */
export const REFUSAL_PROSE: Record<BuyRefusalCode, string> = {
  COLLECTION_NOT_FOUND: "That collection does not exist.",
  ITEM_NOT_FOUND: "That item doesn't exist in this collection.",
  LISTINGS_UNAVAILABLE: "We couldn't check whether this item is for sale. Try again shortly.",
  NOT_LISTED: "This item is not listed for sale.",
  MOCK_LISTING: "This price is a sample — listings aren't live yet, so it can't be bought.",
  SELLER_UNKNOWN: "This item has no seller yet, so it can't be bought.",
  NO_FEE_MODEL: "NFT marketplace fees aren't set yet, so there's no final total.",
  NO_ROYALTY_SOURCE:
    "This collection's creator royalty isn't available, so there's no final total.",
  GAS_UNAVAILABLE:
    "We couldn't price the network fee right now, so there's no final total. Try again in a moment.",
  PRICE_MOVED:
    "The price changed after you were quoted. Nothing was charged — request a new quote.",
  QUOTE_EXPIRED:
    "That quote is no longer on file. Prices are held for 60 seconds; request a new one.",
  UNAUTHORIZED: "That quote belongs to a different account.",
  NO_SETTLEMENT_PATH: "NFT buying isn't live yet. Nothing was charged.",
};

/* ────────────────────────────────────────────────────────────────────
   ROUTE / LOADER MESSAGES
   ──────────────────────────────────────────────────────────────────── */

export const ROUTE_MESSAGES = {
  /** items/route.ts — SORT_UNAVAILABLE, per blocked sort. */
  sortLastSaleUnavailable: "Sorting by last sale isn't available yet.",
  sortTransferredUnavailable: "Sorting by transfers isn't available yet.",
  /** items/route.ts — SORT_UNAVAILABLE, a rank sort on a collection with no
   *  rarity ranks (minted with no generated pool). */
  sortRarityUnavailable: "This collection has no rarity ranks, so it can't be sorted by rarity.",
  /** offers/route.ts — DELETE on an offer that is gone. */
  offerNotFound: "That offer no longer exists.",
  /** buy/route.ts — a quote batch that could not be priced. */
  quoteFailed: "Couldn't price these items right now — try again.",
  /** offers.ts fill() — NO_ESCROW. */
  offerFillUnavailable: "Accepting offers isn't live yet.",
} as const;
