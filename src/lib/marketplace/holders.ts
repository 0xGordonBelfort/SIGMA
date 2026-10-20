// HOLDERS — the collection page's cap table.
//
// ─────────────────────────────────────────────────────────────────────────────
// ⚠️ THIS IS A CAP TABLE OF ORIGINAL MINTERS, NOT OF CURRENT OWNERS.
// ─────────────────────────────────────────────────────────────────────────────
// Every figure on this tab is counted over `Mint.ownerWallet`, and that column
// is "the wallet that received the item" at mint time. Nothing indexes NFT
// transfers on either chain, and `ownerWallet` is overwritten in place with no
// history (see GAP_TRANSFERS), so the moment a piece changes hands this table
// is stale in a direction nobody here can measure.
//
// It is served anyway, because "who minted this drop, and how concentrated was
// it" is a true and genuinely useful fact — it is the figure that tells you a
// single wallet took 40% of the supply. It is served WITH GAP_TRANSFERS
// attached so no caller can present it as live ownership, and the tab's copy
// has to say "minters" rather than "holders" until a transfer indexer exists.
//
// WHAT IS REAL HERE, and what is not:
//   REAL   the wallet set, the per-wallet counts, ownedPct, top10Pct, total,
//          the identities (handle / avatar / badges / gold check / href), and
//          — where the EVM join is available — the thumbnail strip's items,
//          their mint price, mint time, chain and asset id.
//   NARROW portfolioPct. Counted over SIGMA-MINTED collections only. It is a
//          FLOOR on how diversified a wallet is, never a total (see
//          GAP_PORTFOLIO_BREADTH) — a wallet with 10,000 NFTs bought
//          elsewhere reads as 100% concentrated here.
//   NOT    any money figure beyond the primary mint price. There is no
//          listing, no floor and no secondary sale in this schema, so a
//          holder's position cannot be VALUED at all — and this module never
//          invents a number to fill that column.
//
// ─────────────────────────────────────────────────────────────────────────────
// THE THUMBNAIL STRIP IS THE ONE PLACE THIS TAB CAN LIE, SO IT DOESN'T
// ─────────────────────────────────────────────────────────────────────────────
// The aggregate above needs no per-item attribution: grouping over Mint alone
// answers "how many did this wallet take". The strip does — it names FOUR
// SPECIFIC PIECES as this wallet's — and per-item attribution is exactly what
// the schema lacks (GAP_ITEM_MINT_LINK: Mint has no generatedItemId and no
// itemIndex). The only bridge is the EVM convention that `Mint.tokenId` IS the
// ERC-721 token id and conventionally equals the item index; on Solana,
// `mintAddress` has no derivable relation to an index at all.
//
// So the strip is populated where that join exists and is an EMPTY ARRAY where
// it does not. It is never topped up with items drawn from the collection to
// make the row look finished: putting a piece under a named wallet's avatar,
// with that wallet's profile link beside it, is an ownership claim, and a
// wrong one is worse than a blank strip.

import "server-only";

import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { resolveCollectionKey, ownerCounts, chainToDisplay } from "./collection";
import { identitiesForWallets, anonymousIdentity } from "./identity";
import { traitCounts } from "./items";
import { listingSource, type Listing } from "./listings";
import { deriveItemArt } from "./art";
import {
  GAP_TRANSFERS,
  GAP_ITEM_MINT_LINK,
  GAP_PORTFOLIO_BREADTH,
  GAP_LISTINGS,
  GAP_SECONDARY_SALES,
  GAP_OFFERS,
  mergeGaps,
} from "./gaps";
import type {
  MarketGap,
  MarketHolder,
  MarketHolders,
  MarketIdentity,
  MarketItem,
  MarketTrait,
} from "./types";

/** Rows per request. The table is a leaderboard, not a ledger — the design
 *  shows a ranked list with a "view all" and nobody scrolls 10,000 minters. */
export const HOLDERS_PAGE_SIZE = 50;
/** Hard ceiling on one request, because `take` is client-supplied and every
 *  row costs an identity resolution and a slot in the strip query's partition
 *  budget. */
export const HOLDERS_MAX_TAKE = 200;

/** Thumbnails per holder row. Four, matching the design's strip. */
const STRIP_ITEMS = 4;
/** How many mints per wallet the strip query pulls before validation.
 *
 *  Oversampled because a `tokenId` is only USABLE as an item index when it
 *  passes the convention check below — a uint256 token id of 10^30 is valid on
 *  chain and is not an index. Pulling exactly four per wallet would leave a
 *  short strip wherever one of them is unusable, so pull three times that and
 *  keep the first four that survive. Bounded: 200 wallets × 12 = 2,400 rows,
 *  one indexed query. */
