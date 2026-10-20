// DEMO_MODE sample data for the Diamond Marketplace preview (design review on an
// empty DB). Mirrors the streams demo fakes — clearly synthetic, removed once a real
// listings source exists. No real source yet: the Vault/reveal/settlement layer is a
// product decision pending, so these are static design surfaces only.
//
// THE SELLERS ARE THE SHARED PERSONAS (src/lib/mock-content.ts, via demoCohort).
// This grid used to sell from an invented cast — @nova, @kairo, @zenith, @titan —
// who appeared nowhere else in the app, one tab away from a Top-10 rail listing
// completely different people. Same handle now means the same person, face and
// badges on the grid, the landing rail, the Vault reveal feed and the timeline.
//
// ⚠️ GATED AT THE SOURCE. This builder used to be deliberately un-gated so the
// dev design routes could mount it directly — but "the call sites gate" is only
// true until one doesn't: DecksDrawer.tsx calls this at MODULE SCOPE and renders
// DIAMOND_MARKET.bundles unconditionally, so with NEXT_PUBLIC_DEMO_MODE off the
// Live Room's ◆ deck published 24 fabricated listings, a 12,480 diamond balance,
// a SOL wallet and {floor, 24h volume, listings} stats — fabricated money and
// fabricated sellers on a flag-off surface. It now takes a REQUIRED `demo` (the
// viewer's demo switch) and short-circuits to an EMPTY market of the same shape
// without it, so NO call site can leak it and none can crash on a missing
// field. The dev design routes pass DEMO_MODE explicitly.
import { LIQUID_SOL } from "@/lib/portfolio/demoStory";
import { cohortSeller } from "./demoCohort";
import type { DiamondMarketData } from "./types";
import type { DiamondTier } from "./tiers";

// Rare collectibles revealed in The Vault, relisted for sale. Price scales with tier
// (Gold rarest + dearest, Green most common + cheapest), with natural spread, and
// serials stay inside each tier's published supply (750 / 4,000 / 15,000 — the
// Vault's Rarity Table).
//
// Sellers are weighted by the cohort's published Green-Diamond holdings
// (demoCohort.DEMO_DIAMOND_HOLDINGS): the biggest holders carry the most listings
// and the rarest tiers, so "who's rich" reads the same on the grid as on the board.
//
// Rows carry the seller's HANDLE, not a built seller: cohortSeller takes the
// viewer's `demo`, so it resolves per call inside demoDiamondMarket, never at
// import.
const RAW: Array<[id: string, tier: DiamondTier, serial: number, priceSol: number, seller: string]> = [
  // ── Gold (rarest, dearest) ──
  ["d1", "gold", 73, 51.0, "tobimakes"],
  ["d2", "gold", 142, 44.5, "kirawave"],
  ["d3", "gold", 207, 41.0, "shippingdaily"],
  ["d4", "gold", 318, 38.5, "junodelta"],
  ["d5", "gold", 402, 36.2, "tobimakes"],
  ["d6", "gold", 566, 34.8, "leofounder"],
  // ── Blue ──
  ["d7", "blue", 318, 10.4, "tobimakes"],
  ["d8", "blue", 503, 9.6, "kirawave"],
  ["d9", "blue", 661, 9.2, "shippingdaily"],
  ["d10", "blue", 845, 8.9, "junodelta"],
  ["d11", "blue", 1_120, 8.6, "ariascout"],
  ["d12", "blue", 1_477, 8.2, "leofounder"],
  ["d13", "blue", 2_008, 7.9, "ronanmint"],
  ["d14", "blue", 2_640, 7.4, "miradev"],
  ["d15", "blue", 3_311, 7.1, "ashbuilds"],
  // ── Green (most common, cheapest) ──
  ["d16", "green", 980, 1.88, "kirawave"],
  ["d17", "green", 1_190, 1.82, "shippingdaily"],
  ["d18", "green", 1_502, 1.71, "tobimakes"],
  ["d19", "green", 1_841, 1.65, "junodelta"],
  ["d20", "green", 2_207, 1.58, "ariascout"],
  ["d21", "green", 4_066, 1.55, "ashbuilds"],
  ["d22", "green", 6_051, 1.49, "ronanmint"],
  ["d23", "green", 8_320, 1.44, "echofm"],
  ["d24", "green", 11_907, 1.42, "miradev"],
];

/** The honest empty market — the exact shape of a populated one, so a consumer
 *  that reads `.bundles`, `.stats.floorSol` or `.solBalance` renders zeroes
 *  instead of crashing. A FRESH object per call: `bundles` is sorted/filtered
 *  in place by some consumers, and a shared frozen array would be poisoned. */
function emptyMarket(): DiamondMarketData {
  return {
    balance: 0,
    solBalance: 0,
    stats: { floorSol: 0, volume24hSol: 0, listings: 0 },
    bundles: [],
  };
}

export function demoDiamondMarket(demo: boolean): DiamondMarketData {
  if (!demo) return emptyMarket();
  const bundles = RAW.map(([id, tier, serial, priceSol, handle]) => ({
    id,
    tier,
    serial,
    priceSol,
    seller: cohortSeller(handle, demo),
  }));
  return {
    // Green Diamonds — the SAME balance the Portfolio publishes for this
    // viewer (lib/portfolio/demo: greenDiamonds 12,480). One person, one bag.
    balance: 12480,
    // The viewer's SOL wallet. Read off the ONE demo money story
    // (portfolio/demoStory.LIQUID_SOL) instead of a local 24.5, which had the
    // same person holding 24.5 SOL here and 128.4 SOL on /portfolio.
    solBalance: LIQUID_SOL,
    stats: {
      floorSol: Math.min(...bundles.map((b) => b.priceSol)),
      volume24hSol: 186.4,
      // The hero's "Listings" used to publish 1,284 while the grid header
      // right under it counted the bundles it actually rendered — two numbers
      // for one thing, contradicting each other on the same screen. Derived.
      listings: bundles.length,
    },
    bundles,
  };
}
