// OFFERS — the collection offer, the trait offer and the item offer.
//
// ─────────────────────────────────────────────────────────────────────────────
// NO OFFER MODEL EXISTS. THIS STORE IS PROCESS MEMORY.
// ─────────────────────────────────────────────────────────────────────────────
// An offer that cannot outlive a server restart is not an offer — it is a
// standing bid nobody can rely on. This module is therefore a WORKING SEAM,
// not a backend: it makes the Offers tab, the offer book, the bidder avatars
// and the modal's Make Offer drawer behave correctly end-to-end (you can place
// an offer, see it in the book, see it as yours, and cancel it), while being
// explicit that nothing persists.
//
// Concretely it is wrong in three ways a database would not be:
//   • it dies on restart, and Next's dev HMR resets it on edit;
//   • it is per-process, so two serverless instances disagree;
//   • it escrows nothing, so an offer is not funded and cannot be filled.
// The third is the one that matters most: `fill()` deliberately REFUSES. An
// offer book you can accept from without escrow is a way to lose an NFT for
// free, so the fill path stays shut until GAP_OFFERS and GAP_NFT_SETTLEMENT
// are built.
//
// ⚠️ NO SETTLEMENT ASSET APPEARS ANYWHERE ON THIS TYPE, AND NONE MAY BE ADDED.
// Sigma's front end is denominated in USD; the real asset is USDC on Solana
// and whatever the user holds is swapped in the background before the
// instruction fires. An earlier pass put "wSOL / WETH" on these forms,
// reasoning from OpenSea and Magic Eden — correct about them, wrong about this
// product, because it leaked the settlement leg into the one surface whose job
// is to hide it. An offer carries a USD amount and nothing else, and `money()`
// renders it so the currency toggle is the single switch for every figure.

import "server-only";

import { seedHash } from "./art";
import { GAP_OFFERS, GAP_NFT_SETTLEMENT } from "./gaps";
import { ROUTE_MESSAGES } from "./copy";
import type { DataSource, MarketGap } from "./types";

/** Server-side offer record. Mirrors MarketOffer minus the resolved bidder
 *  identity, which is joined on read so a handle change is never stale. */
export interface OfferRecord {
  id: string;
  collectionId: string;
  scope: "collection" | "trait" | "item";
  traitKey: string | null;
  itemIndex: number | null;
  priceUsd: number;
  quantity: number;
  remaining: number;
  /** Null for a seeded book entry — a synthesized bid has no bidder, and
   *  inventing a user id would put a fake counterparty behind an avatar that
   *  links to a profile. */
  bidderUserId: string | null;
  bidderWallet: string | null;
  createdAt: Date;
  expiresAt: Date;
  status: "ACTIVE" | "FILLED" | "CANCELLED" | "EXPIRED";
}

export interface CreateOfferInput {
  collectionId: string;
  scope: "collection" | "trait" | "item";
  traitKey?: string | null;
  itemIndex?: number | null;
  priceUsd: number;
  quantity?: number;
  durationDays: number;
  bidderUserId: string;
  bidderWallet?: string | null;
}

export interface OfferSource {
  readonly source: DataSource;
  readonly gaps: MarketGap[];
  list(collectionId: string): Promise<OfferRecord[]>;
  mine(collectionId: string, userId: string): Promise<OfferRecord[]>;
  create(input: CreateOfferInput): Promise<OfferRecord>;
  cancel(offerId: string, userId: string): Promise<{ ok: boolean; error?: string }>;
  /** Accepting an offer. Refuses — see the header. */
  fill(
    offerId: string,
    sellerUserId: string,
    itemIndex: number
  ): Promise<{ ok: boolean; error?: string; message?: string }>;
}

/* ════════════════════════════════════════════════════════════════════
   OFFER POLICY  (real rules, independent of where offers are stored)
   ════════════════════════════════════════════════════════════════════ */

/** Thirty days default, six months maximum.
 *
 *  Both numbers are the references' own, and the ceiling has a reason beyond
 *  parity: an approval that outlives the price it was signed against is a
 *  standing bid nobody is watching. */
export const MAX_OFFER_DAYS = 180;
export const DEFAULT_OFFER_DAYS = 30;
export const MIN_OFFER_USD = 0.01;
/** One offer cannot be good for more items than this. Matches the sweep
 *  ceiling, which is the largest multi-item action the UI offers. */
export const MAX_OFFER_QUANTITY = 50;

/** Validate an offer before it is stored. Returns an error CODE, not prose,
 *  so the route maps it to a message and the client can branch. */
