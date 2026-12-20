// ACTIVITY — the collection page's event feed, and a precise account of why
// nine of its ten event kinds cannot exist today.
//
// ─────────────────────────────────────────────────────────────────────────────
// THE HONEST ANSWER HERE IS MOSTLY "NO". THAT IS THE DESIGN.
// ─────────────────────────────────────────────────────────────────────────────
// `MarketActivityEvent` names ten kinds. Exactly ONE of them is producible
// from this schema:
//
//   Mint              ✅ one Mint row per primary sale, carrying ownerWallet,
//                        mintedAt, priceMicroUsdAtMint, txHash and chain. Real.
//   Sale              ❌ no Sale/Fill model. Mint.priceMicroUsdAtMint is the
//                        PRIMARY price, not a secondary sale (GAP_SECONDARY_SALES).
//   Transfer          ❌ no transfer index. Mint.ownerWallet is overwritten in
//                        place with no history (GAP_TRANSFERS).
//   Listing           ❌ no Listing model (GAP_LISTINGS).
//   Item Offer        ❌ \
//   Collection Offer  ❌  }  no Offer model; offers.ts is process memory and
//   Trait Offer       ❌ /   carries no event log at all (GAP_OFFERS).
//   Airdrop           ❌ nothing records a free distribution as distinct from a
//                        mint. A zero-price Mint row is not proof of an airdrop —
//                        it is equally a free mint — so inferring one would be a
//                        guess printed as an event.
//   Bid               ❌ \  AuctionBid/Auction rows exist, and they still cannot
//   Auction           ❌ /  be attributed to a collection. See below.
//
// ⚠️ AUCTION AND BID CANNOT BE JOINED TO A COLLECTION. A previous reading of
// this schema assumed they could, and the assumption is worth killing in
// writing: `Auction` has NO collectionId, no `collection` relation, and no
// relation to `Mint`. What it has is (kind, title, imageUrl, glyph, tier,
// currency, prices, sellerUserId, …) and an `assetId` that is a cNFT asset id
// the schema itself flags as unverified custody wiring — "a seller-supplied id
// proves nothing". `AuctionBid` hangs off `auctionId` and inherits exactly the
// same blindness. So there is no column, no join table and no convention that
// says "this auction is of an item from THIS collection". Joining on title or
// on imageUrl would be a string guess attached to a row with a price on it.
// Not available means not available: do not join Auction here.
//
// ─────────────────────────────────────────────────────────────────────────────
// WHY availableEvents AND unavailableEvents ARE TWO ARRAYS
// ─────────────────────────────────────────────────────────────────────────────
// The filter bar renders the unavailable kinds DISABLED. A filter chip that is
// enabled, clickable and always returns zero rows is worse than no chip: it
// reads as "this collection has had no sales" when the truth is "this product
// cannot record a sale yet". Splitting the vocabulary is the whole point — the
// bar can grey out nine chips and say why, instead of lying nine times.
//
// Note the distinction `availableEvents` draws: it is a property of the SCHEMA,
// not of this collection's history. A collection that has never minted still
// reports Mint as available (the chip stays live and the feed shows its empty
// state); `source: "empty"` is what says the history is empty.
//
// ─────────────────────────────────────────────────────────────────────────────
// ITEM ATTRIBUTION, AND THE ONE PIECE OF items.ts THIS FILE HAS TO RESTATE
// ─────────────────────────────────────────────────────────────────────────────
// Nothing links a Mint to the GeneratedItem it minted (GAP_ITEM_MINT_LINK).
// On EVM, Mint.tokenId IS the ERC-721 id and conventionally equals the item
// index, so it serves as a best-effort join; on Solana, mintAddress has no
// derivable relation to an index and the item is simply unknown. `item` is
// therefore populated where the convention applies and NULL where it does not.
// It is never guessed: putting a plausible item on a Mint row would attach a
// stranger's picture to a real person's wallet and tx hash.
//
// items.ts owns that convention and is the definition of record. This file
// re-states only its GUARD — the decimal-string test, the in-supply test and
// the 1-based-tokenId → 0-based-index shift — because items.ts exports no batch
// "items for these indexes" reader, and the one per-item reader it does export
// — getMarketItem() — runs a full traitCounts scan of the collection PER CALL.
// Hydrating a fifty-row page through it would be fifty full-collection reads.
// So this module reads the page's GeneratedItem rows in one query and projects
// them with the same exported helpers items.ts uses (traitCounts,
// deriveItemArt, listingSource, chainToDisplay, identitiesForWallets). When
// items.ts grows a batch-by-index reader, `hydrateItems` below should call it
// and this projection should be deleted.
//
// ─────────────────────────────────────────────────────────────────────────────
// FAILURE IS NOT EMPTINESS
// ─────────────────────────────────────────────────────────────────────────────
// `source: "empty"` is an AFFIRMATIVE claim — "the real source exists and this
// collection has genuinely never minted". A failed read is not that, so a read
// failure is never stamped `empty`; it returns `db` with no rows. MarketActivity
// has no `error` field (that lives on the route's envelope), so the route is
// what turns a failed read into a 200 carrying `error` next to empty rows —
// this loader's job is only to refuse to claim emptiness it cannot prove.

