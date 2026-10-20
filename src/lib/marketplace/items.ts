// The item loader — GeneratedItem (+ Mint, + listings) → MarketItem.
//
// This is the spine of the marketplace: the Items grid, Explore's four rails,
// the Traits board's mosaics, the Holders tab's thumbnail strips, the Activity
// feed's rows and the NFT modal all render MarketItem, and they all come
// through here so an item is the same object everywhere it appears.
//
// ─────────────────────────────────────────────────────────────────────────────
// TWO TABLES, ONE ITEM, AND NO KEY BETWEEN THEM
// ─────────────────────────────────────────────────────────────────────────────
// GeneratedItem is the generation output — traits, rarity rank, and eventually
// composited art. Mint is the catalog of what actually minted — owner wallet,
// mint price, chain, tx. The schema forbids collapsing them ("GeneratedItem is
// NOT Mint"), and it is right to.
//
// But there is NO FOREIGN KEY between them: Mint carries no generatedItemId
// and no itemIndex. So the catalog knows a wallet minted something from a
// collection and not which piece. The consequences are precise:
//
//   • Aggregates are SOUND. Owner counts, the cap table, mints-per-day and
//     total mint volume all group over Mint alone and need no attribution.
//   • Per-item attribution is NOT. An item's owner and its mint price are
//     knowable only where Mint.tokenId can serve as the index — which is the
//     EVM convention (tokenId IS the ERC-721 id) and nothing at all on Solana.
//
// So `owner` is populated when the join is available and null when it is not,
// with GAP_ITEM_MINT_LINK attached. It is never guessed: handing an item a
// wallet picked from the collection's minters would put a real person's
// profile link on a piece they may not own.

import "server-only";

import { prisma } from "@/lib/prisma";
import { deriveItemArt } from "./art";
import { identitiesForWallets } from "./identity";
import { listingSource, type Listing } from "./listings";
import { chainToDisplay } from "./collection";
import {
  GAP_ITEM_MINT_LINK,
  GAP_LISTINGS,
  GAP_SECONDARY_SALES,
  GAP_TRANSFERS,
  GAP_OFFERS,
  mergeGaps,
} from "./gaps";
import type {
  MarketItem,
  MarketItemSort,
  MarketItemsPage,
  MarketTrait,
} from "./types";

/** 48 per page — the same window the collections board uses. */
export const ITEMS_PAGE_SIZE = 48;
/** Hard ceiling on one request. The load-bearing half of the pagination
 *  contract: never return a whole collection's items in one response. */
export const ITEMS_MAX_TAKE = 200;

export interface ItemFilter {
  /** `<category>:<value>` tokens. An item must carry ALL of them. */
  traits?: string[];
  /** "listed" | "unlisted" | undefined (both). */
  status?: "listed" | "unlisted";
  minPriceUsd?: number;
  maxPriceUsd?: number;
  /** Free-text over the item number. */
  q?: string;
}

/** GeneratedItem.traits is `{ layerName: valueName }` JSON. Narrow it without
 *  trusting it: a row written by an older generator, or by hand, can hold
 *  anything, and a crash in the grid over one malformed row would take out
 *  the page. */
function parseTraitJson(raw: unknown): { label: string; value: string }[] {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return [];
  return Object.entries(raw as Record<string, unknown>)
    .filter(([k, v]) => typeof k === "string" && typeof v === "string" && v !== "")
    .map(([label, value]) => ({ label, value: value as string }));
}

/** Minutes between then and now, floored at 0. */
function agoMin(d: Date | null | undefined, now: number): number | null {
  if (!d) return null;
  return Math.max(0, Math.round((now - d.getTime()) / 60_000));
}

/**
 * Trait counts across the whole collection — `<label>:<value>` → count.
 *
 * Counted over every GeneratedItem rather than the page, because a trait's
 * rarity is a property of the collection, not of the 48 rows on screen. Done
 * in one pass and cached per request by the caller; a 10k collection is one
 * findMany of a small JSON column, which is cheaper than 48 per-item queries.
 *
 * ⚠️ AGGREGATE ONLY. The creator-only traits route returns imageUrls and
 * rarity WEIGHTS because those let someone pre-compute the rarity table and
 * lift the art before mint. This reads neither — only the assignments that
 * already exist on generated rows.
 */