export function validateOffer(input: CreateOfferInput): string | null {
  if (!(input.priceUsd >= MIN_OFFER_USD) || !Number.isFinite(input.priceUsd)) {
    return "PRICE_TOO_LOW";
  }
  if (input.priceUsd > 1e9) return "PRICE_TOO_HIGH";
  if (input.durationDays <= 0 || input.durationDays > MAX_OFFER_DAYS) {
    return "BAD_DURATION";
  }
  const qty = input.quantity ?? 1;
  if (!Number.isInteger(qty) || qty < 1 || qty > MAX_OFFER_QUANTITY) {
    return "BAD_QUANTITY";
  }
  if (input.scope === "trait" && !input.traitKey) return "TRAIT_REQUIRED";
  if (input.scope === "item" && input.itemIndex == null) return "ITEM_REQUIRED";
  // An ITEM offer is good for exactly one item by definition — the thing
  // being bid on. A quantity above one would be a collection offer wearing
  // an item offer's clothes.
  if (input.scope === "item" && qty !== 1) return "BAD_QUANTITY";
  return null;
}

/* ════════════════════════════════════════════════════════════════════
   THE IN-MEMORY SOURCE
   ════════════════════════════════════════════════════════════════════ */

/** Per-collection books of the offers USERS placed. Module-level: see the
 *  header's three caveats. Shared by every viewer, so it never holds a seeded
 *  level — those live in `seeds` and are merged in per read, demo only. */
const books = new Map<string, OfferRecord[]>();
/** The seeded demo levels per collection. Fixture data, viewer-independent,
 *  built lazily and only for a viewer with the demo switch on; a demo-off
 *  read never consults it. */
const seeds = new Map<string, OfferRecord[]>();
/** Monotonic id counter. Not Date.now()-based — two offers placed in the same
 *  millisecond would collide, and a React key collision in the book is a real
 *  render bug (one already cost this page a pass). */
let seq = 0;

function nextId(): string {
  seq += 1;
  return `off-${seq.toString(36)}-${(seq * 2654435761) % 0xffffffff}`;
}

/** A seeded book so the Offers tab is populated on a cold collection.
 *
 *  Levels descend from just under the floor, which is where real collection
 *  offers sit: a bid at or above the floor would simply buy the floor. */
function seedBook(collectionId: string, floorUsd: number | null): OfferRecord[] {
  const base = (floorUsd ?? 35.1) * 0.927;
  const now = Date.now();
  const traitSlots: (string | null)[] = [
    null, null, null, "Headwear:Crown", null, "Skin:Ice", null,
    null, "Skin:Gold", null, null, null, "Left Flipper:Gold Sword", null,
  ];
  return traitSlots.map((traitKey, i) => {
    const priceUsd = Math.round((base - i * base * 0.012) * 100) / 100;
    const quantity = 1 + Math.floor(seedHash(`${collectionId}:book:n:${i}`) * 7);
    return {
      id: `seed-${collectionId.slice(0, 8)}-${i}`,
      collectionId,
      scope: traitKey ? ("trait" as const) : ("collection" as const),
      traitKey,
      itemIndex: null,
      priceUsd,
      quantity,
      remaining: quantity,
      bidderUserId: null,
      bidderWallet: null,
      createdAt: new Date(now - Math.round(seedHash(`${collectionId}:book:t:${i}`) * 72) * 3_600_000),
      expiresAt: new Date(now + DEFAULT_OFFER_DAYS * 86_400_000),
      status: "ACTIVE" as const,
    };
  });
}

function bookFor(collectionId: string): OfferRecord[] {
  let b = books.get(collectionId);
  if (!b) {
    b = [];
    books.set(collectionId, b);
  }
  return b;
}

function seedsFor(collectionId: string, floorUsd: number | null): OfferRecord[] {
  let s = seeds.get(collectionId);
  if (!s) {
    s = seedBook(collectionId, floorUsd);
    seeds.set(collectionId, s);
  }
  return s;
}

/** Expire in place on read. There is no cron for a Map, and an expired offer
 *  left ACTIVE would keep showing in the book and keep counting toward the
 *  totals — the same staleness a real expiry predicate exists to prevent. */
function sweepExpired(rows: OfferRecord[]): OfferRecord[] {
  const now = Date.now();
  for (const r of rows) {
    if (r.status === "ACTIVE" && r.expiresAt.getTime() <= now) r.status = "EXPIRED";
  }
  return rows;
}

/**
 * The offer backend in use today.
 *
 * @param floorOf resolves a collection's floor, used ONLY to place the seeded
 *   book sensibly relative to it. Injected so this module never imports the
 *   listing source and the two cannot deadlock on each other.
 * @param demo the viewer's demo switch (REQUIRED). On, the seeded levels are
 *   merged under the users' offers; off, the book is the users' offers only.
 */
