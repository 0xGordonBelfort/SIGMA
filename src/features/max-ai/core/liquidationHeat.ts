// The liquidation estimate laid out over TIME: a grid of price rows by time
// columns for the heat-map card. Pure: no React, no fetch, no clock — the same
// inputs always give the same grid.
//
// Like liquidation.ts this is a MODEL. Hyperliquid publishes no liquidation
// feed, no aggregate positions and no long/short ratio, so nothing here is
// real positions. This file must never present its output as observed data,
// never invent an input it was not given (missing input = null), never
// re-derive the liquidation-price algebra or the leverage mix (both come from
// liquidation.ts so the two estimates cannot drift apart), and never word a
// sentence as an instruction: detection, not advice.
import type { Bar } from "../types";
import type { HeatCluster, LiqRange, LiquidationHeat } from "./analysisTypes";
import {
  ASSUMED_LEVERAGE_MIX,
  HEAVIER_RATIO,
  formatLiquidationUsd,
  liquidationPrice,
  resolveLeverageMix,
  type MarginTier,
} from "./liquidation";

/** The candles each range is built from. The interval grows with the range so
 *  every range is a comparable number of candles (96–180) and one request. */
export const HEAT_CANDLES: Record<
  LiqRange,
  { interval: "15m" | "1h" | "4h"; count: number; seconds: number }
> = {
  "24h": { interval: "15m", count: 96, seconds: 24 * 3600 },
  "1w": { interval: "1h", count: 168, seconds: 7 * 24 * 3600 },
  "1m": { interval: "4h", count: 180, seconds: 30 * 24 * 3600 },
};

export const DEFAULT_HEAT_COLS = 48;
export const DEFAULT_HEAT_ROWS = 36;

/** The grid reaches AT LEAST this fraction of PRICE below the range's lowest
 *  low and above its highest high (lowest low × 0.92 … highest high × 1.08).
 *  It is a fraction of price, not of the traded span, because that is how
 *  liquidation distance works: a 10x level sits about 9% from its entry
 *  however quiet the day was, so padding by a share of a 2% daily span would
 *  leave every level but the highest-leverage ones off the picture. */
export const HEAT_GRID_PAD = 0.08;

/** The 8% is a floor, not the whole rule. On a market capped at 3x or 5x the
 *  NEAREST modelled level already sits 11–20% from its entry, so a fixed 8%
 *  frame held no level at all and the map came back blank while the two
 *  totals were full. The grid therefore always reaches the nearest-leverage
 *  level of an entry at the range's lowest low (longs) and highest high
 *  (shorts), plus this fraction of price so that level is not the edge row.
 *  Every candle's nearest level then lies inside the picture. */
export const HEAT_GRID_LEVEL_MARGIN = 0.01;

/** CLUSTERS. The per-level grid reads as a blur, so the levels are also merged
 *  into a handful of groups a reader can quote a price for.
 *
 *  Width of one price band, in % of PRICE. Level notional is summed per
 *  band; half a percent is narrow enough that a group still names a price and
 *  wide enough that one leverage setting's levels from neighbouring candles
 *  land in touching bands instead of a comb of single-candle slivers.
 *
 *  The bands are a FIXED ladder: band k runs from (1 + pct/100)^k to
 *  (1 + pct/100)^(k+1), whatever the mark is. They were once counted from
 *  the mark, and then every small move of the mark slid all the edges, so
 *  the same levels merged and split into different groups at different
 *  quoted prices from one rebuild to the next. A group a reader has quoted
 *  must still be there at the same price a minute later. */
export const HEAT_CLUSTER_BAND_PCT = 0.5;

/** A band joins a group only when it holds at least this fraction of the
 *  side's largest band. Without the floor a trickle of small levels between
 *  two real groups would glue them into one long smear. */
export const HEAT_CLUSTER_FLOOR = 0.06;

/** At most this many groups per side are returned. More than a handful and
 *  the map is a blur again; the rest stays in the two totals, and
 *  clusterCoverage says how much of each side the shown groups hold. */
export const HEAT_MAX_CLUSTERS_PER_SIDE = 5;

const RANGE_WORDS: Record<LiqRange, string> = {
  "24h": "the last 24 hours",
  "1w": "the last week",
  "1m": "the last month",
};

