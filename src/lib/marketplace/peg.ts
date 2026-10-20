// THE 404 PEG — one resolver, one seam.
//
// ─────────────────────────────────────────────────────────────────────────────
// WHAT A 404 IS, AND WHY THIS FILE IS THE WHOLE SEAM
// ─────────────────────────────────────────────────────────────────────────────
// A 404 hybrid is a fungible token PEGGED to an NFT collection: escrow the NFT
// and you hold the tokens, return the tokens and the NFT comes back out. So a
// collection has exactly ONE pegged token, which is why the collection page's
// tab reads "404 Tokens" and not "Tokens" — searching tokens is the DEX's job.
//
// ⚠️ THE PEG DOES NOT EXIST IN THE DATA MODEL. Verified four ways:
//   1. No column on Collection points at a launch, and none on TokenLaunch
//      points at a collection (read both models — there is no peg field).
//   2. No join table exists between them.
//   3. Nothing in prisma/sql adds one out-of-band.
//   4. The trending rail's `features.nftPegged` — the only place in the app
//      that claims a token is 404-pegged — is an optional flag on a CLIENT-SIDE
//      FIXTURE: an explicit set of 13 mock tickers (NFT_PEGGED_FIXTURES in
//      src/components/launchpad/terminalData.ts) folded in by featuresFromLaunch;
//      the live board derives no peg. A hand-picked list rendered as a feature,
//      not a database fact.
//
// Which means "list the 404 collections" has no truthful answer today, and the
// panel's token has to be GUESSED. This file is where that guess lives, and
// it is the ONLY place it lives. Every surface — the collection page's 404 tab,
// the semi-expanded modal's swap leg, the category classifier's `pegged` input
// — calls `resolvePeggedMint` / `getMarketPeggedToken` and nothing else. When a
// real peg column lands, step 1 below becomes live code, step 2 is deleted, and
// no caller changes.
//
// ─────────────────────────────────────────────────────────────────────────────
// THE GOOD NEWS: ONCE A MINT IS KNOWN, ALMOST EVERYTHING IS REAL
// ─────────────────────────────────────────────────────────────────────────────
// Only the peg itself is missing. The token panel's figures have real sources:
//   price / mcap / 24h change / holders  → TokenLaunch's indexer-maintained
//                                          cached aggregates (REAL)
//   7d volume / buys / sells             → counted DB-side over BOTH trade
//                                          tapes (REAL)
//   series                               → bucketed over the same tapes (REAL)
//   fdv / 7d change                      → no column anywhere. NULL.
//   escrowedCount                        → no escrow program. NULL.
//
// So a resolved peg renders an almost entirely honest panel, and an unresolved
// one renders a fixture that says so in its own `source`.
//
// ⚠️ NOTHING THAT MOVES MONEY MAY READ A MOCKED PEG. A payload stamped
// `source: "mock"` here carries a fabricated price for a token that may not
// exist. The same rule listings.ts states for synthesized prices applies with
// more force: a swap quote built on a guessed peg would send a user's NFT to
// the wrong vault. Check `source !== "mock"` before quoting, always.

import "server-only";

import { prisma } from "@/lib/prisma";
import { fetchSolUsd } from "@/lib/launchpad/solUsdOracle";
import { seedHash } from "./art";
import { resolveCollectionKey } from "./collection";
import { GAP_404_ESCROW, GAP_404_PEG, mergeGaps } from "./gaps";
import type { MarketGap, MarketPeggedToken } from "./types";

/* ════════════════════════════════════════════════════════════════════
   LOCAL GAPS
   ════════════════════════════════════════════════════════════════════ */

// These two belong in ./gaps.ts with the rest of the registry and are declared
// here only because that file is owned by another pass right now. They are
// still honest at the surface — gaps travel INSIDE the payload, so the 404 tab
// and `GET /api/marketplace/blockers` see them either way — but they are
// missing from ALL_GAPS, which is the registry's drift risk. Move them.