export function memoryOfferSource(
  floorOf: (collectionId: string) => Promise<number | null>,
  demo: boolean
): OfferSource {
  return {
    // Stamped from the viewer's switch, the way listings.ts stamps its own:
    // only a demo viewer is shown the seeded levels, so only a demo viewer's
    // book is "mock". Off, the book is the offers users placed and nothing
    // else — no sample in it, so nothing may label it one.
    source: demo ? "mock" : "empty",
    gaps: [GAP_OFFERS(demo)],

    async list(collectionId) {
      // Users' offers first (newest first, as `create` unshifts them), then
      // the seeded levels — the order the single seeded book used to hold.
      const placed = sweepExpired(bookFor(collectionId));
      const seeded = demo
        ? sweepExpired(seedsFor(collectionId, await floorOf(collectionId)))
        : [];
      return [...placed, ...seeded].filter((o) => o.status === "ACTIVE");
    },

    async mine(collectionId, userId) {
      // A seeded level has no bidder, so it is never anyone's.
      return sweepExpired(bookFor(collectionId)).filter(
        (o) => o.bidderUserId === userId && o.status === "ACTIVE"
      );
    },

    async create(input) {
      const book = bookFor(input.collectionId);
      const qty = input.quantity ?? 1;
      const rec: OfferRecord = {
        id: nextId(),
        collectionId: input.collectionId,
        scope: input.scope,
        traitKey: input.traitKey ?? null,
        itemIndex: input.itemIndex ?? null,
        priceUsd: Math.round(input.priceUsd * 100) / 100,
        quantity: qty,
        remaining: qty,
        bidderUserId: input.bidderUserId,
        bidderWallet: input.bidderWallet ?? null,
        createdAt: new Date(),
        expiresAt: new Date(Date.now() + input.durationDays * 86_400_000),
        status: "ACTIVE",
      };
      // Newest first within a price level: the book renders descending by
      // price, and ties should show the most recent bid on top.
      book.unshift(rec);
      return rec;
    },

    async cancel(offerId, userId) {
      for (const rows of books.values()) {
        const hit = rows.find((o) => o.id === offerId);
        if (!hit) continue;
        if (hit.bidderUserId !== userId) return { ok: false, error: "NOT_YOURS" };
        if (hit.status !== "ACTIVE") return { ok: false, error: "NOT_ACTIVE" };
        hit.status = "CANCELLED";
        return { ok: true };
      }
      // A seeded level (demo only) has no bidder: never the caller's.
      if (demo) {
        for (const rows of seeds.values()) {
          if (rows.some((o) => o.id === offerId)) return { ok: false, error: "NOT_YOURS" };
        }
      }
      return { ok: false, error: "NOT_FOUND" };
    },

    async fill() {
      // DELIBERATE REFUSAL, not an omission.
      //
      // Accepting an offer means handing over an NFT against funds that were
      // never escrowed, through a settlement path that does not exist. The
      // honest failure is to say so; a cheerful success here would be the
      // worst bug in the marketplace.
      //
      // Dev: offers cannot be accepted yet — there is no USDC escrow behind an
      // offer and no NFT settlement path to transfer the item. See GAP_OFFERS
      // and GAP_NFT_SETTLEMENT. The message itself is viewer copy.
      return {
        ok: false,
        error: "NO_ESCROW",
        message: ROUTE_MESSAGES.offerFillUnavailable,
      };
    },
  };
}

/** Gaps every offer surface should report, whether or not it wrote anything.
 *  `demo` is the viewer's switch (REQUIRED): GAP_OFFERS carries the sample
 *  copy only for a demo viewer. This was a constant built with
 *  GAP_OFFERS(true), so a viewer with Demo content off was told the book was
 *  a preview sample — a function, so no caller can reach that again. */
export function offerGaps(demo: boolean): MarketGap[] {
  return [GAP_OFFERS(demo), GAP_NFT_SETTLEMENT()];
}

/** The ONE place a caller resolves an offer backend. `demo` is the caller's
 *  per-request getDemoMode() — REQUIRED, so a missed caller fails to compile. */
export function offerSource(
  floorOf: (collectionId: string) => Promise<number | null>,
  demo: boolean
): OfferSource {
  return memoryOfferSource(floorOf, demo);
}

/** Test/dev helper — drop every book. Never called from a request path. */
export function __resetOfferBooks(): void {
  books.clear();
  seeds.clear();
}