export interface LiquidationHeatInput {
  /** Candles, `time` in unix SECONDS. Sorted and de-duplicated here. */
  bars: Bar[];
  range: LiqRange;
  markPx: number;
  /** Open interest in BASE units, one-sided. */
  openInterest: number;
  maxLeverage: number;
  marginTiers: MarginTier[];
  /** Time columns. Default 48; fewer when there are fewer candles. */
  cols?: number;
  /** Price rows. Default 36. */
  rows?: number;
}

/** One modelled level with its lifetime on the grid. */
export interface HeatLevel {
  side: "long" | "short";
  price: number;
  usd: number;
  /** Column of the candle whose volume implies the level. */
  startCol: number;
  /** Last column the level is drawn in (inclusive): the column where price
   *  reached it, or the last column. */
  endCol: number;
  /** True when nothing reached it — neither a later candle nor the mark. */
  standing: boolean;
  /** Grid row, or null when the price is outside the grid (still counted). */
  row: number | null;
}

interface Model {
  levels: HeatLevel[];
  /** Candles inside the range with usable prices. */
  barsUsed: number;
  /** Of those, candles that carried volume (the entry buckets). */
  buckets: number;
  cols: number;
  rows: number;
  times: number[];
  closes: number[];
  gridLow: number;
  gridHigh: number;
  /** The range's lowest low and highest high, for stating the frame in words. */
  low: number;
  high: number;
  rowStep: number;
  markPx: number;
  openInterestUsd: number;
  tier0Max: number;
  mix: { leverage: number; weight: number }[];
  /** Mass with no liquidation price at all (an unlevered long). */
  noLevelUsd: { long: number; short: number };
}

const pos = (n: unknown): n is number => typeof n === "number" && Number.isFinite(n) && n > 0;
const posInt = (n: number | undefined, fallback: number): number | null => {
  const v = n ?? fallback;
  return Number.isInteger(v) && v > 0 && v <= 2000 ? v : null;
};

