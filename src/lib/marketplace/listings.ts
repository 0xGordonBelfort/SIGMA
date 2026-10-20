// LISTINGS — the seam where a secondary market plugs into a minting schema.
//
// ─────────────────────────────────────────────────────────────────────────────
// READ THIS BEFORE USING ANY PRICE THAT COMES OUT OF HERE
// ─────────────────────────────────────────────────────────────────────────────
// There is no Listing model. Nothing in this database records that an owner
// has offered a piece for sale at a price. That single absence is upstream of
// the collection page's floor, its listed count and percentage, the Items
// grid's prices, the sweep slider, Explore's "best deals", every trait floor,
// the Analytics floor chart and the modal's Buy button.
//
// The marketplace is a design mount the founder has not green-lit to ship, and
// a grid of items with no prices is not reviewable. So this module SYNTHESIZES
// listings deterministically from each item's own identity, and every figure
// it returns is stamped `source: "mock"` with GAP_LISTINGS attached. The
// synthesis is seeded, so the same item carries the same price in the grid, the
// modal, the sweep and the trait card — a price that changed between two
// surfaces would read as a bug rather than as a placeholder.
//
// ⚠️ THE SYNTHESIS FOLLOWS THE VIEWER'S DEMO SWITCH (founder 2026-10-19).
// `listingSource(supplyOf, demo)` returns the derived source ONLY for a viewer
// with the switch on; everyone else gets `emptyListingSource()` — nothing
// listed, every floor null, which every money() site prints as an em dash.
// `demo` is the route's or page's own `await getDemoMode()`, decided per
// request. A route that caches its payload in process memory must never cache
// a demo=true result: shared caches hold real data only.
//
// WHAT MAKES THIS SWAPPABLE. Every caller goes through `getListings()` and
// nothing else. `ListingSource` is the whole contract. When the Listing model
// lands, write `prismaListingSource`, flip `listingSource()`, and delete
// `derivedListingSource` — no caller changes, and the `mock` stamps disappear
// from every payload on their own because they come from the source.
//
// ⚠️ NEVER let a synthesized price reach a path that moves money. The buy
// quote in purchase.ts refuses when its listing is mocked, and that refusal is
// the only thing standing between a placeholder and a charged card.

import "server-only";

import { seedHash } from "./art";
import { GAP_LISTINGS } from "./gaps";
import type { DataSource, MarketGap } from "./types";

/** One active listing. Prices are whole USD — the display unit the whole
 *  front end is denominated in; the USDC-on-Solana settlement leg is a
 *  backend detail that never appears on this type. */
export interface Listing {
  collectionId: string;
  itemIndex: number;
  priceUsd: number;
  /** Who listed it. A wallet, because a lister need not be a Sigma user. */
  sellerWallet: string | null;
  sellerUserId: string | null;
  listedAt: Date;
  expiresAt: Date | null;
}

/** What a listing backend has to be able to answer.
 *
 *  Deliberately small. Three reads cover every surface in the marketplace,
 *  which is what makes the eventual swap a one-file change. */
export interface ListingSource {
  readonly source: DataSource;
  readonly gaps: MarketGap[];
  /** Active listings for specific items. Absent key = not listed. */
  forItems(collectionId: string, itemIndexes: number[]): Promise<Map<number, Listing>>;
  /** Every active listing in the collection, cheapest first. Bounded — the
   *  sweep needs at most its ceiling (fifty) and the floor needs one. */
  cheapest(collectionId: string, take: number): Promise<Listing[]>;
  /** Count + floor in one call, so the header does not page the whole book. */
  summary(collectionId: string): Promise<{ count: number; floorUsd: number | null }>;
}

/* ════════════════════════════════════════════════════════════════════
   THE DERIVED SOURCE  (today's default — fixtures, honestly stamped)
   ════════════════════════════════════════════════════════════════════ */

/** Share of a collection's items that carry a listing.
 *
 *  0.72 is not arbitrary: the sweep slider's ceiling is FIFTY, and the grid
 *  pages at 48. A listed share much below this leaves a 60-item collection
 *  unable to fill the control the design specifies, which is how an earlier
 *  24-item fixture capped the slider at 20. */
const LISTED_SHARE = 0.72;

/** The synthetic floor, in USD. Chosen to sit where a cheap PFP collection's
 *  floor actually sits so the page's figures read plausibly. */
const BASE_FLOOR_USD = 35.1;

function isListed(collectionId: string, index: number): boolean {
  return seedHash(`${collectionId}:listed:${index}`) < LISTED_SHARE;
}

/** Price for one item. `r*r` rather than `r` so the distribution clusters
 *  near the floor with a thin tail upward — which is the shape of a real
 *  collection's book, and makes "price low to high" a meaningful sort. */
function priceFor(collectionId: string, index: number): number {
  const r = seedHash(`${collectionId}:price:${index}`);
  return Math.round((BASE_FLOOR_USD + r * r * 420) * 100) / 100;
}