import "server-only";

import { prisma } from "@/lib/prisma";
import { resolveCollectionKey, chainToDisplay } from "./collection";
import { identitiesForWallets } from "./identity";
import { traitCounts } from "./items";
import { deriveItemArt } from "./art";
import { listingSource } from "./listings";
import {
  GAP_ITEM_MINT_LINK,
  GAP_LISTINGS,
  GAP_OFFERS,
  GAP_SECONDARY_SALES,
  GAP_TRANSFERS,
  mergeGaps,
} from "./gaps";
import type {
  MarketActivity,
  MarketActivityEvent,
  MarketActivityRow,
  MarketIdentity,
  MarketItem,
  MarketTrait,
} from "./types";

/* ════════════════════════════════════════════════════════════════════
   THE EVENT VOCABULARY, SPLIT
   ════════════════════════════════════════════════════════════════════ */

/** Kinds this schema can produce. See the header for the other nine. */
export const ACTIVITY_AVAILABLE_EVENTS: readonly MarketActivityEvent[] = ["Mint"];

/** Kinds the filter bar must render DISABLED. Listed in the type's own order
 *  so the bar's chips keep a stable position as kinds graduate from this array
 *  to the one above. */
export const ACTIVITY_UNAVAILABLE_EVENTS: readonly MarketActivityEvent[] = [
  "Sale",
  "Transfer",
  "Listing",
  "Item Offer",
  "Collection Offer",
  "Trait Offer",
  "Airdrop",
  "Bid",
  "Auction",
];

/** 50 rows — a feed page, deeper than the grid's 48 tiles because an activity
 *  row is one line rather than one card. */
export const ACTIVITY_PAGE_SIZE = 50;
/** Hard ceiling on one request, same contract as ITEMS_MAX_TAKE: never return
 *  a collection's whole history in one response. */
export const ACTIVITY_MAX_TAKE = 200;
/** Cap on the client-supplied `events` list. Ten kinds exist; anything longer
 *  is noise or an attempt to make the intersection below expensive. */
const MAX_EVENT_FILTER = 16;

/* ════════════════════════════════════════════════════════════════════
   CURSOR
   ════════════════════════════════════════════════════════════════════ */

// Keyset, not offset. The feed is ordered by a clock that keeps ticking: with
// `skip`, a mint landing between page 1 and page 2 shifts every row down one
// and the reader sees a duplicate. (mintedAt, id) is a total order — mintedAt
// has second-or-better resolution but is NOT unique, and two mints in the same
// transaction batch share it, so `id` is the tiebreak rather than decoration.
const CURSOR_SEP = "|";

function encodeCursor(at: Date, id: string): string {
  return `${at.toISOString()}${CURSOR_SEP}${id}`;
}