function model(input: LiquidationHeatInput): Model | null {
  if (input === null || typeof input !== "object") return null;
  const { bars, range, markPx, openInterest, maxLeverage, marginTiers } = input;
  const span = HEAT_CANDLES[range];
  if (!span) return null;
  const wantCols = posInt(input.cols, DEFAULT_HEAT_COLS);
  const rows = posInt(input.rows, DEFAULT_HEAT_ROWS);
  if (wantCols === null || rows === null) return null;
  if (!Array.isArray(bars) || bars.length === 0) return null;
  if (!pos(markPx) || !pos(openInterest) || !pos(maxLeverage)) return null;
  const openInterestUsd = openInterest * markPx;
  if (!Number.isFinite(openInterestUsd)) return null;
  // Same rule as liquidation.ts: no tiers = no maintenance rate, and the
  // headline max leverage is NOT substituted for it.
  if (!Array.isArray(marginTiers) || marginTiers.length === 0) return null;
  const tier0 = [...marginTiers].sort((a, b) => a.lowerBound - b.lowerBound)[0];
  if (!tier0 || !pos(tier0.maxLeverage)) return null;
  const tier0Max = Math.min(tier0.maxLeverage, maxLeverage);

  // Defensive ordering: a later duplicate of a time replaces the earlier one
  // (a re-sent candle is the fresher reading), then ascending by time.
  const byTime = new Map<number, Bar>();
  for (const b of bars) {
    if (!b || !Number.isFinite(b.time)) continue;
    if (!pos(b.high) || !pos(b.low) || !pos(b.close) || b.high < b.low) continue;
    byTime.set(b.time, b);
  }
  if (byTime.size === 0) return null;
  const sorted = [...byTime.values()].sort((a, b) => a.time - b.time);
  // The range is measured back from the newest candle, not the wall clock, so
  // the model stays pure and a stale snapshot is not silently emptied.
  const newest = sorted[sorted.length - 1].time;
  const used = sorted.filter((b) => b.time > newest - span.seconds);
  const n = used.length;
  if (n === 0) return null;

  let totalVolume = 0;
  let low = Infinity;
  let high = -Infinity;
  for (const b of used) {
    if (pos(b.volume)) totalVolume += b.volume;
    if (b.low < low) low = b.low;
    if (b.high > high) high = b.high;
  }
  if (!(totalVolume > 0) || !Number.isFinite(totalVolume)) return null;

  const cols = Math.min(wantCols, n);
  const t0 = used[0].time;
  const tSpan = newest - t0;
  const colWidth = cols > 0 ? tSpan / cols : 0;
  // Equal TIME columns, so a gap in the candles shows as a gap (its close is
  // carried) instead of being squeezed out. The newest candle sits exactly on
  // the right edge and is clamped into the last column.
  const colOf = (t: number) =>
    tSpan > 0 ? Math.min(cols - 1, Math.max(0, Math.floor(((t - t0) / tSpan) * cols))) : 0;
  const barCol = used.map((b) => colOf(b.time));

  const mix = resolveLeverageMix(tier0Max);
  // The frame: the 8% floor, widened to hold the nearest level on each side
  // (see HEAT_GRID_LEVEL_MARGIN). Entries lie between low and high, so the
  // nearest long level of any candle is at or above the one implied by `low`,
  // and the nearest short level at or below the one implied by `high`.
  const nearest = mix.length > 0 ? mix[0].leverage : NaN; // mix is sorted nearest-first
  const nearLong = liquidationPrice(low, nearest, "long", tier0Max);
  const nearShort = liquidationPrice(high, nearest, "short", tier0Max);
  let gridLow = low * (1 - HEAT_GRID_PAD);
  let gridHigh = high * (1 + HEAT_GRID_PAD);
  if (pos(nearLong) && nearLong < low) gridLow = Math.min(gridLow, nearLong * (1 - HEAT_GRID_LEVEL_MARGIN));
  if (pos(nearShort) && nearShort > high) gridHigh = Math.max(gridHigh, nearShort * (1 + HEAT_GRID_LEVEL_MARGIN));
  const rowStep = (gridHigh - gridLow) / rows;
  if (!(rowStep > 0) || !Number.isFinite(rowStep)) return null;
  const rowOf = (price: number): number | null => {
    const r = Math.floor((price - gridLow) / rowStep);
    return r >= 0 && r < rows ? r : null;
  };

  const times = Array.from({ length: cols }, (_, c) => t0 + c * colWidth);
  const closes: number[] = new Array<number>(cols).fill(NaN);
  used.forEach((b, i) => {
    closes[barCol[i]] = b.close; // ascending, so the last candle in a column wins
  });
  for (let c = 0; c < cols; c += 1) {
    if (Number.isNaN(closes[c])) closes[c] = c > 0 ? closes[c - 1] : used[0].close;
  }

  const lastCol = cols - 1;
  const levels: HeatLevel[] = [];
  const noLevelUsd = { long: 0, short: 0 };
  let buckets = 0;

  for (let i = 0; i < n; i += 1) {
    const b = used[i];
    if (!pos(b.volume)) continue;
    buckets += 1;
    const entry = (b.high + b.low + b.close) / 3;
    const share = b.volume / totalVolume;
    // Both sides get the same weight: open longs and shorts are always equal,
    // so each side sums to the whole open interest.
    const mine: HeatLevel[] = [];
    for (const m of mix) {
      const usd = share * m.weight * openInterestUsd;
      if (!(usd > 0) || !Number.isFinite(usd)) continue;
      for (const side of ["long", "short"] as const) {
        const price = liquidationPrice(entry, m.leverage, side, tier0Max);
        if (!Number.isFinite(price) || price <= 0) {
          noLevelUsd[side] += usd;
          continue;
        }
        // A long level at or above its own candle's high, or a short level at
        // or below its low, is on the wrong side of the trade that implies it
        // and cannot exist. The formula never produces one for a leverage
        // inside the tier; this guards the grid if it is ever handed one.
        if (side === "long" ? price >= b.high : price <= b.low) {
          noLevelUsd[side] += usd;
          continue;
        }
        mine.push({ side, price, usd, startCol: barCol[i], endCol: lastCol, standing: true, row: rowOf(price) });
      }
    }
    // One walk over the later candles settles every level of this bucket:
    // longs are tried nearest-first (highest price), shorts nearest-first
    // (lowest price), so a pointer per side only ever moves forward.
    const longs = mine.filter((l) => l.side === "long").sort((x, y) => y.price - x.price);
    const shorts = mine.filter((l) => l.side === "short").sort((x, y) => x.price - y.price);
    let li = 0;
    let si = 0;
    for (let j = i + 1; j < n && (li < longs.length || si < shorts.length); j += 1) {
      while (li < longs.length && used[j].low <= longs[li].price) {
        longs[li].endCol = barCol[j];
        longs[li].standing = false;
        li += 1;
      }
      while (si < shorts.length && used[j].high >= shorts[si].price) {
        shorts[si].endCol = barCol[j];
        shorts[si].standing = false;
        si += 1;
      }
    }
    // The mark is the newest price of all (the candles are closed ones, so it
    // can sit beyond the last close). A level at or through it is not a pool
    // ahead of price: it ends in the last column like any other crossing.
    for (; li < longs.length && markPx <= longs[li].price; li += 1) longs[li].standing = false;
    for (; si < shorts.length && markPx >= shorts[si].price; si += 1) shorts[si].standing = false;
    for (const l of mine) levels.push(l);
  }
  if (levels.length === 0) return null;

  return {
    levels,
    barsUsed: n,
    buckets,
    cols,
    rows,
    times,
    closes,
    gridLow,
    gridHigh,
    low,
    high,
    rowStep,
    markPx,
    openInterestUsd,
    tier0Max,
    mix,
    noLevelUsd,
  };
}