/** Fully-diluted valuation. TokenLaunch has no fdv column.
 *
 *  ⚠️ AND IT IS NOT DERIVABLE FROM WHAT IT DOES HAVE. FDV is
 *  lastPriceUsd × TOTAL supply; TokenLaunch caches `circulatingRaw`, which is
 *  circulating supply — that product is the MARKET CAP, which is already
 *  cached as `marketCapUsd`. Multiplying by circulating and calling the answer
 *  FDV would print market cap twice under two different labels, which is worse
 *  than an em dash because both numbers would look independent. */
const GAP_TOKEN_FDV: MarketGap = {
  field: "fdvUsd",
  reason:
    "TokenLaunch has no fdv column. MarketToken does (the DEX's listing table), " +
    "but nothing links a launch to a MarketToken row and the market-token routes " +
    "never read TokenLaunch, so the figure cannot be borrowed. It is also not " +
    "derivable here: FDV needs TOTAL token supply and the launch row caches " +
    "`circulatingRaw` (circulating), whose product with lastPriceUsd is the " +
    "already-cached marketCapUsd.",
  needs:
    "TokenLaunch.totalSupplyRaw (the mint's total supply, which the program fixes " +
    "at 1B) written by the indexer alongside circulatingRaw — then " +
    "fdv = lastPriceUsd × totalSupplyRaw / 10^decimals, computed in the same " +
    "aggregate sweep that already computes marketCapUsd.",
  mocked: false,
};

/** 7-day price change. No column, and the tape cannot honestly supply it. */
const GAP_TOKEN_CHANGE_7D: MarketGap = {
  field: "change7dPct",
  reason:
    "No 7d change column exists anywhere in the schema — the indexer caches " +
    "change24hPct only. It could be approximated from the oldest fill inside a 7d " +
    "tape scan, but that is the price of the oldest trade IN THE SCANNED WINDOW, " +
    "not the price 7 days ago: a token whose first trade was two days ago would " +
    "report a 2d change under a 7d label, and a token whose 7d window overflows " +
    "the row cap would report an arbitrary one. A mislabelled window is a " +
    "fabricated figure, so this stays null.",
  needs:
    "Either a PriceSnapshot model (mint, at, priceUsd) written hourly by the " +
    "indexer — which also unlocks the floor-history and sparkline-over-time " +
    "surfaces — or a change7dPct column maintained in the aggregate sweep against " +
    "a real 7-day-old anchor.",
  mocked: false,
};

/** The pegged token's verification state. No column on TokenLaunch. */
const GAP_TOKEN_VERIFIED: MarketGap = {
  field: "peggedTokenVerified",
  reason:
    "TokenLaunch has no `verified` column (Collection does; a launch does not), " +
    "and verification on Sigma is not a stored boolean anyway — it is a BADGE with " +
    "goldCheck:true, bought per user or per org (see identity.ts isVerified). " +
    "MarketPeggedToken.verified is a non-nullable boolean, so the fail-closed " +
    "value is false. ⚠️ false here means 'no verification exists for a token on " +
    "this platform yet', NOT 'we checked and it failed'. It is deliberately NOT " +
    "borrowed from the collection's `verified` flag or from the creator's badges: " +
    "an operator curating a drop, and a creator paying for a check, are different " +
    "claims from 'this token is the real one'.",
  needs:
    "A curation signal for launches — TokenLaunch.verified (operator-set, like " +
    "Collection.verified), or the token-level equivalent of the goldCheck badge.",
  mocked: false,
};

/* ════════════════════════════════════════════════════════════════════
   STEP 1 OF 3 — RESOLVING THE MINT
   ════════════════════════════════════════════════════════════════════ */

/** How a mint was arrived at. The caller SHOWS this, it is not debug output:
 *  a heuristic peg and a declared peg are different claims and the panel marks
 *  which one it is looking at.
 *
 *  "column"            — the real link. Does not exist yet.
 *  "symbol-heuristic"  — matched a launch by ticker. A GUESS.
 *  "none"              — nothing resolvable. */