export async function traitCounts(
  collectionId: string
): Promise<{ counts: Map<string, number>; total: number }> {
  const counts = new Map<string, number>();

  const total = await prisma.generatedItem
    .count({ where: { collectionId } })
    .catch(() => 0);
  if (total === 0) return { counts, total: 0 };

  // ⚠️ RAW SQL BECAUSE PRISMA CANNOT GROUP BY A JSON KEY, AND THE OBVIOUS
  // ALTERNATIVE DOES NOT SCALE. The first version of this read every
  // GeneratedItem's `traits` with no take and reduced in Node; MAX_SUPPLY is
  // 100,000 (the collections create route's ceiling), so on a large drop that
  // pulls 100k JSON blobs into one request to produce a few hundred counts.
  // The house rule is explicit that aggregates are computed DB-side and that
  // folding a findMany in Node is not a simplification to reach for.
  //
  // `traits::jsonb` is a no-op cast when the column is already jsonb (which
  // is what Prisma's Json maps to on Postgres) and a valid widening when it
  // is json, so the query is correct either way rather than depending on
  // which the live column happens to be.
  try {
    const rows = await prisma.$queryRaw<
      { layer: string; value: string; n: bigint }[]
    >`
      SELECT kv.key AS layer, kv.value AS value, COUNT(*)::bigint AS n
      FROM "GeneratedItem" gi,
           jsonb_each_text(gi."traits"::jsonb) AS kv
      WHERE gi."collectionId" = ${collectionId}
      GROUP BY 1, 2
    `;
    for (const r of rows) {
      if (!r.layer || !r.value) continue;
      counts.set(`${r.layer}:${r.value}`, Number(r.n));
    }
    return { counts, total };
  } catch {
    // A failed aggregate must not take out the grid: items still render, with
    // every trait count at 0 and its percentage withheld downstream. Counting
    // is decoration on an item tile; the item is not.
    return { counts, total };
  }
}

/** The per-VALUE distribution the Traits board and the filter sidebar need —
 *  the same aggregate as traitCounts, shaped as rows. */
export async function traitDistribution(
  collectionId: string
): Promise<{ layer: string; value: string; count: number; pct: number }[]> {
  const { counts, total } = await traitCounts(collectionId);
  const out: { layer: string; value: string; count: number; pct: number }[] = [];
  for (const [key, count] of counts) {
    const i = key.indexOf(":");
    if (i < 0) continue;
    out.push({
      layer: key.slice(0, i),
      value: key.slice(i + 1),
      count,
      pct: total > 0 ? (count / total) * 100 : 0,
    });
  }
  // Rarest first within a layer: the board leads with what is scarce, which
  // is the only ordering a rarity surface can defend.
  return out.sort((a, b) =>
    a.layer === b.layer ? a.count - b.count : a.layer.localeCompare(b.layer)
  );
}

/** How a 1-based ERC-721 token id becomes a 0-based item index.
 *
 *  ⚠️ VERIFIED AGAINST THE CONTRACT, NOT ASSUMED. SigmaNFTCollection.sol:156
 *  mints with `uint256 tokenId = ++totalMinted;` — a PRE-increment, so the
 *  first token ever minted is id 1, not 0. GeneratedItem.index is 0-based
 *  (`@@unique([collectionId, index])`, "0-based position in the collection").
 *
 *  Off by one here puts the wrong owner on every card and the wrong mint
 *  price on every item — silently, because both numbers are plausible. Named
 *  as a constant with its source rather than written inline as arithmetic,
 *  so the next reader can check the claim instead of re-deriving it. */
export const EVM_TOKEN_ID_BASE = 1;

/** The tokenId → item index conversion, exported so no other loader
 *  re-derives it. Two copies of an off-by-one is two chances to get it
 *  wrong in opposite directions. Returns null when the id cannot be an
 *  index of this collection. */
export function itemIndexForTokenId(
  tokenId: string | null | undefined,
  supply: number
): number | null {
  if (!tokenId || !/^\d{1,9}$/.test(tokenId)) return null;
  const idx = Number(tokenId) - EVM_TOKEN_ID_BASE;
  if (!Number.isInteger(idx) || idx < 0 || idx >= supply) return null;
  return idx;
}

/** The EVM best-effort item↔mint join. See this file's header.
 *
 *  Returns a map from item index to the mint that (conventionally) minted it.
 *  Empty on Solana, by design rather than by omission. */