/** Every modelled level with its lifetime, BEFORE it is summed into cells.
 *  Exposed for the self-check (conservation, lifetimes, candle counts); the
 *  card reads the grid instead. */
export function modelHeatLevels(
  input: LiquidationHeatInput
): { levels: HeatLevel[]; barsUsed: number; buckets: number; cols: number; rows: number } | null {
  const m = model(input);
  return m ? { levels: m.levels, barsUsed: m.barsUsed, buckets: m.buckets, cols: m.cols, rows: m.rows } : null;
}

interface Band {
  usd: number;
  /** Σ price × usd, for the notional-weighted centre. */
  weighted: number;
  startCol: number;
  endCol: number;
}

/** A cluster with BOTH sides' standing notional inside its own price range.
 *  `usd` stays the cluster's own side; a reader that prints "longs" and
 *  "shorts" at a level needs the other side as a counted figure, not as an
 *  assumed zero. Only STANDING clusters carry the pair (a swept cluster's
 *  `usd` is what price already reached, which is neither figure). Optional so
 *  clusters from a source that reports one side stay valid HeatClusters, and a
 *  reader can tell "not reported" from 0. */
export interface SidedHeatCluster extends HeatCluster {
  /** Standing long-liquidation notional with a level in [low, high], USD. */
  longUsd?: number;
  /** Standing short-liquidation notional with a level in [low, high], USD. */
  shortUsd?: number;
}

/** Groups modelled levels into clusters (see HEAT_CLUSTER_BAND_PCT).
 *
 *  Per side, in two passes over the same bands so groups never overlap:
 *  1. STANDING levels: a cluster is a maximal run of adjacent bands whose
 *     standing notional is at least the floor. Its `usd` is the standing
 *     notional only — a group price has partly reached reports what is LEFT,
 *     not what was once there — and it runs to the last column.
 *  2. Already-REACHED levels, in the bands no standing cluster occupies: the
 *     same rule over reached notional. These end where price reached them
 *     and are returned only to fill a side that has fewer standing groups
 *     than the cap, so the map can show where price has already swept.
 *
 *  Bands sit on a fixed price ladder that does not depend on the mark (see
 *  HEAT_CLUSTER_BAND_PCT), so the same levels give the same groups wherever
 *  the mark is. The mark is used for two things only: `distancePct`, and
 *  trimming the one band the mark is inside — standing longs are all below
 *  the mark and standing shorts all above it, so a standing group's edge is
 *  cut back to the mark instead of reaching across it. Levels outside the
 *  grid's price frame are not grouped — they cannot be drawn — and stay in
 *  the two totals.
 *
 *  Exposed so the self-check can hand it synthetic levels; the card reads
 *  `heat.clusters`. */