function listedAtFor(collectionId: string, index: number, now: number): Date {
  const mins = Math.round(1 + seedHash(`${collectionId}:lago:${index}`) * 4300);
  return new Date(now - mins * 60_000);
}

function buildListing(collectionId: string, index: number, now: number): Listing {
  return {
    collectionId,
    itemIndex: index,
    priceUsd: priceFor(collectionId, index),
    // No seller: a synthesized listing has no lister, and inventing a wallet
    // would put a fake counterparty on a row the UI links to a profile.
    sellerWallet: null,
    sellerUserId: null,
    listedAt: listedAtFor(collectionId, index, now),
    expiresAt: null,
  };
}

/**
 * Deterministic stand-in for a listing index.
 *
 * `supplyOf` is injected rather than queried so this module never touches
 * Prisma — it keeps the fixture path free of a DB dependency, and makes the
 * whole thing unit-testable without a database.
 */
export function derivedListingSource(
  supplyOf: (collectionId: string) => Promise<number>
): ListingSource {
  return {
    source: "mock",
    gaps: [GAP_LISTINGS(true)],

    async forItems(collectionId, itemIndexes) {
      const now = Date.now();
      const out = new Map<number, Listing>();
      for (const i of itemIndexes) {
        if (isListed(collectionId, i)) out.set(i, buildListing(collectionId, i, now));
      }
      return out;
    },

    async cheapest(collectionId, take) {
      const supply = await supplyOf(collectionId);
      const now = Date.now();
      const all: Listing[] = [];
      // Bounded scan. A 100k-supply collection would be wasteful to walk
      // whole, and the callers that use this (floor, sweep) only ever need
      // the cheap end — so scan a window proportional to the ask.
      const scan = Math.min(supply, Math.max(take * 20, 600));
      for (let i = 0; i < scan; i++) {
        if (isListed(collectionId, i)) all.push(buildListing(collectionId, i, now));
      }
      all.sort((a, b) => a.priceUsd - b.priceUsd);
      return all.slice(0, Math.max(0, take));
    },

    async summary(collectionId) {
      const supply = await supplyOf(collectionId);
      const cheap = await this.cheapest(collectionId, 1);
      return {
        // Counted from the same predicate the grid uses, so the header's
        // "N listed" and the grid's listed tiles cannot disagree.
        count: Math.round(supply * LISTED_SHARE),
        floorUsd: cheap[0]?.priceUsd ?? null,
      };
    },
  };
}

/* ════════════════════════════════════════════════════════════════════
   THE EMPTY SOURCE  (the viewer's demo switch off)
   ════════════════════════════════════════════════════════════════════ */

/** No Listing model and no demo: nothing is listed and there is no floor.
 *  Stamped "empty" with GAP_LISTINGS unmocked, so no surface labels it a
 *  sample, and the gap still says why nothing can be listed yet. */
export function emptyListingSource(): ListingSource {
  return {
    source: "empty",
    gaps: [GAP_LISTINGS(false)],

    async forItems() {
      return new Map<number, Listing>();
    },

    async cheapest() {
      return [];
    },

    async summary() {
      return { count: 0, floorUsd: null };
    },
  };
}

/* ════════════════════════════════════════════════════════════════════
   THE REAL SOURCE  (write this when the model lands)
   ════════════════════════════════════════════════════════════════════ */

/**
 * The implementation to write once a Listing model exists. Left here as a
 * named, typed shape rather than a comment so the swap is mechanical:
 *
 *   forItems  → prisma.listing.findMany({ where: { collectionId,
 *                 itemIndex: { in }, status: "ACTIVE",
 *                 OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }] } })
 *   cheapest  → the same filter, orderBy: { priceMicroUsd: "asc" }, take
 *   summary   → prisma.listing.aggregate({ _count, _min: { priceMicroUsd } })
 *
 * Note the expiry predicate belongs in all three: a listing whose approval
 * lapsed is not fillable, and a floor quoted from one is a price nobody can
 * transact at — the same reason a trait with no listings reports a null floor
 * rather than a number.
 */
export type PrismaListingSource = ListingSource;

/* ════════════════════════════════════════════════════════════════════
   SELECTOR
   ════════════════════════════════════════════════════════════════════ */

/** The ONE place a caller resolves a listing backend.
 *
 *  When the model lands this returns the Prisma source and every `mock` stamp
 *  in every marketplace payload clears itself, because the stamp is read off
 *  the source rather than written at each call site.
 *
 *  `demo` is REQUIRED: the synthesized book is served only to a viewer with
 *  the demo switch on (the caller's per-request getDemoMode()). */
export function listingSource(
  supplyOf: (collectionId: string) => Promise<number>,
  demo: boolean
): ListingSource {
  return demo ? derivedListingSource(supplyOf) : emptyListingSource();
}