const STRIP_OVERSAMPLE = STRIP_ITEMS * 3;

/* ════════════════════════════════════════════════════════════════════
   THE EVM ITEM↔MINT JOIN, SCOPED TO THE WALLETS ON SCREEN
   ════════════════════════════════════════════════════════════════════ */

/** One mint, attributed to an item index by the EVM token-id convention. */
interface StripMint {
  index: number;
  ownerWallet: string;
  mintedAt: Date;
  priceMicroUsdAtMint: bigint;
  chain: string;
  mintAddress: string | null;
  tokenId: string;
}

interface StripRow {
  ownerWallet: string;
  tokenId: string | null;
  mintedAt: Date;
  priceMicroUsdAtMint: bigint;
  chain: string;
  mintAddress: string | null;
}

/** 1-based on chain → 0-based item index.
 *
 *  ⚠️ VERIFIED AGAINST THE CONTRACT, NOT ASSUMED, and copied verbatim from
 *  items.ts's `EVM_TOKEN_ID_BASE` because that constant is module-private.
 *  SigmaNFTCollection.sol:156 mints with `uint256 tokenId = ++totalMinted;` —
 *  a PRE-increment, so the first token ever minted is id 1, not 0, while
 *  GeneratedItem.index is 0-based. Off by one here puts a wallet's avatar and
 *  profile link under the WRONG FOUR PIECES, silently, because every number
 *  involved stays plausible. THE TWO MUST MOVE TOGETHER. */
const EVM_TOKEN_ID_BASE = 1;

/** Is this `tokenId` usable as an item index?
 *
 *  ⚠️ The same predicate items.ts applies in `mintsByItemIndex`. It is spelled
 *  again here rather than imported because that function is module-private and
 *  shaped for a different question: it reads up to 5,000 mints of the WHOLE
 *  collection to decorate 48 grid tiles, where this needs at most twelve rows
 *  per wallet for the fifty wallets on screen. Running the grid's unbounded
 *  scan to fill a thumbnail strip is the wrong trade on a 100k-supply drop.
 *
 *  Keep the two in step: when items.ts exports a batched, wallet-scoped
 *  builder, this whole section and `stripItem()` below should be deleted in
 *  favour of it. */
function indexFromTokenId(tokenId: string | null, supply: number): number | null {
  if (!tokenId) return null;
  // Decimal string by contract (a uint256 does not fit int8). Reject anything
  // that is not a plain integer inside the collection's supply: a tokenId of
  // 10^30 is valid on chain and is not an item index.
  if (!/^\d{1,9}$/.test(tokenId)) return null;
  const idx = Number(tokenId) - EVM_TOKEN_ID_BASE;
  if (!Number.isInteger(idx) || idx < 0 || idx >= supply) return null;
  return idx;
}

/**
 * Up to STRIP_ITEMS attributable mints per wallet, in ONE query.
 *
 * A window function rather than a groupBy because "the newest four rows per
 * group" is not something groupBy expresses, and the house rule's escape hatch
 * for exactly that case is $queryRaw. The alternative — a bounded findMany
 * folded in Node — is not equivalent: one whale with 5,000 mints eats the
 * whole `take` and every wallet after it gets an empty strip, which would read
 * as "this holder's items are unknown" when the truth is "we stopped reading".
 *
 * `status = 'CONFIRMED'` and the chain list are inline literals, not bound
 * parameters: both columns are Postgres enums (MintStatus / MintChain) and an
 * unknown literal coerces to the enum, where a bound parameter would arrive as
 * text and fail the comparison outright.
 *
 * The chain filter is EVM-only and stated rather than implied. The token-id
 * convention is an ERC-721 fact; a Solana mint carries `mintAddress` and no
 * derivable index, so those rows can only add weight to a query whose every
 * row would then be discarded — same reasoning as items.ts's join.
 */