export function clusterHeatLevels(
  levels: HeatLevel[],
  markPx: number,
  opts: { bandPct?: number; floor?: number; maxPerSide?: number } = {}
): SidedHeatCluster[] {
  const bandPct = opts.bandPct ?? HEAT_CLUSTER_BAND_PCT;
  const floorShare = opts.floor ?? HEAT_CLUSTER_FLOOR;
  const cap = opts.maxPerSide ?? HEAT_MAX_CLUSTERS_PER_SIDE;
  if (!pos(markPx) || !pos(bandPct) || !(floorShare >= 0) || !Number.isInteger(cap) || cap <= 0) return [];
  // One band is a fixed RATIO of price, so the ladder is even in log-price.
  const step = Math.log1p(bandPct / 100);
  if (!(step > 0) || !Number.isFinite(step)) return [];
  const out: SidedHeatCluster[] = [];

  for (const side of ["long", "short"] as const) {
    const standing = new Map<number, Band>();
    const reached = new Map<number, Band>();
    for (const lv of levels) {
      if (lv.side !== side || lv.row === null) continue;
      if (!(lv.usd > 0) || !Number.isFinite(lv.usd) || !pos(lv.price)) continue;
      const idx = Math.floor(Math.log(lv.price) / step);
      const into = lv.standing ? standing : reached;
      const b = into.get(idx);
      if (b) {
        b.usd += lv.usd;
        b.weighted += lv.price * lv.usd;
        if (lv.startCol < b.startCol) b.startCol = lv.startCol;
        if (lv.endCol > b.endCol) b.endCol = lv.endCol;
      } else into.set(idx, { usd: lv.usd, weighted: lv.price * lv.usd, startCol: lv.startCol, endCol: lv.endCol });
    }

    const runs = (bands: Map<number, Band>, isStanding: boolean, skip: Set<number>, taken: Set<number>) => {
      const found: Omit<HeatCluster, "id">[] = [];
      let largest = 0;
      for (const [idx, b] of bands) if (!skip.has(idx) && b.usd > largest) largest = b.usd;
      if (!(largest > 0)) return found;
      const floor = largest * floorShare;
      const idxs = [...bands.keys()].filter((i) => !skip.has(i) && bands.get(i)!.usd >= floor).sort((a, b) => a - b);
      let i = 0;
      while (i < idxs.length) {
        let j = i;
        while (j + 1 < idxs.length && idxs[j + 1] === idxs[j] + 1) j += 1;
        let usd = 0;
        let weighted = 0;
        let startCol = Infinity;
        let endCol = -Infinity;
        for (let k = i; k <= j; k += 1) {
          const b = bands.get(idxs[k])!;
          usd += b.usd;
          weighted += b.weighted;
          if (b.startCol < startCol) startCol = b.startCol;
          if (b.endCol > endCol) endCol = b.endCol;
          taken.add(idxs[k]);
        }
        let low = Math.exp(idxs[i] * step);
        let high = Math.exp((idxs[j] + 1) * step);
        // The weighted mean lies inside the band edges; the clamp only takes
        // off floating-point dust at an edge.
        const price = Math.min(high, Math.max(low, weighted / usd));
        // The band holding the mark: a standing group stops at the mark (its
        // levels are all on one side of it), but never short of its own price.
        if (isStanding && side === "long") high = Math.max(price, Math.min(high, markPx));
        if (isStanding && side === "short") low = Math.min(price, Math.max(low, markPx));
        found.push({
          side,
          price,
          low,
          high,
          usd,
          startCol,
          endCol,
          standing: isStanding,
          distancePct: ((price - markPx) / markPx) * 100,
        });
        i = j + 1;
      }
      return found.sort((a, b) => b.usd - a.usd);
    };

    const occupied = new Set<number>();
    const kept = runs(standing, true, new Set<number>(), occupied).slice(0, cap);
    if (kept.length < cap) {
      // `occupied` holds every band of every standing group (kept or not), so
      // a swept group is never drawn on top of a standing one.
      for (const c of runs(reached, false, occupied, new Set<number>()).slice(0, cap - kept.length)) kept.push(c);
    }
    kept
      .sort((a, b) => b.usd - a.usd)
      .forEach((c, rank) => out.push({ id: `${side}:${rank}`, ...c }));
  }
  // The other side inside each standing cluster's range is COUNTED from the
  // same levels the clusters were grouped from, never taken as zero: the model
  // puts standing longs below the mark and shorts above it, but that is the
  // model's to show, not this function's to assume.
  for (const c of out) {
    if (!c.standing) continue;
    let other = 0;
    for (const lv of levels) {
      if (lv.side === c.side || !lv.standing || lv.row === null) continue;
      if (!(lv.usd > 0) || !Number.isFinite(lv.usd) || !pos(lv.price)) continue;
      if (lv.price >= c.low && lv.price <= c.high) other += lv.usd;
    }
    c.longUsd = c.side === "long" ? c.usd : other;
    c.shortUsd = c.side === "short" ? c.usd : other;
  }
  return out.sort((a, b) => b.usd - a.usd);
}

const fmtLev = (l: number) => `${Number.isInteger(l) ? l : l.toFixed(1)}x`;
const fmtShare = (f: number) => `${Math.round(f * 100)}%`;
/** The frame's reach, one decimal so "8%" and "21.3%" both read true. */
const fmtPad = (f: number) => `${Number((f * 100).toFixed(1))}%`;