export type PegResolution = "column" | "symbol-heuristic" | "none";

/** Launch states whose market can be priced and traded. PENDING has no price
 *  (the schema's own note: "nullable for presales — no trading == no price")
 *  and FAILED is dead, so neither can back a peg panel. */
const PEGGABLE_STATUS = ["LIVE", "GRADUATED"] as const;

/**
 * THE peg resolver. Resolve in a documented order, newest-truth-first.
 *
 * ── 1. "column" — THE REAL LINK (not yet in the schema) ──────────────────
 * When `Collection.peggedLaunchMint` / `TokenLaunch.peggedCollectionId` land,
 * this becomes the first branch and the only one that matters:
 *
 *     const row = await prisma.collection.findUnique({
 *       where: { id: resolved.id },
 *       select: { peggedLaunchMint: true },
 *     });
 *     if (row?.peggedLaunchMint) {
 *       // Confirm the launch exists and is tradable before claiming the peg —
 *       // a dangling mint string is worse than no peg, because the panel would
 *       // render a token and the swap leg would quote against nothing.
 *       const launch = await prisma.tokenLaunch.findUnique({
 *         where: { mint: row.peggedLaunchMint },
 *         select: { mint: true, status: true },
 *       });
 *       if (launch && PEGGABLE_STATUS.includes(launch.status)) {
 *         return { mint: launch.mint, how: "column" };
 *       }
 *     }
 *
 * Written out rather than summarized so the swap is mechanical. It is NOT
 * written as live code against an invented column — a speculative field name
 * that does not compile is not a head start.
 *
 * ── 2. "symbol-heuristic" — A GUESS, LABELLED AS ONE ─────────────────────
 * A 404 pair's two halves plausibly share a ticker: a collection with symbol
 * "PUMPS" and a launch with ticker "PUMPS" are probably the pair. Probably.
 *
 * ⚠️ THIS IS A HEURISTIC AND MUST NEVER BE PRESENTED AS THE PEG. Collection's
 * own schema comment says symbol is "not unique: two creators may legitimately
 * pick the same symbol, and the mint (when the chain leg is on) is what
 * actually disambiguates" — and TokenLaunch.ticker is not unique either, while
 * `mint` is. So two unrelated creators, one minting a PFP set and one launching
 * a coin, can collide on three letters and this function will marry them. The
 * MINT is the identifier; the symbol is a coincidence that is usually right.
 *
 * The tiebreak is the OLDEST peggable claim, not the newest or the largest:
 * it is stable, so the panel does not silently re-point at a different token
 * between two reads of the same page, and it cannot be captured by someone
 * launching a copycat ticker later.
 *
 * ── 3. "none" ────────────────────────────────────────────────────────────
 * No collection, no symbol, no match, or the DB read failed. Callers render the
 * tab's honest empty/mock state.
 */
export async function resolvePeggedMint(
  collectionKey: string
): Promise<{ mint: string | null; how: PegResolution }> {
  const resolved = await resolveCollectionKey(collectionKey);
  if (!resolved) return { mint: null, how: "none" };

  const collection = await prisma.collection
    .findUnique({ where: { id: resolved.id }, select: { symbol: true } })
    .catch(() => null);

  // A DB failure and a collection with no symbol both land here. Neither is a
  // peg, and neither is an exception the caller should have to handle — the
  // peg is an optional panel, not a page requirement.
  const symbol = collection?.symbol?.trim();
  if (!symbol) return { mint: null, how: "none" };

  const launch = await prisma.tokenLaunch
    .findFirst({
      where: {
        ticker: { equals: symbol, mode: "insensitive" },
        status: { in: [...PEGGABLE_STATUS] },
      },
      // Oldest peggable claim wins — see the tiebreak note above.
      orderBy: { createdAt: "asc" },
      select: { mint: true },
    })
    .catch(() => null);

  return launch ? { mint: launch.mint, how: "symbol-heuristic" } : { mint: null, how: "none" };
}