async function stripMintsFor(
  collectionId: string,
  wallets: string[],
  supply: number
): Promise<Map<string, StripMint[]>> {
  const out = new Map<string, StripMint[]>();
  if (wallets.length === 0) return out;

  let rows: StripRow[] = [];
  try {
    rows = await prisma.$queryRaw<StripRow[]>`
      SELECT q."ownerWallet",
             q."tokenId",
             q."mintedAt",
             q."priceMicroUsdAtMint",
             q."chain",
             q."mintAddress"
      FROM (
        SELECT m."ownerWallet",
               m."tokenId",
               m."mintedAt",
               m."priceMicroUsdAtMint",
               m."chain"::text AS "chain",
               m."mintAddress",
               ROW_NUMBER() OVER (
                 PARTITION BY m."ownerWallet"
                 ORDER BY m."mintedAt" DESC, m."id" DESC
               ) AS rn
        FROM "Mint" m
        WHERE m."collectionId" = ${collectionId}
          AND m."status" = 'CONFIRMED'
          AND m."tokenId" IS NOT NULL
          AND m."chain" IN ('ETHEREUM', 'ROBINHOOD')
          AND m."ownerWallet" IN (${Prisma.join(wallets)})
      ) q
      WHERE q.rn <= ${STRIP_OVERSAMPLE}
    `;
  } catch {
    // Degrade to empty strips rather than failing the cap table. The
    // aggregate above this is the valuable half and it does not depend on
    // the join; an empty strip is already the honest Solana answer, so the
    // UI has a correct rendering for it.
    return out;
  }

  for (const r of rows) {
    const index = indexFromTokenId(r.tokenId, supply);
    if (index == null) continue;
    const bucket = out.get(r.ownerWallet) ?? [];
    if (bucket.length >= STRIP_ITEMS) continue;
    bucket.push({
      index,
      ownerWallet: r.ownerWallet,
      mintedAt: r.mintedAt,
      priceMicroUsdAtMint: r.priceMicroUsdAtMint,
      chain: r.chain,
      mintAddress: r.mintAddress,
      tokenId: r.tokenId as string,
    });
    out.set(r.ownerWallet, bucket);
  }
  return out;
}

/* ════════════════════════════════════════════════════════════════════
   PORTFOLIO BREADTH
   ════════════════════════════════════════════════════════════════════ */

/**
 * Each wallet's TOTAL Sigma-minted holdings, in ONE groupBy over all
 * collections — the denominator of portfolioPct.
 *
 * No `collectionId` filter is the point: this counts the wallet's whole book
 * as Sigma can see it, and `@@index([ownerWallet, mintedAt])` makes the IN
 * list an index scan rather than a table walk.
 *
 * Returns NULL on failure, never an empty map. The distinction is load-bearing:
 * an empty map would make every holder look 100% concentrated in this
 * collection (owned / owned), which is a fabricated claim about a real wallet.
 * Null means "we could not compute it" and every portfolioPct comes back null,
 * which the UI prints as an em dash.
 */
async function portfolioTotalsFor(
  wallets: string[]
): Promise<Map<string, number> | null> {
  if (wallets.length === 0) return new Map();
  try {
    const rows = await prisma.mint.groupBy({
      by: ["ownerWallet"],
      where: { ownerWallet: { in: wallets }, status: "CONFIRMED" },
      _count: { _all: true },
    });
    return new Map(rows.map((r) => [r.ownerWallet, r._count._all]));
  } catch {
    return null;
  }
}

/* ════════════════════════════════════════════════════════════════════
   THE STRIP'S ITEMS
   ════════════════════════════════════════════════════════════════════ */

/** GeneratedItem.traits is `{ layerName: valueName }` JSON. Narrowed without
 *  trusting it — a row written by an older generator can hold anything, and a
 *  throw here would take out the whole cap table over one malformed trait. */
function parseTraitJson(raw: unknown): { label: string; value: string }[] {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return [];
  return Object.entries(raw as Record<string, unknown>)
    .filter(([k, v]) => typeof k === "string" && typeof v === "string" && v !== "")
    .map(([label, value]) => ({ label, value: value as string }));
}

interface GenRow {
  id: string;
  index: number;
  traits: unknown;
  rarityScore: number;
  rarityRank: number;
  imageUrl: string | null;
  createdAt: Date;
}

interface StripCtx {
  collectionKey: string;
  collectionName: string;
  now: number;
  counts: Map<string, number>;
  traitTotal: number;
  listings: Map<number, Listing>;
}

/** Minutes between then and now, floored at 0. */
function agoMin(d: Date | null | undefined, now: number): number | null {
  if (!d) return null;
  return Math.max(0, Math.round((now - d.getTime()) / 60_000));
}