export function buildLiquidationHeat(input: LiquidationHeatInput): LiquidationHeat | null {
  const m = model(input);
  if (!m) return null;
  const { cols, rows } = m;

  const cells = new Array<number>(rows * cols).fill(0);
  let longUsd = 0;
  let shortUsd = 0;
  const reached = { long: 0, short: 0 };
  let offGrid = 0;
  let total = 0;
  for (const lv of m.levels) {
    total += lv.usd;
    if (lv.standing) {
      if (lv.side === "long") longUsd += lv.usd;
      else shortUsd += lv.usd;
    } else reached[lv.side] += lv.usd;
    if (lv.row === null) {
      offGrid += lv.usd;
      continue;
    }
    const base = lv.row * cols;
    for (let c = lv.startCol; c <= lv.endCol; c += 1) cells[base + c] += lv.usd;
  }
  let maxUsd = 0;
  for (const v of cells) {
    // A non-finite cell would poison the colour scale; that is a missing
    // input, not an empty map.
    if (!Number.isFinite(v)) return null;
    if (v > maxUsd) maxUsd = v;
  }

  const larger = Math.max(longUsd, shortUsd);
  const smaller = Math.min(longUsd, shortUsd);
  const ratio = smaller > 0 ? larger / smaller : null;
  const heavier: LiquidationHeat["heavier"] =
    larger <= 0 || (ratio !== null && ratio < HEAVIER_RATIO)
      ? "balanced"
      : longUsd > shortUsd
        ? "long"
        : "short";

  const clusters = clusterHeatLevels(m.levels, m.markPx);

  const oi = m.openInterestUsd;
  const span = HEAT_CANDLES[input.range];
  const mixLine = ASSUMED_LEVERAGE_MIX.map(
    (x) => `${typeof x.leverage === "number" ? fmtLev(x.leverage) : x.leverage} ${fmtShare(x.weight)}`
  ).join(", ");
  const resolvedLine = m.mix.map((x) => `${fmtLev(x.leverage)} ${fmtShare(x.weight)}`).join(", ");
  const assumptions = [
    `Built from ${m.barsUsed} closed ${span.interval} candles covering ${RANGE_WORDS[input.range]}. Volume traded before that is not counted.`,
    `Entry prices are estimated from each candle's typical price weighted by its volume. Inside the range older volume counts the same as newer volume: the range is the only cut-off.`,
    `Each side starts at the full open interest (${formatLiquidationUsd(oi)}). Open longs and shorts are always equal in size; the two totals differ only by how much of each side price has already reached.`,
    `Assumed leverage mix, not published by the test network: ${mixLine} of open interest. For this market that is ${resolvedLine}.`,
    `Liquidation prices use the test network's published liquidation formula for an isolated position, with maintenance margin at half the initial margin of the ${fmtLev(m.tier0Max)} tier.`,
    `A level is drawn from the candle that implies it and removed once a later candle's price reached it: an estimated ${fmtShare(reached.long / oi)} of modelled longs and ${fmtShare(reached.short / oi)} of modelled shorts were reached inside the range and are not in the two totals.`,
    ...(m.noLevelUsd.long > 0 || m.noLevelUsd.short > 0
      ? [
          `Positions modelled without a liquidation price are left out: an estimated ${fmtShare(m.noLevelUsd.long / oi)} of modelled longs and ${fmtShare(m.noLevelUsd.short / oi)} of modelled shorts.`,
        ]
      : []),
    `The picture covers prices from ${fmtPad(1 - m.gridLow / m.low)} below the range's lowest low to ${fmtPad(m.gridHigh / m.high - 1)} above its highest high: at least ${Math.round(HEAT_GRID_PAD * 100)}% each way, and wide enough to hold the nearest modelled level (${fmtLev(m.mix[0].leverage)}) on each side. Levels further out are counted in the two totals but not drawn: an estimated ${fmtShare(total > 0 ? offGrid / total : 0)} of the modelled notional.`,
    `Neighbouring levels are grouped into clusters: notional is summed in price bands ${HEAT_CLUSTER_BAND_PCT}% wide on a fixed price ladder that does not move with the mark, and touching bands holding at least ${Math.round(HEAT_CLUSTER_FLOOR * 100)}% of that side's largest band form one group, quoted at its notional-weighted price. Only the ${HEAT_MAX_CLUSTERS_PER_SIDE} largest groups per side inside the picture are drawn and listed; the two totals and the ratio still count every level. A group price has partly reached shows only the notional still standing.`,
    `Cross-margin accounts are liquidated on whole-account equity, not per position, so the estimate overstates levels close to price.`,
    `The test network this estimate is built on publishes no liquidation feed and no long/short ratio. This is a model, not real positions.`,
  ];

  return {
    estimated: true,
    clusters,
    range: input.range,
    times: m.times,
    prices: Array.from({ length: rows }, (_, r) => m.gridLow + (r + 0.5) * m.rowStep),
    rowStep: m.rowStep,
    cells,
    maxUsd,
    closes: m.closes,
    markPx: m.markPx,
    longUsd,
    shortUsd,
    heavier,
    ratio,
    assumptions,
  };
}

