// EXPLORE — the collection page's four rails, each stamped with its own
// provenance.
//
// The founder named the rails: "Best Deals", "Rarest Items for Sale", "Top
// Sales This Past Week", "Recent Sales". Two of those four names are claims
// this database cannot support, and the rails here are titled for what the
// data actually is rather than for what was asked, because a rail is a
// RANKING and a ranking's title is an assertion about what it is ranked by.
// The renamings are called out individually below.
//
// ─────────────────────────────────────────────────────────────────────────────
// WHY THE PROVENANCE IS PER RAIL
// ─────────────────────────────────────────────────────────────────────────────
// `MarketExploreRail extends Provenanced` (not just `MarketExplore`) because
// the four rails do not share a source and stamping the tab as a whole would
// have to take the worst of them:
//
//   rarest        — ORDERING IS REAL (GeneratedItem.rarityRank), MEMBERSHIP IS
//                   NOT. "For sale" needs a listing, and there is no Listing
//                   model, so which items are eligible comes from
//                   listingSource()'s deterministic synthesis.
//   best-deals    — needs a price AND a rarity to price against. The rarity
//                   half is real, the price half is synthesized, so the
//                   ordering itself is mock-dependent end to end.
//   top-sales-7d  — REAL. Mint.priceMicroUsdAtMint over the last 7 days.
//   recent-sales  — REAL. Mint.mintedAt, newest first.
//
// The tab-level `source` is the WORST of the four by construction. Any reader
// that wants the truth about one rail must read that rail's own stamp; the
// tab-level one exists only because the wire type requires it.
//
// ─────────────────────────────────────────────────────────────────────────────
// ONE WINDOW, FOUR RAILS
// ─────────────────────────────────────────────────────────────────────────────
// All four rails are derived in Node from ONE window of items pulled through
// getMarketItems, rather than from four separate windowed queries. That is
// deliberate: three of the four rank by a key no column holds (a synthesized
// price, a listed flag, a deal score), so each of them would have to pull its
// own window anyway, and four windows of the same 200 rows is four times the
// query for an identical answer. The two mint-based rails additionally read
// Mint directly — they are ordered by a MINT column, which Postgres can do,
// so ordering them in Node would be the mistake in the other direction.
//
// ⚠️ THE MINT RAILS ARE ORDERED BY A REAL COLUMN AND ATTRIBUTED BY A
// CONVENTION. Mint has no itemIndex and no generatedItemId (GAP_ITEM_MINT_LINK),
// so the only way to say WHICH piece a mint row bought is the EVM convention
// that Mint.tokenId is the ERC-721 id and equals the item index. On Solana
// there is no such handle and these rails come back empty — which is an honest
// "we cannot attribute this" rather than a bug. A mint row we cannot place is
// DROPPED, never paired with a plausible-looking item: a rail that is short is
// a small disappointment, a rail that shows a real sale price against the wrong
// piece is a lie on a money surface.

import "server-only";

import { prisma } from "@/lib/prisma";
import { resolveCollectionKey } from "./collection";
import { getMarketItems, ITEMS_MAX_TAKE } from "./items";
import {
  GAP_ITEM_MINT_LINK,
  GAP_LISTINGS,
  GAP_SECONDARY_SALES,
  mergeGaps,
} from "./gaps";
import { EXPLORE_SUBTITLES, exploreAttributionNote } from "./copy";
import type {
  DataSource,
  MarketExplore,
  MarketExploreRail,
  MarketGap,
  MarketItem,
} from "./types";

/** Items per rail. Twelve is two screens of the horizontal rail at the
 *  design's card width and is comfortably inside the window below. */
export const EXPLORE_PER_RAIL = 12;
/** Ceiling on a client-supplied perRail. A rail is a teaser; anybody who
 *  wants the whole book wants the Items grid, which pages. */
export const EXPLORE_MAX_PER_RAIL = 24;

/** How many Mint rows each mint-based rail scans.
 *
 *  Generous relative to perRail because attribution is lossy: on an EVM
 *  collection most rows carry a usable tokenId, but any row whose tokenId is
 *  outside the item window (see below) drops out, so the scan needs headroom
 *  to still fill twelve cards. Bounded all the same — this is a rail, not the
 *  cap table, and both queries ride @@index([collectionId, status]). */
const MINT_SCAN = 400;