async function mintsByItemIndex(
  collectionId: string,
  supply: number
): Promise<Map<number, { ownerWallet: string; mintedAt: Date; priceMicroUsdAtMint: bigint; chain: string; mintAddress: string | null; tokenId: string | null }>> {
  const out = new Map<
    number,
    {
      ownerWallet: string;
      mintedAt: Date;
      priceMicroUsdAtMint: bigint;
      chain: string;
      mintAddress: string | null;
      tokenId: string | null;
    }
  >();
  const rows = await prisma.mint
    .findMany({
      // EVM only. The tokenId convention is an ERC-721 fact; a Solana mint
      // carries mintAddress and no derivable index, so including those rows
      // would only add weight. Stated as a chain filter rather than relying
      // on tokenId being null there.
      where: {
        collectionId,
        status: "CONFIRMED",
        tokenId: { not: null },
        chain: { in: ["ETHEREUM", "ROBINHOOD"] },
      },
      select: {
        tokenId: true,
        ownerWallet: true,
        mintedAt: true,
        priceMicroUsdAtMint: true,
        chain: true,
        mintAddress: true,
      },
      // Cap it: this is a convenience join, not the cap table, and an
      // unbounded read of a 100k-supply collection to decorate 48 tiles is
      // the wrong trade. The grid pages, so the uncovered tail simply shows
      // no owner — which is already the Solana case.
      take: 5000,
    })
    .catch(() => []);
  for (const m of rows) {
    if (!m.tokenId) continue;
    // Decimal string by contract (a uint256 does not fit int8). Reject
    // anything that is not a plain integer inside the collection's supply:
    // a tokenId of 10^30 is valid on chain and is not an item index.
    if (!/^\d{1,9}$/.test(m.tokenId)) continue;
    // 1-based on chain → 0-based index. See EVM_TOKEN_ID_BASE.
    const idx = Number(m.tokenId) - EVM_TOKEN_ID_BASE;
    if (!Number.isInteger(idx) || idx < 0 || idx >= supply) continue;
    out.set(idx, { ...m, tokenId: m.tokenId });
  }
  return out;
}

interface BuildCtx {
  collectionId: string;
  collectionKey: string;
  collectionName: string;
  now: number;
  counts: Map<string, number>;
  traitTotal: number;
  listings: Map<number, Listing>;
  mints: Map<number, Awaited<ReturnType<typeof mintsByItemIndex>> extends Map<number, infer V> ? V : never>;
  identities: Map<string, import("./types").MarketIdentity>;
}

function buildItem(
  row: { id: string; index: number; traits: unknown; rarityScore: number; rarityRank: number; imageUrl: string | null; createdAt: Date },
  ctx: BuildCtx
): MarketItem {
  const parsed = parseTraitJson(row.traits);
  const traits: MarketTrait[] = parsed.map((t) => {
    const count = ctx.counts.get(`${t.label}:${t.value}`) ?? 0;
    return {
      label: t.label,
      value: t.value,
      count,
      pct: ctx.traitTotal > 0 ? (count / ctx.traitTotal) * 100 : 0,
    };
  });

  const listing = ctx.listings.get(row.index);
  const mint = ctx.mints.get(row.index);
  const owner = mint ? ctx.identities.get(mint.ownerWallet) ?? null : null;

  return {
    id: row.id,
    index: row.index,
    // Display is 1-based: an item labelled #0 reads as a bug, and every
    // reference the design shows is #1-up.
    num: row.index + 1,
    name: `${ctx.collectionName} #${row.index + 1}`,
    imageUrl: row.imageUrl,
    art: deriveItemArt(ctx.collectionKey, row.index, parsed),
    rank: row.rarityRank,
    rarityScore: row.rarityScore,
    traits,

    owner,
    minted: !!mint,
    mintedIso: mint ? mint.mintedAt.toISOString() : null,
    mintPriceUsd: mint ? Number(mint.priceMicroUsdAtMint) / 1_000_000 : null,
    chain: mint ? chainToDisplay(mint.chain) : null,
    assetId: mint ? mint.mintAddress ?? mint.tokenId ?? null : null,

    listed: !!listing,
    priceUsd: listing?.priceUsd ?? null,
    // No secondary-sale table. The MINT price is a real sale price but it is
    // not a "last sale" in the sense the card means — conflating them would
    // print a drop's sticker price as market activity.
    lastSaleUsd: null,
    topOfferUsd: null,
    listedAgoMin: listing ? agoMin(listing.listedAt, ctx.now) : null,
    lastSaleAgoMin: null,
    // No transfer index exists, so "transferred" has no clock. The mint is
    // the only ownership event we hold.
    transferredAgoMin: null,
    createdAgoMin: agoMin(row.createdAt, ctx.now),
  };
}