/** Which pool is larger, in the same words describeLiquidation uses for the
 *  levels panel. Says where the larger estimated pool sits — never what to
 *  do, never "will".
 *
 *  The card prints this sentence directly under liquidationRatio's figure,
 *  and the two use different thresholds on purpose: the figure reads "even"
 *  only inside RATIO_EVEN_BAND (5%), while a side is CALLED larger only past
 *  HEAVIER_RATIO (the leverage assumption alone can move the totals that
 *  much). Between the two the figure shows a lean — "1.2 : 1" — so this must
 *  not say "roughly balanced" beside it: it names the side and says the gap
 *  is inside the model's margin. */
export function describeLiquidationHeat(heat: LiquidationHeat): string {
  if (heat.longUsd <= 0 && heat.shortUsd <= 0) return "No estimated liquidations standing in this range";
  if (heat.heavier === "long") return "Larger estimated liquidation pool is below price";
  if (heat.heavier === "short") return "Larger estimated liquidation pool is above price";
  const lean = liquidationRatio(heat)?.larger;
  if (lean === "long") return "Estimated pool below price is slightly larger, inside the model's margin";
  if (lean === "short") return "Estimated pool above price is slightly larger, inside the model's margin";
  return "Estimated liquidation pools are roughly balanced";
}

/** Share (0..1) of each side's standing notional that the shown STANDING
 *  clusters account for. The totals count every level at any distance; the
 *  clusters are the few largest groups inside the picture, so the card states
 *  this share instead of letting the groups pass for the whole side. 0 when a
 *  side has nothing standing. */
export function clusterCoverage(heat: LiquidationHeat): { long: number; short: number } {
  const sum = { long: 0, short: 0 };
  for (const c of heat.clusters ?? []) if (c.standing && c.usd > 0 && Number.isFinite(c.usd)) sum[c.side] += c.usd;
  const share = (part: number, whole: number) =>
    whole > 0 && Number.isFinite(whole) ? Math.min(1, Math.max(0, part / whole)) : 0;
  return { long: share(sum.long, heat.longUsd), short: share(sum.short, heat.shortUsd) };
}

/** The two sides read as "the same" inside this band, so a 1.03 : 1 that the
 *  leverage assumption alone could move is not printed as a lean. */
export const RATIO_EVEN_BAND = 1.05;
/** Beyond this the exact multiple says nothing more than "one side dwarfs the
 *  other", and a four-digit figure would not fit the headline. */
export const RATIO_DISPLAY_CAP = 50;

/** The ratio of ESTIMATED LIQUIDATION notional, long side first, with the
 *  smaller side as 1: 700M against 100M is "7 : 1", 100 against 140 is
 *  "1 : 1.4". One decimal below 10, whole numbers from 10, "50+" past the
 *  cap. It is never a ratio of positions, traders or accounts — open longs
 *  and shorts are always equal — only of how much modelled notional on each
 *  side price has not yet reached. null when there is nothing to compare
 *  (both sides 0, or a side that is not a finite non-negative number); a
 *  single empty side is said in words instead of dividing by zero. */