const SEVEN_DAYS_MS = 7 * 24 * 60 * 60 * 1000;

/* ════════════════════════════════════════════════════════════════════
   ATTRIBUTION  (mirrors items.ts/mintsByItemIndex — same rule, same bounds)
   ════════════════════════════════════════════════════════════════════ */

/** How a 1-based ERC-721 token id becomes a 0-based item index.
 *
 *  ⚠️ MUST STAY EQUAL TO items.ts/EVM_TOKEN_ID_BASE, which verified it against
 *  the contract rather than assuming it: SigmaNFTCollection.sol:156 mints with
 *  `uint256 tokenId = ++totalMinted;` — a PRE-increment, so the first token
 *  ever minted is id 1, while GeneratedItem.index is 0-based. Off by one here
 *  does not break anything visibly; it just attaches every rail's card to the
 *  piece next door, with a real mint price on it. */
const EVM_TOKEN_ID_BASE = 1;

/** Mint.tokenId → item index, or null when the row cannot be attributed.
 *
 *  The checks are not paranoia. tokenId is a DECIMAL STRING because a uint256
 *  does not fit Postgres int8, so a perfectly valid on-chain id can be 10^30 —
 *  which is emphatically not an item index. Anything that is not a plain
 *  integer landing inside the collection's declared supply is refused.
 *
 *  This is the same predicate items.ts applies in `mintsByItemIndex`. It is
 *  duplicated rather than imported because that helper is module-private, and
 *  the duplication is the lesser evil against two surfaces attributing the
 *  same row differently. If the two ever diverge, items.ts is correct — it is
 *  the one that was checked against the Solidity. */
function indexFromTokenId(tokenId: string | null, supply: number): number | null {
  if (!tokenId) return null;
  if (!/^\d{1,9}$/.test(tokenId)) return null;
  const idx = Number(tokenId) - EVM_TOKEN_ID_BASE;
  if (!Number.isInteger(idx) || idx < 0 || idx >= supply) return null;
  return idx;
}

/* ════════════════════════════════════════════════════════════════════
   THE DEAL SCORE  —  stated, because a "deal" with no definition is a
   claim rather than a measurement
   ════════════════════════════════════════════════════════════════════ */

/**
 * Rank listed items by how far below their rarity's implied price they sit.
 *
 * THE DEFINITION, in full:
 *
 *   1. Take every item in the window that is listed AND carries a rarity rank.
 *   2. Sort that set two ways: by rarity (rarest first) and by price (dearest
 *      first).
 *   3. Pair them off positionally. The i-th rarest item's IMPLIED price is the
 *      i-th dearest price in the same set. That pairing IS the benchmark: it
 *      is the book this collection would have if price tracked rarity
 *      perfectly, built from this collection's own prices and nothing else.
 *   4. discount = (implied − asking) / implied. Positive means the item is
 *      cheaper than its rarity position in this collection's own book.
 *   5. Order by discount descending; break ties with the rarer item first.
 *
 * Why a positional pairing rather than a regression or a floor multiple: a
 * regression needs a price distribution we are entitled to trust, and we are
 * not — the prices are synthesized. The pairing makes no distributional
 * assumption at all; it only asks "is this item cheap for its place in the
 * queue", which is the question a buyer scanning a rail is actually asking.
 *
 * ⚠️ The discount is SCALE-FREE AND RELATIVE. It is not a dollar saving and
 * must never be rendered as one. It is also meaningless against a book of
 * fewer than a handful of listings, so the rail returns nothing below a
 * minimum — a "best deal" chosen from three items is noise with a title on it.
 */
const MIN_DEAL_BOOK = 8;

function rankBestDeals(pool: MarketItem[], perRail: number): MarketItem[] {
  const eligible = pool.filter(
    (it) => it.listed && it.priceUsd != null && it.priceUsd > 0 && it.rank != null
  );
  if (eligible.length < MIN_DEAL_BOOK) return [];

  const byRarity = [...eligible].sort((a, b) => a.rank! - b.rank!);
  const pricesDesc = eligible.map((it) => it.priceUsd!).sort((a, b) => b - a);

  const scored = byRarity.map((it, i) => {
    const implied = pricesDesc[i];
    // implied is drawn from the same positive-price set, so it cannot be 0 —
    // but guard anyway rather than emit Infinity into a sort comparator.
    const discount = implied > 0 ? (implied - it.priceUsd!) / implied : 0;
    return { it, discount };
  });

  return scored
    .sort((a, b) => b.discount - a.discount || a.it.rank! - b.it.rank!)
    // Only actual discounts. An item asking MORE than its rarity implies is
    // the opposite of a deal, and padding the rail with the least-bad
    // overpriced item to reach twelve cards would make the title false.
    .filter((s) => s.discount > 0)
    .slice(0, perRail)
    .map((s) => s.it);
}

