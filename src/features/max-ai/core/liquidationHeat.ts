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
import type { LiqRange, LiquidationHeat } from "./analysisTypes";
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
    `Assumed leverage mix, not published by Hyperliquid: ${mixLine} of open interest. For this market that is ${resolvedLine}.`,
    `Liquidation prices use Hyperliquid's published formula for an isolated position, with maintenance margin at half the initial margin of the ${fmtLev(m.tier0Max)} tier.`,
    `A level is drawn from the candle that implies it and removed once a later candle's price reached it: an estimated ${fmtShare(reached.long / oi)} of modelled longs and ${fmtShare(reached.short / oi)} of modelled shorts were reached inside the range and are not in the two totals.`,
    ...(m.noLevelUsd.long > 0 || m.noLevelUsd.short > 0
      ? [
          `Positions modelled without a liquidation price are left out: an estimated ${fmtShare(m.noLevelUsd.long / oi)} of modelled longs and ${fmtShare(m.noLevelUsd.short / oi)} of modelled shorts.`,
        ]
      : []),
    `The picture covers prices from ${fmtPad(1 - m.gridLow / m.low)} below the range's lowest low to ${fmtPad(m.gridHigh / m.high - 1)} above its highest high: at least ${Math.round(HEAT_GRID_PAD * 100)}% each way, and wide enough to hold the nearest modelled level (${fmtLev(m.mix[0].leverage)}) on each side. Levels further out are counted in the two totals but not drawn: an estimated ${fmtShare(total > 0 ? offGrid / total : 0)} of the modelled notional.`,
    `Cross-margin accounts are liquidated on whole-account equity, not per position, so the estimate overstates levels close to price.`,
    `Hyperliquid publishes no liquidation feed and no long/short ratio. This is a model, not real positions.`,
  ];

  return {
    estimated: true,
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
 *  do, never "will". */
export function describeLiquidationHeat(heat: LiquidationHeat): string {
  if (heat.longUsd <= 0 && heat.shortUsd <= 0) return "No estimated liquidations standing in this range";
  if (heat.heavier === "long") return "Larger estimated liquidation pool is below price";
  if (heat.heavier === "short") return "Larger estimated liquidation pool is above price";
  return "Estimated liquidation pools are roughly balanced";
}