/* ════════════════════════════════════════════════════════════════════
   STEP 2 OF 3 — THE REAL FIGURES, ONCE A MINT IS KNOWN
   ════════════════════════════════════════════════════════════════════ */

const WEEK_MS = 7 * 24 * 60 * 60_000;
/** Points in the normalised series. 48 matches the chart route's default, so
 *  the panel's area chart and the expanded trade view agree in resolution. */
const SERIES_POINTS = 48;
/** Row cap per tape, mirroring the chart route. Newest-first so an overflowing
 *  window drops the OLDEST rows and keeps the chart's RIGHT edge — the right
 *  edge is the price the user is about to trade at. */
const MAX_TAPE_ROWS = 20_000;
/** Matches the on-chain mint init (src/lib/launchpad/aggregateSweep.ts:30). */
const TOKEN_DECIMALS = 6; // mirrors sigma-launchpad::TOKEN_DECIMALS

interface TapeWindow {
  /** Null = unknown (no index / read failed), NOT zero. */
  buys: number | null;
  sells: number | null;
  volUsd: number | null;
  /** Normalised 0–1 closes, oldest → newest. Empty = no series to draw. */
  series: number[];
}

const UNKNOWN_TAPE: TapeWindow = { buys: null, sells: null, volUsd: null, series: [] };

/**
 * 7-day buys / sells / volume / series over BOTH real trade tapes.
 *
 * ── WHY BOTH TAPES ──
 * TokenTrade is the bonding-curve tape and it FREEZES at graduation; DexSwap is
 * the post-graduation AMM tape. Reading either alone gives a wrong answer for
 * half the tokens (a graduated token shows a dead week; a pre-graduation token
 * shows nothing at all). Same reasoning as /api/launchpad/[mint]/trades and
 * .../chart, which is also where the unit conventions below come from.
 *
 * ── DELIBERATE DUPLICATION, NAMED ──
 * The identical aggregation exists in /api/launchpad/[mint]/trades (?window=7d)
 * and the identical bucketing in .../chart, but both are ROUTE HANDLERS with no
 * exported server function — the only way to reuse them is an HTTP call from a
 * server loader to our own origin, which costs a round trip, needs an absolute
 * base URL, and makes a collection-page render depend on the app being able to
 * reach itself. So the aggregate is recomputed here, DB-side, and this comment
 * is the duplication's receipt: THREE call sites now share these unit
 * conventions (lamports/1e9, tokensRaw/10^6, DexSwap's price derived from the
 * fill because the table has no price column). Change one, change all three.
 * Extracting them into lib/launchpad is the right fix and is out of scope here.
 */