function parseCursor(raw: string | null | undefined): { at: Date; id: string } | null {
  if (!raw) return null;
  const sep = raw.indexOf(CURSOR_SEP);
  if (sep <= 0) return null;
  const at = new Date(raw.slice(0, sep));
  const id = raw.slice(sep + 1);
  // A malformed cursor is ignored rather than rejected: the caller gets page
  // one, which is wrong but harmless, where a throw would blank the tab.
  if (!id || Number.isNaN(at.getTime())) return null;
  return { at, id };
}

/* ════════════════════════════════════════════════════════════════════
   HELPERS
   ════════════════════════════════════════════════════════════════════ */

/** Minutes between then and now, floored at 0 — clocks skew and a negative
 *  "ago" renders as "in 3 minutes" on a row that already happened. */
function minutesAgo(d: Date, now: number): number {
  return Math.max(0, Math.round((now - d.getTime()) / 60_000));
}

/** GeneratedItem.traits is `{ layerName: valueName }` JSON. Narrowed without
 *  trusting it: a row written by an older generator can hold anything, and a
 *  crash over one malformed row would take out the whole tab. */
function parseTraitJson(raw: unknown): { label: string; value: string }[] {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return [];
  return Object.entries(raw as Record<string, unknown>)
    .filter(([k, v]) => typeof k === "string" && typeof v === "string" && v !== "")
    .map(([label, value]) => ({ label, value: value as string }));
}

/** ⚠️ EVM TOKEN IDS ARE 1-BASED AND ITEM INDEXES ARE 0-BASED.
 *
 *  Verified against the contract rather than assumed:
 *  contracts/evm/SigmaNFTCollection.sol:156 mints with
 *  `uint256 tokenId = ++totalMinted;` — a PRE-increment, so the first token
 *  ever minted is id 1 — and the file's own header (line 31) says so:
 *  "from 1 (`++totalMinted`), while the trait engine indexes items from 0".
 *  GeneratedItem.index is 0-based (`@@unique([collectionId, index])`).
 *
 *  Getting this wrong is silent: both numbers are plausible, so an off-by-one
 *  would quietly attach the neighbouring item's picture and rank to a real
 *  wallet's mint row. items.ts names the same constant EVM_TOKEN_ID_BASE and
 *  is the definition of record; this is the same claim, not a second one. */
const EVM_TOKEN_ID_BASE = 1;

/** The EVM tokenId → item index guard, restated from items.ts.
 *
 *  EVM ONLY, stated as a chain test rather than inferred from tokenId being
 *  null: the convention is an ERC-721 fact, and a Solana mint carries a
 *  mintAddress with no derivable relation to an index. A Solana mint row
 *  therefore appears in the feed with its wallet, price and signature intact
 *  and `item: null` — which is the honest shape, not a degraded one.
 *
 *  Also rejects anything that is not a plain integer landing inside the
 *  collection's supply: a tokenId of 10^30 is perfectly valid on chain and is
 *  not an item index, and one outside supply means the contract behind this
 *  collection does not follow the convention at all. */
function itemIndexForMint(
  tokenId: string | null,
  chain: string,
  supply: number
): number | null {
  if (chain !== "ETHEREUM" && chain !== "ROBINHOOD") return null;
  if (!tokenId) return null;
  if (!/^\d{1,9}$/.test(tokenId)) return null;
  const idx = Number(tokenId) - EVM_TOKEN_ID_BASE;
  if (!Number.isInteger(idx) || idx < 0 || idx >= supply) return null;
  return idx;
}

/** The Mint row shape this module reads. Narrow on purpose — gasMicroUsdAtMint
 *  is internal gas accounting and the schema is explicit that nothing which
 *  renders to a user may read it, so it is not selected here. */
interface MintRow {
  id: string;
  index: number | null;
  chain: string;
  ownerWallet: string;
  mintedAt: Date;
  priceMicroUsdAtMint: bigint;
  txHash: string | null;
  mintAddress: string | null;
  tokenId: string | null;
}

/**
 * One query for the page's GeneratedItem rows, projected to MarketItem.
 *
 * See the header for why this projection exists rather than a call into
 * items.ts. Every derived field goes through the same exported helper items.ts
 * uses, so an item in the activity feed is the same object it is in the grid.
 */