/**
 * One strip thumbnail as a MarketItem.
 *
 * ⚠️ THIS IS THE ONE DUPLICATION OF items.ts/buildItem IN THE MARKETPLACE,
 * and it exists for a measured reason rather than by accident. `buildItem` is
 * module-private, and the two public doors into it do not fit this shape:
 * `getMarketItems` cannot be asked for a SET of indexes (its only free-text
 * filter matches on the item NUMBER as a substring), and `getMarketItem` runs
 * `traitCounts` over the entire collection once PER CALL — two hundred
 * thumbnails would mean two hundred full scans of GeneratedItem.
 *
 * So the expensive inputs are loaded ONCE for the whole table (trait counts,
 * listings, identities) and the mapping below is the only thing restated. The
 * field semantics are deliberately identical to items.ts, including the nulls:
 * `lastSaleUsd` is null because the mint price is a PRIMARY sale and printing
 * it as a last sale would pass a drop's sticker price off as market activity,
 * and `transferredAgoMin` is null because no transfer index exists. When
 * items.ts grows a batched, index-addressed builder, delete this.
 */
function stripItem(row: GenRow, mint: StripMint, owner: MarketIdentity, ctx: StripCtx): MarketItem {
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

  return {
    id: row.id,
    index: row.index,
    // Display is 1-based: an item labelled #0 reads as a bug.
    num: row.index + 1,
    name: `${ctx.collectionName} #${row.index + 1}`,
    imageUrl: row.imageUrl,
    art: deriveItemArt(ctx.collectionKey, row.index, parsed),
    rank: row.rarityRank,
    rarityScore: row.rarityScore,
    traits,

    // The owner is not inferred here — this row exists BECAUSE the mint was
    // attributed to this wallet, so the identity is the holder's own.
    owner,
    minted: true,
    mintedIso: mint.mintedAt.toISOString(),
    // Micro-USD BigInt → whole USD at the serializer edge. Named for its unit
    // in the column precisely so this division cannot be off by a thousand.
    mintPriceUsd: Number(mint.priceMicroUsdAtMint) / 1_000_000,
    chain: chainToDisplay(mint.chain),
    assetId: mint.mintAddress ?? mint.tokenId,

    listed: !!listing,
    priceUsd: listing?.priceUsd ?? null,
    lastSaleUsd: null,
    topOfferUsd: null,
    listedAgoMin: listing ? agoMin(listing.listedAt, ctx.now) : null,
    lastSaleAgoMin: null,
    transferredAgoMin: null,
    createdAgoMin: agoMin(row.createdAt, ctx.now),
  };
}

/* ════════════════════════════════════════════════════════════════════
   FAILURE SIGNALLING
   ════════════════════════════════════════════════════════════════════ */

/** A read failure, carried in `gaps` because `Provenanced` has no error channel.
 *
 *  NOT a capability gap, which is why it is inline rather than in gaps.ts (the
 *  registry is for things the data model cannot express; a dropped connection
 *  is not one). It exists so the route can tell "this collection has no
 *  minters" apart from "we failed to count them" and emit the `error` string
 *  the degrade rule requires — an empty table rendered as a confident zero is
 *  the failure mode this guards. */
function readFailureGap(): MarketGap {
  return {
    field: "holdersRead",
    reason:
      "The cap-table aggregate (groupBy over Mint.ownerWallet) failed, and the " +
      "collection has CONFIRMED mints — so this empty table is a READ FAILURE, " +
      "not a collection with no minters. The route must surface it as an error " +
      "rather than render zero holders.",
    needs:
      "Nothing in the data model. Retry the read; if it persists, the Mint index " +
      "(collectionId, status) or the connection pool is the place to look.",
    mocked: false,
  };
}

/** The gaps every holders payload carries. See the header for why each bites.
 *
 *  GAP_LISTINGS is stamped mocked for a viewer with the demo switch on,
 *  because the strip's items then carry a SYNTHESIZED price, exactly as the
 *  grid's do; switched off, nothing is listed and it is not mocked.
 *  GAP_ITEM_MINT_LINK is NOT mocked: where the join is missing the strip is
 *  empty, never filled in. */
function holdersGaps(listingGaps: MarketGap[], demo: boolean): MarketGap[] {
  return mergeGaps(listingGaps, [
    GAP_TRANSFERS(),
    GAP_ITEM_MINT_LINK(),
    GAP_PORTFOLIO_BREADTH(),
    GAP_LISTINGS(demo),
    GAP_SECONDARY_SALES(),
    GAP_OFFERS(),
  ]);
}

/* ════════════════════════════════════════════════════════════════════
   THE LOADER
   ════════════════════════════════════════════════════════════════════ */