async function tapeWindow(mint: string, solUsd: number | null): Promise<TapeWindow> {
  const since = new Date(Date.now() - WEEK_MS);

  // Counts and volume are computed DB-SIDE via groupBy over @@index([mint,
  // createdAt]) — never by folding findMany in Node. A busy mint's week is
  // 100K+ rows and this runs on a page render.
  //
  // The series needs the actual rows (bucketing is the house pattern — see the
  // chart route — because Postgres has no time_bucket here), so it is a
  // separate, row-capped, newest-first scan rather than the same query reused.
  const [curveAgg, swapAgg, curveRows, swapRows] = await Promise.all([
    prisma.tokenTrade.groupBy({
      by: ["side"],
      where: { mint, createdAt: { gte: since } },
      _count: { _all: true },
      _sum: { solLamports: true },
    }),
    prisma.dexSwap.groupBy({
      by: ["solToToken"],
      where: { mint, createdAt: { gte: since } },
      _count: { _all: true },
      _sum: { solLamports: true },
    }),
    prisma.tokenTrade.findMany({
      where: { mint, createdAt: { gte: since } },
      select: { createdAt: true, pricePerToken: true },
      orderBy: { createdAt: "desc" },
      take: MAX_TAPE_ROWS,
    }),
    prisma.dexSwap.findMany({
      where: { mint, createdAt: { gte: since } },
      select: { createdAt: true, solLamports: true, tokensRaw: true },
      orderBy: { createdAt: "desc" },
      take: MAX_TAPE_ROWS,
    }),
  ]);
  // No $queryRaw here, deliberately: the one 7d figure groupBy cannot express
  // is DISTINCT TRADERS across the union of both tapes (a wallet that bought on
  // the curve and on the AMM is ONE buyer, so two per-table DISTINCT counts
  // would double it — see the trades route's raw query). MarketPeggedToken does
  // not carry buyers/sellers, so that query is not needed. If this panel ever
  // grows a "unique traders" readout, copy that UNION ALL query and bind the
  // cutoff as an ISO string cast `::timestamp`; do NOT add two counts together.

  let buys = 0;
  let sells = 0;
  let buySol = 0;
  let sellSol = 0;
  for (const g of curveAgg) {
    // BigInt lamports → Number SOL. Precision loss above ~9M SOL in one window
    // is accepted for a display aggregate, as in the trades route.
    const sol = Number(g._sum.solLamports ?? 0n) / 1e9;
    if (g.side === "BUY") {
      buys += g._count._all;
      buySol += sol;
    } else {
      sells += g._count._all;
      sellSol += sol;
    }
  }
  for (const g of swapAgg) {
    const sol = Number(g._sum.solLamports ?? 0n) / 1e9;
    if (g.solToToken) {
      buys += g._count._all;
      buySol += sol;
    } else {
      sells += g._count._all;
      sellSol += sol;
    }
  }

  // Normalize both tapes onto TokenTrade's pricePerToken raw scale (SOL per
  // whole token × 1e15). DexSwap has NO price column, so the realized rate is
  // derived from the fill itself; a zero-token swap cannot price and is skipped
  // rather than plotted as a bogus 0 (chart route does the same).
  const merged = [
    ...curveRows.map((t) => ({
      ts: t.createdAt.getTime(),
      priceRaw: Number(t.pricePerToken),
    })),
    ...swapRows
      .filter((s) => Number(s.tokensRaw) > 0)
      .map((s) => ({
        ts: s.createdAt.getTime(),
        priceRaw:
          (Number(s.solLamports) / 1e9 / (Number(s.tokensRaw) / 10 ** TOKEN_DECIMALS)) * 1e15,
      })),
  ]
    // Newest-first, then cap, then reverse: an overflowing window loses its
    // OLDEST rows and the chart's right edge survives.
    .sort((a, b) => b.ts - a.ts)
    .slice(0, MAX_TAPE_ROWS)
    .reverse();

  return {
    buys,
    sells,
    // Volume is SOL-denominated on chain and the panel is USD. Without the
    // oracle the figure is UNKNOWN, not zero — the counts above are still real,
    // so a dead oracle costs the dollar figure and nothing else.
    volUsd: solUsd != null ? (buySol + sellSol) * solUsd : null,
    series: normalisedCloses(merged, SERIES_POINTS),
  };
}

/**
 * Bucket closes into `points` equal time buckets and normalise to 0–1.
 *
 * Close-per-bucket is the TradingView convention the rest of the app uses: a
 * spike in the last second of a bucket should be visible, not averaged away.
 * Tradeless buckets forward-fill the previous close — flat, which is the honest
 * rendering of "nothing traded here" — rather than dropping to zero.
 *
 * Normalisation is why the raw price SCALE does not matter: MarketPeggedToken
 * .series is explicitly "normalised 0–1 closes, oldest → newest" for an area
 * chart's shape, so mixing the curve's quoted price with the AMM's derived
 * price is safe here in a way it would NOT be on a priced axis.
 *
 * A FLAT series normalises to 0.5, not 0 or 1: min==max carries no information
 * and 0 would draw a token pinned at its low, which is a claim.
 */