async function hydrateItems(
  collectionId: string,
  collectionSlug: string,
  collectionName: string,
  supply: number,
  mints: MintRow[],
  identities: Map<string, MarketIdentity>,
  now: number,
  demo: boolean
): Promise<Map<number, MarketItem>> {
  const out = new Map<number, MarketItem>();
  const indexes = [...new Set(mints.map((m) => m.index).filter((i): i is number => i != null))];
  if (indexes.length === 0) return out;

  // The mint that (conventionally) produced each index, so the item's owner,
  // price and chain come from the row the feed is already showing rather than
  // from a second lookup that could disagree with it.
  const mintByIndex = new Map<number, MintRow>();
  for (const m of mints) {
    if (m.index != null && !mintByIndex.has(m.index)) mintByIndex.set(m.index, m);
  }

  // The viewer's demo switch decides whether the synthesized book is read at
  // all; switched off, nothing on the page is listed (listings.ts header).
  const listings = listingSource(async () => supply, demo);
  const [rows, counts, listingMap] = await Promise.all([
    prisma.generatedItem
      .findMany({
        where: { collectionId, index: { in: indexes } },
        select: {
          id: true,
          index: true,
          traits: true,
          rarityScore: true,
          rarityRank: true,
          imageUrl: true,
          createdAt: true,
        },
      })
      .catch(() => [] as never[]),
    // Collection-wide, because a trait's rarity is a property of the
    // collection and not of the rows on screen. One DB-side aggregate
    // (items.ts groups the JSON key in SQL), shared by every row in the page.
    traitCounts(collectionId).catch(() => ({ counts: new Map<string, number>(), total: 0 })),
    listings.forItems(collectionId, indexes),
  ]);

  for (const row of rows) {
    const parsed = parseTraitJson(row.traits);
    const traits: MarketTrait[] = parsed.map((t) => {
      const count = counts.counts.get(`${t.label}:${t.value}`) ?? 0;
      return {
        label: t.label,
        value: t.value,
        count,
        pct: counts.total > 0 ? (count / counts.total) * 100 : 0,
      };
    });

    const mint = mintByIndex.get(row.index) ?? null;
    const listing = listingMap.get(row.index);

    out.set(row.index, {
      id: row.id,
      index: row.index,
      // Display is 1-based: an item labelled #0 reads as a bug.
      num: row.index + 1,
      name: `${collectionName} #${row.index + 1}`,
      imageUrl: row.imageUrl,
      art: deriveItemArt(collectionSlug, row.index, parsed),
      rank: row.rarityRank,
      rarityScore: row.rarityScore,
      traits,

      owner: mint ? identities.get(mint.ownerWallet) ?? null : null,
      minted: !!mint,
      mintedIso: mint ? mint.mintedAt.toISOString() : null,
      mintPriceUsd: mint ? Number(mint.priceMicroUsdAtMint) / 1_000_000 : null,
      chain: mint ? chainToDisplay(mint.chain) : null,
      assetId: mint ? mint.mintAddress ?? mint.tokenId ?? null : null,

      listed: !!listing,
      priceUsd: listing?.priceUsd ?? null,
      // The mint price is a real sale price but it is not a "last sale" in the
      // sense the card means — printing a drop's sticker price as market
      // activity is the conflation GAP_SECONDARY_SALES exists to name.
      lastSaleUsd: null,
      topOfferUsd: null,
      listedAgoMin: listing ? minutesAgo(listing.listedAt, now) : null,
      lastSaleAgoMin: null,
      // No transfer index, so "transferred" has no clock at all.
      transferredAgoMin: null,
      createdAgoMin: minutesAgo(row.createdAt, now),
    });
  }

  return out;
}

/* ════════════════════════════════════════════════════════════════════
   THE LOADER
   ════════════════════════════════════════════════════════════════════ */