/** Which sorts can be served, given that nine of the twelve the design offers
 *  depend on a listing or a sale. A sort whose key is unavailable is REFUSED
 *  by the route rather than silently ignored — a control that appears to work
 *  and does nothing is worse than one that says why it cannot. */
export const SUPPORTED_SORTS: Record<MarketItemSort, "db" | "listing" | "unavailable"> = {
  "rank-asc": "db",
  "rank-desc": "db",
  "recent-created": "db",
  "price-asc": "listing",
  "price-desc": "listing",
  "recent-listed": "listing",
  // Need a secondary-sale table and a transfer index respectively.
  "recent-sale": "unavailable",
  "recent-transfer": "unavailable",
};

export interface GetItemsOpts {
  skip?: number;
  take?: number;
  sort?: MarketItemSort;
  filter?: ItemFilter;
  /** The viewer's demo switch — the caller's per-request getDemoMode(),
   *  REQUIRED. On, items carry the synthesized listing (price, listed flag);
   *  off, nothing is listed, every price is null and GAP_LISTINGS is not
   *  stamped mocked. */
  demo: boolean;
}

/**
 * One page of a collection's items.
 *
 * ⚠️ SORTING AND FILTERING ON SYNTHESIZED PRICES HAPPENS IN NODE, and that is
 * a real limitation rather than a style choice: a price that does not exist in
 * a column cannot be ordered by Postgres. To keep it bounded, a price sort or
 * a price filter reads a WINDOW of the collection (capped) and orders within
 * it, and the payload says so through its gaps. When the Listing model lands,
 * these move into the query's orderBy and the cap disappears.
 */