function normalisedCloses(trades: Array<{ ts: number; priceRaw: number }>, points: number): number[] {
  if (trades.length === 0) return [];
  // Fewer trades than buckets → one point per trade. Preserves the contract the
  // chart route's consumers rely on, that series length reflects how much real
  // data exists (sparkline consumers test `length >= 2` before trusting it).
  const closes: number[] = [];
  if (trades.length <= points) {
    for (const t of trades) closes.push(t.priceRaw);
  } else {
    const start = trades[0]!.ts;
    const end = trades[trades.length - 1]!.ts;
    const span = Math.max(1, end - start);
    const size = span / points;
    let cursor = 0;
    let last = trades[0]!.priceRaw;
    for (let i = 0; i < points; i++) {
      const bucketEnd = start + (i + 1) * size;
      while (cursor < trades.length && trades[cursor]!.ts <= bucketEnd) {
        last = trades[cursor]!.priceRaw;
        cursor++;
      }
      closes.push(last);
    }
  }
  const min = Math.min(...closes);
  const max = Math.max(...closes);
  if (!Number.isFinite(min) || !Number.isFinite(max)) return [];
  if (max === min) return closes.map(() => 0.5);
  return closes.map((c) => (c - min) / (max - min));
}

/* ════════════════════════════════════════════════════════════════════
   STEP 3 OF 3 — THE PAYLOAD
   ════════════════════════════════════════════════════════════════════ */

/** Deterministic fixture for an unresolved peg.
 *
 *  Seeded off the collection slug so the same collection shows the same token
 *  on every surface and every reload — a placeholder that changes between the
 *  tab and the modal reads as a bug rather than as a placeholder (listings.ts
 *  makes the same argument for synthesized prices).
 *
 *  ⚠️ EVERY NUMBER BELOW IS INVENTED AND THE PAYLOAD SAYS SO IN `source`.
 *  The ticker, name and art ARE real (they are the collection's own), which is
 *  deliberate: the fiction is the MARKET, not the identity, and borrowing the
 *  collection's identity is what makes the design reviewable. `mint` stays
 *  NULL — a fabricated mint string is the one field that could be mistaken for
 *  an address and pasted into a transaction. */
function mockPeggedToken(input: {
  slug: string;
  name: string;
  symbol: string;
  avatarUrl: string | null;
}): MarketPeggedToken {
  const r = (salt: string) => seedHash(`${input.slug}:peg:${salt}`);
  const price = 0.00004 + r("price") * 0.0009;
  const mcap = 180_000 + r("mcap") * 2_400_000;
  const buys = 400 + Math.round(r("buys") * 5_600);
  const sells = 300 + Math.round(r("sells") * 4_200);

  // A random walk rather than noise: an area chart over uncorrelated points
  // looks like a sawtooth and reads as broken, which defeats the point of
  // rendering the panel at all.
  const walk: number[] = [];
  let level = 0.5;
  for (let i = 0; i < SERIES_POINTS; i++) {
    level = Math.min(1, Math.max(0, level + (r(`s${i}`) - 0.46) * 0.17));
    walk.push(level);
  }

  return {
    // ⚠️ Never a fabricated address. See the note above.
    mint: null,
    ticker: input.symbol,
    name: input.name,
    // No verification exists for launches at all — see GAP_TOKEN_VERIFIED.
    verified: false,
    imageUrl: input.avatarUrl,
    priceUsd: Math.round(price * 1e8) / 1e8,
    marketCapUsd: Math.round(mcap),
    // Null even in the fixture: FDV has no source whether or not a peg
    // resolves, and inventing it here would make the one figure that is
    // STRUCTURALLY missing look like it merely needs a peg.
    fdvUsd: null,
    holders: 120 + Math.round(r("holders") * 3_400),
    vol1dUsd: Math.round(12_000 + r("v1d") * 480_000),
    vol7dUsd: Math.round(60_000 + r("v7d") * 2_600_000),
    change1dPct: Math.round((r("c1d") * 64 - 24) * 100) / 100,
    change7dPct: null,
    buys7d: buys,
    sells7d: sells,
    series: walk,
    // Null in every branch. There is no escrow program to count against.
    escrowedCount: null,
    source: "mock",
    gaps: mergeGaps(
      [GAP_404_PEG(true)],
      [GAP_404_ESCROW(), GAP_TOKEN_FDV, GAP_TOKEN_CHANGE_7D, GAP_TOKEN_VERIFIED]
    ),
  };
}