/**
 * The Holders tab's cap table.
 *
 * @param collectionKey collection id OR slug — resolved through
 *                      resolveCollectionKey so the two spellings cannot drift
 *                      apart again.
 * @param opts.take     rows to return, clamped to HOLDERS_MAX_TAKE.
 * @param opts.demo     the viewer's demo switch (the route's getDemoMode(),
 *                      REQUIRED): whether the strip's items carry the
 *                      synthesized listing.
 *
 * Returns null ONLY when no such collection exists. A collection that exists
 * and has no minters returns a payload with `source: "empty"` — an empty cap
 * table is a true answer about an unminted drop, and the tab shows its own
 * empty state rather than fixtures.
 *
 * Query budget — bounded, batched, and none of it N+1 in the number of
 * holders, items or wallets:
 *   2  resolve      key → collection row
 *   1  groupBy      per-wallet counts            (ownerCounts, index-only)
 *   2  identities   wallet → handle/badges/href  (identitiesForWallets, batched)
 *   1  groupBy      portfolio denominators       (all collections, one call)
 *   1  $queryRaw    ≤4 attributable mints/wallet (window function)
 * and only when a thumbnail strip exists at all:
 *   1  findMany     the strip's GeneratedItems
 *   2  traitCounts  the collection's trait distribution
 */