export function liquidationRatio(
  heat: Pick<LiquidationHeat, "longUsd" | "shortUsd">
): { long: number; short: number; text: string; larger: "long" | "short" | "even" } | null {
  if (heat === null || typeof heat !== "object") return null;
  const { longUsd, shortUsd } = heat;
  if (typeof longUsd !== "number" || typeof shortUsd !== "number") return null;
  if (!Number.isFinite(longUsd) || !Number.isFinite(shortUsd) || longUsd < 0 || shortUsd < 0) return null;
  if (longUsd === 0 && shortUsd === 0) return null;
  if (shortUsd === 0) return { long: 1, short: 0, text: "all long", larger: "long" };
  if (longUsd === 0) return { long: 0, short: 1, text: "all short", larger: "short" };
  const raw = Math.max(longUsd, shortUsd) / Math.min(longUsd, shortUsd);
  if (!Number.isFinite(raw)) return null;
  if (raw < RATIO_EVEN_BAND) return { long: 1, short: 1, text: "1 : 1", larger: "even" };
  const larger = longUsd > shortUsd ? "long" : "short";
  let value: number;
  let shown: string;
  if (raw > RATIO_DISPLAY_CAP) {
    value = RATIO_DISPLAY_CAP;
    shown = `${RATIO_DISPLAY_CAP}+`;
  } else {
    const oneDp = Math.round(raw * 10) / 10;
    value = oneDp >= 10 ? Math.round(raw) : oneDp;
    shown = String(value); // 7 prints "7", 1.4 prints "1.4"
  }
  return larger === "long"
    ? { long: value, short: 1, text: `${shown} : 1`, larger }
    : { long: 1, short: value, text: `1 : ${shown}`, larger };
}

/** The same ratio as ONE plain sentence, for the small grey line under the
 *  two headline figures and for the liquidation signal in Signal metrics:
 *  "Long liquidations are 7 to 1, leaning short", "Short liquidations are 1.4
 *  to 1, leaning long". The LARGER side is named and the number always runs
 *  larger-to-smaller, so a reader never has to decode "1 to 1.4". "Long and
 *  short liquidations are even" inside RATIO_EVEN_BAND, "Liquidations are
 *  entirely long, leaning short" (and the short twin) when the other side is
 *  empty, "…are 50+ to 1, …" past RATIO_DISPLAY_CAP, null when there
 *  is nothing to compare (the card then prints nothing).
 *
 *  The lean is the contrarian one marketRead already reads (the founder's
 *  rule, the same one Fear and Greed follows): stacked LONG liquidations sit
 *  below price and a cascade through them runs DOWN, so a heavier long pool
 *  leans short; a heavier short pool leans long, the squeeze running into it.
 *  The words carry the rule so a trader does not have to know it.
 *
 *  Built on liquidationRatio and never on the raw totals, so the sentence
 *  cannot disagree with the figure every other part of the card reads. It
 *  must never round or cap on its own.
 *
 *  `printed` is the formatter the caller prints the two totals with, when the
 *  sentence sits beside them. The printed figures are coarser than the ratio
 *  ($1.24B and $1.16B both print "$1.2B"), and a sentence naming a larger
 *  side under two identical figures reads as a mistake. So when both totals
 *  print the same, the sentence says what the reader can see: "even" — or
 *  nothing when both print as zero, the same as two real zeros. This is the
 *  caller's rounding, never one of this helper's own; without `printed` the
 *  sentence is the ratio's alone. */
export const LIQUIDATION_EVEN_SENTENCE = "Long and short liquidations are even";
export function liquidationBiasSentence(
  heat: Pick<LiquidationHeat, "longUsd" | "shortUsd">,
  printed?: (n: number) => string,
): string | null {
  const r = liquidationRatio(heat);
  if (!r) return null;
  if (printed) {
    const longShown = printed(heat.longUsd);
    if (longShown === printed(heat.shortUsd)) return longShown === printed(0) ? null : LIQUIDATION_EVEN_SENTENCE;
  }
  if (r.larger === "even") return LIQUIDATION_EVEN_SENTENCE;
  // Contrarian: the heavier side's liquidations are the move's fuel the
  // other way (see above).
  const lean = r.larger === "long" ? "leaning short" : "leaning long";
  if (r.long === 0 || r.short === 0) return `Liquidations are entirely ${r.larger}, ${lean}`;
  const multiple = Math.max(r.long, r.short);
  // A lean that rounds to "1 to 1" would name a side beside a figure saying
  // there is none; the figure is the one a reader checks, so it reads even.
  if (multiple <= 1) return LIQUIDATION_EVEN_SENTENCE;
  // liquidationRatio marks its cap with "+" in the text; the number alone
  // cannot tell "exactly 50" from "past 50".
  // "50+" rather than "more than 50": the long form overflowed the narrowest
  // Signals card (254px of line) by a few pixels and cut off the side word.
  const amount = r.text.includes("+") ? `${multiple}+` : String(multiple);
  return `${r.larger === "long" ? "Long" : "Short"} liquidations are ${amount} to 1, ${lean}`;
}