/** The unresolved peg for a viewer with the demo switch OFF: the
 *  collection's own identity and nothing else. Every figure is null (the UI
 *  prints an em dash) and the series is empty — no invented market. */
function emptyPeggedToken(input: {
  name: string;
  symbol: string;
  avatarUrl: string | null;
}): MarketPeggedToken {
  return {
    mint: null,
    ticker: input.symbol,
    name: input.name,
    verified: false,
    imageUrl: input.avatarUrl,
    priceUsd: null,
    marketCapUsd: null,
    fdvUsd: null,
    holders: null,
    vol1dUsd: null,
    vol7dUsd: null,
    change1dPct: null,
    change7dPct: null,
    buys7d: null,
    sells7d: null,
    series: [],
    escrowedCount: null,
    source: "empty",
    gaps: mergeGaps(
      [GAP_404_PEG(false)],
      [GAP_404_ESCROW(), GAP_TOKEN_FDV, GAP_TOKEN_CHANGE_7D, GAP_TOKEN_VERIFIED]
    ),
  };
}

/** No resolvable peg: the fixture market for a demo viewer, the empty panel
 *  for everyone else. */
function unpeggedToken(
  input: { slug: string; name: string; symbol: string; avatarUrl: string | null },
  demo: boolean
): MarketPeggedToken {
  return demo ? mockPeggedToken(input) : emptyPeggedToken(input);
}

/**
 * THE token panel for a collection's 404 tab.
 *
 * Returns `null` ONLY when the collection key resolves to nothing — i.e. the
 * caller asked about a collection that does not exist. A collection with no
 * resolvable peg gets a payload, stamped `mock`, so the tab renders its design
 * and marks itself rather than vanishing — for a viewer with the demo switch
 * on (`demo`, REQUIRED, the route's getDemoMode()). Switched off, the same
 * payload carries null figures and an empty series, stamped `empty`.
 *
 * Provenance, precisely:
 *   "derived" — a peg resolved and the figures are real. Not "db": the 7d
 *               aggregates and the series are computed per-read, so they can
 *               legitimately disagree with the indexer's cached 24h columns.
 *   "mock"    — no peg resolved. Everything numeric is a fixture.
 *
 * ⚠️ `source === "mock"` must gate every execution path. A mocked panel names a
 * token that may not exist; quoting a swap against it is how an NFT ends up in
 * the wrong vault.
 */