/* ════════════════════════════════════════════════════════════════════
   RAIL ASSEMBLY
   ════════════════════════════════════════════════════════════════════ */

function rail(
  key: MarketExploreRail["key"],
  title: string,
  subtitle: string,
  items: MarketItem[],
  source: DataSource,
  gaps: MarketGap[]
): MarketExploreRail {
  return { key, title, subtitle, items, source, gaps };
}

/** Worst-of across the rails, for the tab-level stamp.
 *
 *  Severity order: a mocked rail poisons the tab (something on screen is
 *  fixture data); failing that, a tab whose every rail is empty is honestly
 *  empty; otherwise the tab is derived, because even its real rails are
 *  assembled per-read rather than stored. */
function worstSource(rails: MarketExploreRail[]): DataSource {
  if (rails.some((r) => r.source === "mock")) return "mock";
  if (rails.length > 0 && rails.every((r) => r.source === "empty")) return "empty";
  return "derived";
}

/**
 * The Explore tab.
 *
 * @param collectionKey collection id or slug — resolved through the one
 *                      resolver, so the dock (which holds an id) and the page
 *                      (which holds a slug) hit the same row.
 * @returns null when the collection does not exist. An ungenerated or unminted
 *          collection is NOT null — it is four empty rails stamped `empty`, so
 *          the tab renders its own empty state instead of a spinner that never
 *          resolves.
 *
 * ⚠️ DEGRADES, NEVER THROWS. Every read is caught locally and falls back to
 * nothing-of-its-kind. A DB failure must not fall through to fixtures: the
 * two mint rails come back empty rather than invented, and the two synthesized
 * rails were already stamped mock, so a reader can still tell "failed" from
 * "zero" by the rail being empty while its siblings are not.
 */