export interface GetActivityOpts {
  /** Rows per page. Defaults to ACTIVITY_PAGE_SIZE, capped at ACTIVITY_MAX_TAKE. */
  take?: number;
  /** The filter bar's selection. Intersected with ACTIVITY_AVAILABLE_EVENTS —
   *  a request for an unavailable kind narrows the feed, it never invents one.
   *  Omitted or empty means "every available kind". */
  events?: MarketActivityEvent[];
  /** Opaque keyset cursor from a previous page's `nextCursor`.
   *
   *  ⚠️ Additive to the signature the Activity route was specified against
   *  ({ take, events }), because `nextCursor` is unusable without a way to
   *  send it back. A caller that passes only take/events is unaffected. */
  cursor?: string | null;
  /** The viewer's demo switch — the route's per-request getDemoMode(),
   *  REQUIRED. On, a row's item carries the synthesized listing; off, no item
   *  is listed and GAP_LISTINGS is not stamped mocked. */
  demo: boolean;
}

/**
 * The Activity tab's feed for one collection.
 *
 * @param collectionKey  collection id OR slug — resolveCollectionKey handles both
 * @returns null when no such collection exists (a 404, not an empty feed)
 */
export async function getMarketActivity(
  collectionKey: string,
  opts: GetActivityOpts
): Promise<MarketActivity | null> {
  const resolved = await resolveCollectionKey(collectionKey);
  if (!resolved) return null;

  const col = await prisma.collection
    .findUnique({
      where: { id: resolved.id },
      select: { id: true, slug: true, name: true, supply: true },
    })
    .catch(() => null);
  if (!col) return null;

  const take = Math.min(ACTIVITY_MAX_TAKE, Math.max(1, Math.floor(opts.take ?? ACTIVITY_PAGE_SIZE)));
  const cursor = parseCursor(opts.cursor);

  // Every kind this module can serve is attached to the same payload so the
  // filter bar can explain each disabled chip from the gap that disables it.
  const gaps = mergeGaps([
    GAP_SECONDARY_SALES(),
    GAP_TRANSFERS(),
    GAP_LISTINGS(opts.demo),
    GAP_OFFERS(),
    GAP_ITEM_MINT_LINK(),
  ]);

  const available = [...ACTIVITY_AVAILABLE_EVENTS];
  const unavailable = [...ACTIVITY_UNAVAILABLE_EVENTS];

  // ── The requested filter, intersected with what exists ──
  const requested = (opts.events ?? []).slice(0, MAX_EVENT_FILTER);
  const wanted =
    requested.length === 0 ? available : available.filter((e) => requested.includes(e));

  if (wanted.length === 0) {
    // The caller asked only for kinds that cannot exist. Zero rows is the
    // correct answer and it is NOT a claim about this collection's history, so
    // it is stamped "empty" (the real source, genuinely returning nothing for
    // this filter) rather than "db" — and `availableEvents` next to it is what
    // tells the client that the filter, not the collection, is why.
    return {
      rows: [],
      availableEvents: available,
      unavailableEvents: unavailable,
      nextCursor: null,
      source: "empty",
      gaps,
    };
  }

  // ── The one real read: CONFIRMED mints, newest first ──
  //
  // CONFIRMED only. A PENDING mint has not happened and a FAILED one never
  // will; an activity feed is a record of events, and showing either would put
  // a tx hash on a row that has no receipt. This is also the shape of
  // @@index([collectionId, status]).
  //
  // take + 1 is the has-next-page sentinel: one extra row tells us whether to
  // emit a cursor without a second COUNT over the whole history.
  let read: MintRow[] | null = null;
  try {
    const rows = await prisma.mint.findMany({
      where: {
        collectionId: col.id,
        status: "CONFIRMED",
        ...(cursor
          ? {
              OR: [
                { mintedAt: { lt: cursor.at } },
                { mintedAt: cursor.at, id: { lt: cursor.id } },
              ],
            }
          : {}),
      },
      orderBy: [{ mintedAt: "desc" }, { id: "desc" }],
      take: take + 1,
      select: {
        id: true,
        chain: true,
        ownerWallet: true,
        mintedAt: true,
        priceMicroUsdAtMint: true,
        txHash: true,
        mintAddress: true,
        tokenId: true,
      },
    });
    read = rows.map((r) => ({
      ...r,
      index: itemIndexForMint(r.tokenId, r.chain, col.supply),
    }));
  } catch {
    read = null;
  }

  if (read === null) {
    // A failed read is NOT an empty collection. See the header: `empty` is an
    // affirmative claim this loader has not earned, so it stamps `db` with no
    // rows and lets the route attach the `error` string.
    return {
      rows: [],
      availableEvents: available,
      unavailableEvents: unavailable,
      nextCursor: null,
      source: "db",
      gaps,
    };
  }

  const hasMore = read.length > take;
  const page = hasMore ? read.slice(0, take) : read;

  if (page.length === 0) {
    // Genuinely nothing left. Distinguish "never minted" from "walked off the
    // end of a paged feed": only the first is an empty collection, and the
    // count runs on this path alone so the normal path pays nothing for it.
    const minted = cursor
      ? 1
      : await prisma.mint
          .count({ where: { collectionId: col.id, status: "CONFIRMED" } })
          .catch(() => -1);
    return {
      rows: [],
      availableEvents: available,
      unavailableEvents: unavailable,
      nextCursor: null,
      // -1 is the count's own failure: unknown, so not stamped `empty`.
      source: minted === 0 ? "empty" : "db",
      gaps,
    };
  }

  const now = Date.now();

  // One batch for every counterparty on the page — the identity helpers take
  // arrays and return Maps precisely so a fifty-row feed is two queries and
  // not a hundred. An unresolved wallet comes back as an anonymous identity
  // with href null, which renders as a truncated address with no anchor.
  const identities = await identitiesForWallets(page.map((m) => m.ownerWallet));

  const items = await hydrateItems(
    col.id,
    col.slug,
    col.name,
    col.supply,
    page,
    identities,
    now,
    opts.demo
  );

  const rows: MarketActivityRow[] = page.map((m) => {
    const item = m.index != null ? items.get(m.index) ?? null : null;
    return {
      // Prefixed by kind rather than bare: these ids are React keys in a feed
      // that will eventually interleave Mint rows with Sale and Transfer rows
      // from other tables, and a cuid is only unique within its own table.
      id: `mint:${m.id}`,
      event: "Mint",
      item,
      // ⚠️ THE ONE FIGURE HERE THAT DOES NOT FAIL CLOSED, deliberately.
      // priceMicroUsdAtMint is non-nullable, so 0 is a KNOWN price — a free
      // mint — not a missing one, and rendering an em dash for it would hide a
      // real fact. Every other money field in this module is null when
      // unknown. Divided by 1e6 at this edge, which is the serializer boundary
      // for micro-USD.
      priceUsd: Number(m.priceMicroUsdAtMint) / 1_000_000,
      // One Mint row is one item. Real, not a placeholder 1.
      qty: 1,
      rank: item?.rank ?? null,
      // NULL, and not the collection or a treasury wallet: the item was
      // MINTED, not sent. A mint has no sender, and naming one would invent a
      // counterparty on a row that links counterparties to profiles.
      from: null,
      to: identities.get(m.ownerWallet) ?? null,
      agoMin: minutesAgo(m.mintedAt, now),
      atIso: m.mintedAt.toISOString(),
      // The receipt. Null for a row whose tx hash was never recorded — which
      // is possible on older mints, and is why the column is nullable. Also
      // null on every row but the lowest token's of a multi-token EVM mint:
      // the hash is unique, so one row of the transaction carries it.
      txHash: m.txHash ?? null,
    };
  });

  const last = page[page.length - 1];
  return {
    rows,
    availableEvents: available,
    unavailableEvents: unavailable,
    nextCursor: hasMore ? encodeCursor(last.mintedAt, last.id) : null,
    // "db" and not "derived": every field on a Mint row is read, not computed.
    // `agoMin` is per-read, but it is a rendering of atIso rather than a
    // separate claim.
    source: "db",
    gaps,
  };
}