export async function getMarketPeggedToken(
  collectionKey: string,
  demo: boolean
): Promise<MarketPeggedToken | null> {
  const resolved = await resolveCollectionKey(collectionKey);
  if (!resolved) return null;

  const collection = await prisma.collection
    .findUnique({
      where: { id: resolved.id },
      select: { slug: true, name: true, symbol: true, avatarUrl: true },
    })
    .catch(() => null);
  // A DB failure here is indistinguishable from a missing row at this layer, and
  // the route above is the one that owes the client an `error` string. Returning
  // null (rather than a fixture) is the fail-closed choice: a failed read must
  // NOT fall through to fixtures.
  if (!collection) return null;

  const { mint } = await resolvePeggedMint(resolved.id);
  if (!mint) {
    return unpeggedToken(collection, demo);
  }

  const launch = await prisma.tokenLaunch
    .findUnique({
      where: { mint },
      select: {
        mint: true,
        chain: true,
        ticker: true,
        name: true,
        imageUrl: true,
        lastPriceUsd: true,
        marketCapUsd: true,
        volume24hUsd: true,
        change24hPct: true,
        holderCount: true,
      },
    })
    .catch(() => null);
  // The mint came out of the DB a moment ago, so a miss here means the read
  // failed or the row was deleted mid-flight. Fall back to the honest fixture
  // rather than a half-empty "real" panel that would claim source: derived.
  if (!launch) return unpeggedToken(collection, demo);

  // ── ROBINHOOD / EVM CARRIES NO VOLUME, AND ZERO IS NOT THE ANSWER ──
  // Both tapes are SOLANA's: TokenTrade is written by the Solana indexer from
  // TradeEvent, DexSwap by the sigma-dex program. The EVM indexer
  // (src/lib/evm/indexMarkets.ts) writes NEITHER, and both launchpad routes
  // refuse to answer for an EVM mint at all (`unsupported:
  // EVM_TRADES_NOT_INDEXED`) rather than report a trading market as "0 buys ·
  // 0 sells · $0 volume".
  //
  // So for a Robinhood-launched peg: the CACHED aggregates below (price, mcap,
  // 24h change, holders) are still whatever the EVM indexer wrote — it does
  // maintain those — but 7d volume, buys, sells and the series are UNKNOWN, not
  // empty. Skip the queries entirely; running them would return 0 and 0 here is
  // a lie about a live market.
  const solana = launch.chain === "solana";

  // The oracle is awaited BEFORE the tape read only so the volume conversion
  // has it; a dead oracle must not fail the panel. fetchSolUsd throws
  // SolOracleError, and null means "we don't know" — never a stale or assumed
  // rate (the oracle module is explicit that a fabricated rate turned a 4.2 ETH
  // raise into $840B once).
  const solUsd = solana ? await fetchSolUsd().catch(() => null) : null;
  const tape = solana
    ? await tapeWindow(mint, solUsd).catch(() => UNKNOWN_TAPE)
    : UNKNOWN_TAPE;

  return {
    mint: launch.mint,
    ticker: launch.ticker,
    name: launch.name,
    verified: false, // GAP_TOKEN_VERIFIED — no column, and false ≠ "checked".
    imageUrl: launch.imageUrl,
    // Prisma Decimal → Number with an EXPLICIT null fallback. serializeForCard
    // folds these to 0 for the cue cards' sake; this panel must not — 0 on a
    // price is a claim that the token is worthless, and the UI renders null as
    // an em dash precisely so it never has to make that claim.
    priceUsd: launch.lastPriceUsd != null ? Number(launch.lastPriceUsd) : null,
    marketCapUsd: launch.marketCapUsd != null ? Number(launch.marketCapUsd) : null,
    fdvUsd: null, // GAP_TOKEN_FDV — no column, and not derivable from circulating.
    // holderCount is Int @default(0), so 0 is indistinguishable from "the
    // indexer's holder scan has not run for this mint". A live market with zero
    // holders is not a fact we can assert, so 0 reports as unknown.
    holders: launch.holderCount > 0 ? launch.holderCount : null,
    vol1dUsd: launch.volume24hUsd != null ? Number(launch.volume24hUsd) : null,
    vol7dUsd: tape.volUsd,
    change1dPct: launch.change24hPct != null ? Number(launch.change24hPct) : null,
    change7dPct: null, // GAP_TOKEN_CHANGE_7D — no column, and no honest proxy.
    buys7d: tape.buys,
    sells7d: tape.sells,
    series: tape.series,
    // Null, always, on every branch. The 404 leg is ESCROW-BASED, NOT
    // BURN-BASED (founder 2026-10-08): the NFT is escrowed on the way in and
    // released when the tokens come back. No escrow program, no vault PDA and
    // no table — so there is nothing to count, and a count of 0 would read as
    // "nobody has swapped" rather than "the mechanic does not exist".
    escrowedCount: null,
    source: "derived",
    gaps: mergeGaps([GAP_404_ESCROW(), GAP_TOKEN_FDV, GAP_TOKEN_CHANGE_7D, GAP_TOKEN_VERIFIED]),
  };
}