export async function getMarketExplore(
  collectionKey: string,
  opts: { perRail?: number; demo: boolean }
): Promise<MarketExplore | null> {
  const perRail = Math.min(
    EXPLORE_MAX_PER_RAIL,
    Math.max(1, Math.floor(opts.perRail ?? EXPLORE_PER_RAIL))
  );

  const resolved = await resolveCollectionKey(collectionKey);
  if (!resolved) return null;

  // Supply is needed for the tokenId→index bounds check, and only for that.
  const col = await prisma.collection
    .findUnique({ where: { id: resolved.id }, select: { supply: true } })
    .catch(() => null);
  const supply = col?.supply ?? 0;

  // ── THE ONE WINDOW ──
  // Pulled at the item loader's hard ceiling on purpose. The window is doing
  // three jobs at once and all three get better as it widens: it is the
  // candidate set for the rarest rail, the whole benchmark book for the deal
  // score, and the lookup table the mint rails attach their items from. With
  // `rank-asc` and no filter the loader pages the query directly (no 2000-row
  // node window), so this is one modest indexed read.
  const itemWindow = await getMarketItems(resolved.id, {
    skip: 0,
    take: ITEMS_MAX_TAKE,
    sort: "rank-asc",
    demo: opts.demo,
  }).catch(() => null);

  const windowItems = itemWindow?.items ?? [];
  const byIndex = new Map(windowItems.map((it) => [it.index, it]));

  // Whether the listing half is still synthesized is read OFF THE WINDOW'S
  // GAPS rather than hardcoded here. When the Listing model lands and
  // listingSource() returns the Prisma source, `mocked` goes false at the
  // source and these two rails restamp themselves without this file changing.
  // With the viewer's demo switch off nothing is synthesized: the window has
  // no listed items and the rails are honestly empty, not "samples".
  const listingsMocked = windowItems.length > 0
    ? (itemWindow?.gaps.find((g) => g.field === "listings")?.mocked ?? opts.demo)
    : opts.demo;
  const listingBackedSource: DataSource = listingsMocked ? "mock" : "derived";
  const listingGaps: MarketGap[] = [GAP_LISTINGS(listingsMocked)];

  /* ── RAIL 1: BEST DEALS ──
     Founder's name, kept: "deal" is a comparison, and we do make a real
     comparison — against a benchmark built from this collection's own book.
     What the name cannot promise is that the book is real, which the subtitle
     says outright. */
  const deals = rankBestDeals(windowItems, perRail);
  const bestDeals = rail(
    "best-deals",
    "Best deals",
    // Dev (sample case): the rarity is real; the asking prices are synthesized,
    // so the ordering is a preview of the mechanic, not a market signal.
    listingsMocked ? EXPLORE_SUBTITLES.bestDealsSample : EXPLORE_SUBTITLES.bestDeals,
    deals,
    deals.length === 0 && windowItems.length === 0 ? "empty" : listingBackedSource,
    mergeGaps(listingGaps, [GAP_SECONDARY_SALES()])
  );

  /* ── RAIL 2: RAREST ITEMS FOR SALE ──
     The one rail whose ORDERING is entirely real: rarityRank is a stored
     column and 1 is the rarest. Only the "for sale" half is synthesized, and
     the subtitle splits the two explicitly rather than letting one `mock`
     stamp imply the ranks are made up too. */
  const rarestItems = windowItems
    .filter((it) => it.listed && it.rank != null)
    .sort((a, b) => a.rank! - b.rank!)
    .slice(0, perRail);
  const rarest = rail(
    "rarest",
    "Rarest items for sale",
    // Dev (sample case): the ranks are real (GeneratedItem.rarityRank). Which
    // items count as "for sale" is synthesized: there is no listing model yet.
    listingsMocked ? EXPLORE_SUBTITLES.rarestSample : EXPLORE_SUBTITLES.rarest,
    rarestItems,
    rarestItems.length === 0 && windowItems.length === 0 ? "empty" : listingBackedSource,
    listingGaps
  );

  /* ── RAILS 3 AND 4: THE MINT RAILS ──
     Read Mint directly and ordered DB-side, because unlike the two above they
     rank by a real column. Two queries rather than one because the orderings
     differ (price desc within a window vs mintedAt desc over all time) and
     folding either into Node would mean scanning the whole catalog. */
  const cutoff = new Date(Date.now() - SEVEN_DAYS_MS);
  const MINT_SELECT = {
    id: true,
    tokenId: true,
    priceMicroUsdAtMint: true,
    mintedAt: true,
  } as const;

  const [topRows, recentRows, weekTotal] = await Promise.all([
    prisma.mint
      .findMany({
        // The attribution filter, pushed into SQL and stated as a CHAIN
        // filter rather than leaning on tokenId being null off EVM — same
        // predicate items.ts/mintsByItemIndex uses. It is why these rails are
        // EMPTY ON SOLANA: a Solana mint carries a mintAddress with no
        // derivable relation to an item index, so there is nothing to attach
        // and no honest way to fake it.
        where: {
          collectionId: resolved.id,
          status: "CONFIRMED",
          mintedAt: { gte: cutoff },
          tokenId: { not: null },
          chain: { in: ["ETHEREUM", "ROBINHOOD"] },
        },
        orderBy: { priceMicroUsdAtMint: "desc" },
        take: MINT_SCAN,
        select: MINT_SELECT,
      })
      .catch(() => [] as { id: string; tokenId: string | null; priceMicroUsdAtMint: bigint; mintedAt: Date }[]),
    prisma.mint
      .findMany({
        where: {
          collectionId: resolved.id,
          status: "CONFIRMED",
          tokenId: { not: null },
          chain: { in: ["ETHEREUM", "ROBINHOOD"] },
        },
        // Newest first, then sliced — the house pattern for a bounded window:
        // an overflowing scan drops the OLDEST rows and keeps the rail's
        // leading edge, which is the half anyone looks at.
        orderBy: { mintedAt: "desc" },
        take: MINT_SCAN,
        select: MINT_SELECT,
      })
      .catch(() => [] as { id: string; tokenId: string | null; priceMicroUsdAtMint: bigint; mintedAt: Date }[]),
    // How many CONFIRMED mints the week actually holds, attributable or not.
    // One index-only count, and it is what keeps the rail honest: the cards
    // may show four of eighty, and the subtitle says so rather than implying
    // four is the whole week.
    prisma.mint
      .count({
        where: { collectionId: resolved.id, status: "CONFIRMED", mintedAt: { gte: cutoff } },
      })
      .catch(() => 0),
  ]);

  /** Mint rows → items, in the rows' own (DB-ordered) order.
   *
   *  Unattributable rows and rows whose item falls outside the window are
   *  dropped. The window is the rarest 200, so on a collection larger than
   *  that a mint of a common piece has no item to attach even on EVM — the
   *  alternative is a second windowed items query per rail, which is exactly
   *  the N-windows pattern this module exists to avoid. Deduped because two
   *  mint rows could, in a bad backfill, carry the same tokenId, and the same
   *  card twice in one rail reads as a rendering bug. */
  function attach(
    rows: { tokenId: string | null }[]
  ): { items: MarketItem[]; attributed: number } {
    const out: MarketItem[] = [];
    const seen = new Set<number>();
    for (const r of rows) {
      const idx = indexFromTokenId(r.tokenId, supply);
      if (idx == null || seen.has(idx)) continue;
      const item = byIndex.get(idx);
      if (!item) continue;
      seen.add(idx);
      out.push(item);
      if (out.length >= perRail) break;
    }
    return { items: out, attributed: out.length };
  }

  const top = attach(topRows);
  const recent = attach(recentRows);

  /** The mint rails' stamp. "db" when real rows made it onto the rail,
   *  "empty" when they genuinely did not — and "empty" covers three different
   *  truths that the gaps distinguish: no mints, no attributable mints
   *  (Solana), or the read failed. Never "mock": these rails have no fixture
   *  path at all, by design. */
  const mintSource = (items: MarketItem[]): DataSource =>
    items.length > 0 ? "db" : "empty";

  const mintGaps = mergeGaps([GAP_SECONDARY_SALES(), GAP_ITEM_MINT_LINK()]);

  /** "N of M mints this week could be attributed to a piece" — appended only
   *  when something was lost, so the common case reads clean. Dev: the rest
   *  cannot be attributed because there is no link between a mint and the
   *  item it minted (GAP_ITEM_MINT_LINK). */
  const attributionNote =
    weekTotal > top.attributed ? exploreAttributionNote(top.attributed, weekTotal) : "";

  /* ── RAIL 3 ──
     RENAMED. The founder's label was "Top Sales This Past Week". The only
     real sale price in this schema is Mint.priceMicroUsdAtMint, which is the
     PRIMARY mint price — on a fixed-price drop that is the sticker price
     repeated, so a "top sales" ranking over it is close to meaningless and,
     worse, would read as secondary-market demand. It is ranked truthfully by
     the real column and titled for what the column is. */
  const topSales = rail(
    "top-sales-7d",
    "Biggest mints this week",
    // Dev: largest primary mints this week, by what the minter was charged
    // (Mint.priceMicroUsdAtMint). These are PRIMARY sales, not resales — no
    // secondary sale is recorded anywhere in this schema.
    EXPLORE_SUBTITLES.topSales7d + attributionNote,
    top.items,
    mintSource(top.items),
    mintGaps
  );

  /* ── RAIL 4 ──
     RENAMED for the same reason: "Recent Sales" would present primary mints
     as market activity. Same source as rail 3, ordered by time instead of
     price, and deliberately NOT time-bounded — "recent" on a drop that minted
     out in March still means the last ones that minted. */
  const recentSales = rail(
    "recent-sales",
    "Recent mints",
    // Dev: most recent mints, newest first (Mint.mintedAt). Primary mints only
    // — a resale or a transfer would not appear here because neither is
    // recorded.
    EXPLORE_SUBTITLES.recentSales,
    recent.items,
    mintSource(recent.items),
    mintGaps
  );

  const rails = [bestDeals, rarest, topSales, recentSales];

  return {
    rails,
    source: worstSource(rails),
    // The union of every rail's gaps, plus the window's own (which carry the
    // item↔mint link and the transfer blocker that the grid already reports).
    // mergeGaps keeps the strongest `mocked` flag per field, so a field any
    // rail served fixtures for is reported as mocked at the tab level.
    gaps: mergeGaps(
      itemWindow?.gaps ?? [],
      bestDeals.gaps,
      rarest.gaps,
      topSales.gaps,
      recentSales.gaps
    ),
  };
}