export async function getMarketHolders(
  collectionKey: string,
  opts: { take?: number; demo: boolean }
): Promise<MarketHolders | null> {
  const resolved = await resolveCollectionKey(collectionKey);
  if (!resolved) return null;

  const col = await prisma.collection
    .findUnique({
      where: { id: resolved.id },
      // `minted` is deliberately NOT selected — see the mintedTotal comment
      // below for why this module counts its own denominator.
      select: { id: true, slug: true, name: true, supply: true },
    })
    .catch(() => null);
  if (!col) return null;

  const take = Math.min(
    HOLDERS_MAX_TAKE,
    Math.max(1, Math.floor(opts.take ?? HOLDERS_PAGE_SIZE))
  );

  const listings = listingSource(async () => col.supply, opts.demo);

  // ── The cap table itself. ownerCounts() is the collection loader's own
  // aggregate, reused rather than re-written, so the header's `owners` count
  // and this table's `total` are the same number by construction. ──
  const counts = await ownerCounts(col.id);

  if (counts.size === 0) {
    // ownerCounts swallows its own error and returns an empty map, so an
    // empty result is ambiguous. One index-only count disambiguates it, and
    // it runs ONLY on this degenerate path.
    const confirmed = await prisma.mint
      .count({ where: { collectionId: col.id, status: "CONFIRMED" } })
      .catch(() => -1);
    const failed = confirmed !== 0;
    return {
      holders: [],
      total: 0,
      // Null, not 0: "0% concentration" is a claim about a drop that has no
      // minters to concentrate.
      top10Pct: null,
      // "empty" is a real, true answer; anything else here means the read
      // broke and the client must not print a confident zero.
      source: failed ? "derived" : "empty",
      gaps: failed
        ? mergeGaps(holdersGaps(listings.gaps, opts.demo), [readFailureGap()])
        : holdersGaps(listings.gaps, opts.demo),
    };
  }

  // Σ of the CONFIRMED per-wallet counts, NOT Collection.minted.
  //
  // ⚠️ Collection.minted is a denormalized counter maintained by the mint
  // path. Dividing a CONFIRMED-only numerator by a counter that can include
  // PENDING rows (or that lagged behind a retry) prints a sole holder at 94%,
  // or at 103% — both of which read as a bug in the table rather than as drift
  // in a counter. The denominator is counted from the same population as the
  // numerator, which is what makes every row sum to 100%.
  const mintedTotal = [...counts.values()].reduce((a, b) => a + b, 0);

  // Descending by owned, then by wallet. The second key is not cosmetic: the
  // tie-break has to be deterministic or two renders of a drop where everyone
  // minted one item would shuffle the table.
  const ranked = [...counts.entries()].sort(
    (a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0)
  );

  const total = ranked.length;
  const top10Owned = ranked.slice(0, 10).reduce((n, [, c]) => n + c, 0);
  const top10Pct = mintedTotal > 0 ? (top10Owned / mintedTotal) * 100 : null;

  const page = ranked.slice(0, take);
  const wallets = page.map(([w]) => w);

  const [identities, portfolioTotals, stripMints] = await Promise.all([
    identitiesForWallets(wallets),
    portfolioTotalsFor(wallets),
    stripMintsFor(col.id, wallets, col.supply),
  ]);

  // Everything below decorates the thumbnail strip, so NONE of it runs when
  // there is no strip to decorate — which is the whole Solana case and every
  // ungenerated drop. Skipping it there is not a micro-optimisation: the trait
  // aggregate scans the collection's entire trait set, and paying for that to
  // render zero thumbnails would make the Solana cap table the slowest version
  // of the page while showing the least.
  const stripIndexes = [
    ...new Set([...stripMints.values()].flat().map((m) => m.index)),
  ];
  const hasStrip = stripIndexes.length > 0;

  const [genRows, listingMap, traitAgg] = await Promise.all([
    hasStrip
      ? prisma.generatedItem
          .findMany({
            where: { collectionId: col.id, index: { in: stripIndexes } },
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
          .catch(() => [] as GenRow[])
      : Promise.resolve([] as GenRow[]),
    hasStrip
      ? listings.forItems(col.id, stripIndexes)
      : Promise.resolve(new Map<number, Listing>()),
    hasStrip
      ? traitCounts(col.id)
      : Promise.resolve({ counts: new Map<string, number>(), total: 0 }),
  ]);
  const genByIndex = new Map(genRows.map((r) => [r.index, r as GenRow]));

  const ctx: StripCtx = {
    collectionKey: col.slug,
    collectionName: col.name,
    now: Date.now(),
    counts: traitAgg.counts,
    traitTotal: traitAgg.total,
    listings: listingMap,
  };

  // ── Rows, assembled through a Map keyed by wallet. ──
  //
  // ⚠️ THE ROW KEY IS THE WALLET. ownerCounts already returns a Map, so a
  // duplicate wallet is impossible by construction — the Map here is the
  // guarantee a renderer can rely on, because a React key collision in this
  // exact table has already cost the page a review pass. `identity.wallet` is
  // always populated (identitiesForWallets sets it on the anonymous case too,
  // and anonymousIdentity is the fallback if the map ever misses), so the
  // renderer's key is `holder.identity.wallet` and never an array index.
  const rows = new Map<string, MarketHolder>();

  for (let i = 0; i < page.length; i++) {
    const [wallet, owned] = page[i];
    if (rows.has(wallet)) continue;

    const identity = identities.get(wallet) ?? anonymousIdentity(wallet);

    const mints = stripMints.get(wallet) ?? [];
    const items: MarketItem[] = [];
    for (const m of mints) {
      const row = genByIndex.get(m.index);
      // No GeneratedItem at that index means the collection was not generated
      // that far — the mint is real, the piece is not describable, so it is
      // left out rather than rendered as a blank tile with a number.
      if (!row) continue;
      items.push(stripItem(row, m, identity, ctx));
    }
    items.sort((a, b) => a.index - b.index);

    const bookTotal = portfolioTotals?.get(wallet) ?? null;
    const portfolioPct =
      // Null when the breadth query failed (portfolioTotals === null) or when
      // the wallet somehow has no counted book — never a filled-in 100%.
      bookTotal != null && bookTotal > 0
        ? // Clamped: `owned` and `bookTotal` come from two statements, so a
          // mint landing between them can put the numerator one ahead. 100.4%
          // reads as a bug; 100% is the truth being approached.
          Math.min(100, (owned / bookTotal) * 100)
        : null;

    rows.set(wallet, {
      // Rank is the position in the FULL ranked list, not in the rendered
      // array: `ranked` is ordered before `take` slices it, so a holder's
      // rank does not change when the caller asks for fewer rows. (If this
      // ever grows a `skip`, rank must become `skip + i + 1` — the rank
      // column is a fact about the cap table, not about the page.)
      rank: i + 1,
      identity,
      owned,
      // Against MINTED, not supply. A wallet holding all 40 pieces of a
      // 10,000-supply drop that is 0.4% minted holds 100% of what exists;
      // dividing by supply would print 0.4% and hide the fact that one wallet
      // owns the entire float. Same reasoning as the header's ownersPct.
      ownedPct: mintedTotal > 0 ? (owned / mintedTotal) * 100 : 0,
      items,
      portfolioPct,
    });
  }

  return {
    holders: [...rows.values()],
    total,
    top10Pct,
    // "derived" rather than "db": the counts are real rows, but every
    // percentage on this tab is computed per-read and the strip's attribution
    // rests on a chain convention rather than on a foreign key.
    source: "derived",
    gaps: holdersGaps(listings.gaps, opts.demo),
  };
}