export async function getMarketItems(
  collectionKey: string,
  opts: GetItemsOpts
): Promise<MarketItemsPage | null> {
  const col = await prisma.collection
    .findFirst({
      where: { OR: [{ id: collectionKey }, { slug: collectionKey.toLowerCase() }] },
      select: { id: true, slug: true, name: true, supply: true },
    })
    .catch(() => null);
  if (!col) return null;

  const skip = Math.max(0, Math.floor(opts.skip ?? 0));
  const take = Math.min(ITEMS_MAX_TAKE, Math.max(1, Math.floor(opts.take ?? ITEMS_PAGE_SIZE)));
  const sort: MarketItemSort = opts.sort ?? "rank-asc";
  const filter = opts.filter ?? {};

  const needsPriceWindow =
    SUPPORTED_SORTS[sort] === "listing" ||
    filter.status != null ||
    filter.minPriceUsd != null ||
    filter.maxPriceUsd != null;

  // Trait filtering also cannot be a WHERE: traits is a JSON blob whose keys
  // are per-collection, so there is no index to match on. Same windowing.
  const needsTraitWindow = (filter.traits?.length ?? 0) > 0 || !!filter.q;

  /** How wide a window to pull when ordering or filtering happens in Node.
   *  2000 covers every collection this product has shipped and keeps one page
   *  render inside a single modest query. */
  const WINDOW = 2000;
  const inNode = needsPriceWindow || needsTraitWindow;

  const orderBy =
    sort === "rank-desc"
      ? ({ rarityRank: "desc" } as const)
      : sort === "recent-created"
        ? ({ createdAt: "desc" } as const)
        : ({ rarityRank: "asc" } as const);

  const rows = await prisma.generatedItem
    .findMany({
      where: { collectionId: col.id },
      orderBy,
      skip: inNode ? 0 : skip,
      take: inNode ? WINDOW : take,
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
    .catch(() => [] as never[]);

  const totalGenerated = await prisma.generatedItem
    .count({ where: { collectionId: col.id } })
    .catch(() => 0);

  // A collection that has not been generated yet is EMPTY, not broken, and
  // not an occasion for fixtures: the page shows its own empty state.
  if (rows.length === 0) {
    return {
      items: [],
      total: 0,
      skip,
      take,
      nextSkip: null,
      source: totalGenerated === 0 ? "empty" : "db",
      gaps: [],
    };
  }

  const indexes = rows.map((r) => r.index);
  const listingsSrc = listingSource(async () => col.supply, opts.demo);
  const [{ counts, total: traitTotal }, listingMap, mints] = await Promise.all([
    traitCounts(col.id),
    listingsSrc.forItems(col.id, indexes),
    mintsByItemIndex(col.id, col.supply),
  ]);

  const identities = await identitiesForWallets(
    indexes.map((i) => mints.get(i)?.ownerWallet).filter(Boolean) as string[]
  );

  const ctx: BuildCtx = {
    collectionId: col.id,
    collectionKey: col.slug,
    collectionName: col.name,
    now: Date.now(),
    counts,
    traitTotal,
    listings: listingMap,
    mints,
    identities,
  };

  let items = rows.map((r) => buildItem(r, ctx));

  // ── Node-side filtering ──
  if (filter.traits?.length) {
    const want = new Set(filter.traits);
    items = items.filter((it) => {
      const have = new Set(it.traits.map((t) => `${t.label}:${t.value}`));
      // ALL, not ANY: picking two traits narrows, it does not widen. The
      // sidebar's checkboxes read as an intersection and must behave as one.
      for (const w of want) if (!have.has(w)) return false;
      return true;
    });
  }
  if (filter.q) {
    const q = filter.q.replace(/^#/, "").trim();
    if (q) items = items.filter((it) => String(it.num).includes(q));
  }
  if (filter.status === "listed") items = items.filter((it) => it.listed);
  if (filter.status === "unlisted") items = items.filter((it) => !it.listed);
  if (filter.minPriceUsd != null) {
    items = items.filter((it) => it.priceUsd != null && it.priceUsd >= filter.minPriceUsd!);
  }
  if (filter.maxPriceUsd != null) {
    items = items.filter((it) => it.priceUsd != null && it.priceUsd <= filter.maxPriceUsd!);
  }

  // ── Node-side ordering, for the keys no column holds ──
  if (SUPPORTED_SORTS[sort] === "listing") {
    const unpriced = (it: MarketItem) => it.priceUsd == null;
    items.sort((a, b) => {
      // Unlisted items sort LAST in both directions. They have no price, so
      // they belong at the end of a price ordering rather than at the cheap
      // end (where null would land) — the grid's first screen must be things
      // a buyer can actually buy.
      if (unpriced(a) !== unpriced(b)) return unpriced(a) ? 1 : -1;
      if (unpriced(a)) return a.index - b.index;
      if (sort === "price-asc") return a.priceUsd! - b.priceUsd!;
      if (sort === "price-desc") return b.priceUsd! - a.priceUsd!;
      // recent-listed
      return (a.listedAgoMin ?? 1e9) - (b.listedAgoMin ?? 1e9);
    });
  }

  const total = inNode ? items.length : totalGenerated;
  const page = inNode ? items.slice(skip, skip + take) : items;

  return {
    items: page,
    total,
    skip,
    take,
    nextSkip: skip + take < total ? skip + take : null,
    source: "derived",
    gaps: mergeGaps(listingsSrc.gaps, [
      GAP_ITEM_MINT_LINK(),
      GAP_LISTINGS(opts.demo),
      GAP_SECONDARY_SALES(),
      GAP_TRANSFERS(),
      GAP_OFFERS(),
    ]),
  };
}

/** A single item, for the NFT modal and the detail page. `demo` is the
 *  caller's per-request getDemoMode() (REQUIRED): whether the item carries the
 *  synthesized listing. */
export async function getMarketItem(
  collectionKey: string,
  index: number,
  demo: boolean
): Promise<MarketItem | null> {
  const page = await getMarketItems(collectionKey, {
    skip: 0,
    take: 1,
    filter: { q: String(index + 1) },
    demo,
  });
  // The q filter matches on substring, so confirm the exact index rather than
  // trusting the first row — "#1" also matches "#11".
  const hit = page?.items.find((i) => i.index === index);
  if (hit) return hit;

  // Fall back to a direct lookup: the windowed path above can miss an item
  // outside its window on a large collection.
  const col = await prisma.collection
    .findFirst({
      where: { OR: [{ id: collectionKey }, { slug: collectionKey.toLowerCase() }] },
      select: { id: true, slug: true, name: true, supply: true },
    })
    .catch(() => null);
  if (!col) return null;

  const row = await prisma.generatedItem
    .findUnique({
      where: { collectionId_index: { collectionId: col.id, index } },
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
    .catch(() => null);
  if (!row) return null;

  const listingsSrc = listingSource(async () => col.supply, demo);
  const [{ counts, total: traitTotal }, listingMap, mints] = await Promise.all([
    traitCounts(col.id),
    listingsSrc.forItems(col.id, [index]),
    mintsByItemIndex(col.id, col.supply),
  ]);
  const owner = mints.get(index)?.ownerWallet;
  const identities = await identitiesForWallets(owner ? [owner] : []);

  return buildItem(row, {
    collectionId: col.id,
    collectionKey: col.slug,
    collectionName: col.name,
    now: Date.now(),
    counts,
    traitTotal,
    listings: listingMap,
    mints,
    identities,
  });
}
