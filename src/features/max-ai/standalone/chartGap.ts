// THE GAP BETWEEN THE CANDLES AND WHAT IS DRAWN BESIDE THE PRICE AXIS (founder,
// 2026-12-07: "Pump.fun's chart stops short of the ... edge with a small gap
// so the bands have room; Sigma's runs flush into the sidebands"; the perps
// mockup's Round 11 has it: the candles stop 11 slots, 33px, short of the
// axis, and no candle is within reach of the side band at its own price).
// Two rules, both pure:
//   - the newest candle stops CHART_RIGHT_GAP_PX short of the price axis when
//     the chart is fitted to its candles (rightGapBars is that gap as the
//     chart library takes it: in bars);
//   - a side band is no longer than the room between the axis and the newest
//     candle in view that traded through its prices, less RAIL_CANDLE_GAP
//     (railRoom), so a band never lies on a candle.

/** The fitted chart's gap between its newest candle and the price axis. */
export const CHART_RIGHT_GAP_PX = 33;
/** The gap kept between a candle and the side band at its price (the
 *  mockup's). */
export const RAIL_CANDLE_GAP = 29;

// THE SIDE BANDS, as the perps mockup and Pump.fun draw them (founder,
// 2026-12-07, with Pump.fun's screenshot: "the thin horizontal bands"): a
// strip of thin grey bars beside the price axis, one for each row of prices,
// as long as that row's liquidation levels are large. The mockup's numbers:
// the strip is 150px wide, a bar is at most 140px, there is a row for every
// 110th of the plot's height (about 5px) and a bar is a pixel short of its
// row, in #4b524b.
export const RAIL_STRIP_W = 150;
export const RAIL_BAR_MAX = 140;
export const RAIL_ROWS = 110;
export const RAIL_COLOR = "#4b524b";
/** The band under the pointer, in its side's colour (the mockup's
 *  `.liq.long:hover`, `.liq.short:hover`): rose where longs are liquidated,
 *  green where shorts are; a level with no side reads light grey. */
export const RAIL_LIT = { long: "#fb7185", short: "#4ade80", none: "#8b938b" } as const;
/** The card beside the band under the pointer (the mockup's `.liq-card`):
 *  238 wide, the last 10 of it the air between the card and the strip. */
export const RAIL_CARD_W = 238;
export const RAIL_CARD_GAP = 10;

/** One liquidation level: a price, the notional standing there, and whose
 *  it is when the data says: "long" = longs are liquidated there (below the
 *  price), "short" = shorts (above it). */
export interface RailLevel {
  price: number;
  usd: number;
  side?: "long" | "short";
}

/** One row of the strip: which row from the top, what stands in it, the
 *  prices of the levels it holds (for the room beside the candles), and how
 *  much of it is each side's (a level with no side is in neither). */
export interface RailRow {
  index: number;
  usd: number;
  low: number;
  high: number;
  longUsd: number;
  shortUsd: number;
}

/** The levels gathered into the strip's rows by where the chart draws them:
 *  a level at y falls in row floor(y / pitch). Levels off the plot are left
 *  out. Rows in order from the top; none without a level. */
export function railRows(
  levels: readonly RailLevel[] | null | undefined,
  priceToY: (price: number) => number | null,
  height: number,
  rows: number = RAIL_ROWS
): RailRow[] {
  if (!levels || !(height > 0) || !(rows > 0)) return [];
  const pitch = height / rows;
  const by = new Map<number, RailRow>();
  for (const l of levels) {
    if (!(l.usd > 0) || !(l.price > 0)) continue;
    const y = priceToY(l.price);
    if (y == null || !Number.isFinite(y) || y < 0 || y >= height) continue;
    const index = Math.floor(y / pitch);
    const longUsd = l.side === "long" ? l.usd : 0;
    const shortUsd = l.side === "short" ? l.usd : 0;
    const row = by.get(index);
    if (row) {
      row.usd += l.usd;
      row.low = Math.min(row.low, l.price);
      row.high = Math.max(row.high, l.price);
      row.longUsd += longUsd;
      row.shortUsd += shortUsd;
    } else by.set(index, { index, usd: l.usd, low: l.price, high: l.price, longUsd, shortUsd });
  }
  return [...by.values()].sort((a, b) => a.index - b.index);
}

// POINTING AT A SIDE BAND (founder, 2026-12-07: "hovering a sideband should
// show the info bubble ... Fix the hover hit target on each sideband line";
// the perps mockup's `.liq` rows and its `.liq-card`, which is Pump.fun's
// card). The target is the band's ROW, across the whole strip, not the bar
// alone: a bar can be three pixels long and a pixel thick. A row with no
// level in it has no card of its own, so the pointer there takes the band
// next to it, if one is within RAIL_HOVER_REACH rows; with none that near,
// nothing is shown.
export const RAIL_HOVER_REACH = 1;

/** The row under the pointer: `x`, `y` in the plot's own pixels, the plot
 *  `width` by `height`, the strip `strip` wide at its right edge. Null off
 *  the strip, and where no band is within reach. Between two bands as near,
 *  the one the pointer is closer to (the upper one on a tie). */
export function railRowAt(
  rows: readonly RailRow[],
  x: number,
  y: number,
  width: number,
  height: number,
  strip: number,
  count: number = RAIL_ROWS,
  reach: number = RAIL_HOVER_REACH
): RailRow | null {
  if (!(height > 0) || !(count > 0) || !(strip > 0)) return null;
  if (!(x >= width - strip && x < width && y >= 0 && y < height)) return null;
  const pitch = height / count;
  const at = Math.floor(y / pitch);
  let best: RailRow | null = null;
  let bestGap = Infinity;
  for (const row of rows) {
    const rows = Math.abs(row.index - at);
    if (rows > reach) continue;
    // How far the pointer is from the row's middle: the row it is in wins
    // over a neighbour, and of two neighbours the nearer one.
    const gap = rows === 0 ? 0 : Math.abs((row.index + 0.5) * pitch - y);
    if (gap < bestGap) {
      best = row;
      bestGap = gap;
    }
  }
  return best;
}

/** Whose levels a row holds: the side with more in it; null when the data
 *  gave no side at all. A row is one side's in all but the row the price
 *  itself is in (longs' levels are below the price, shorts' above it). */
export function railRowSide(row: Pick<RailRow, "longUsd" | "shortUsd">): "long" | "short" | null {
  if (!(row.longUsd > 0) && !(row.shortUsd > 0)) return null;
  return row.longUsd >= row.shortUsd ? "long" : "short";
}

/** What the card prints for a row: its side's own notional, so the figure is
 *  exactly what the side's name beside it says; the whole row's when the
 *  data gave no side. */
export function railRowUsd(row: Pick<RailRow, "usd" | "longUsd" | "shortUsd">): number {
  const side = railRowSide(row);
  return side === "long" ? row.longUsd : side === "short" ? row.shortUsd : row.usd;
}

/** The mockup's "Cumulative longs" / "Cumulative shorts", "of the bars
 *  shown": that side's notional from the price out to this row, this row
 *  included. Longs' levels run downward from the price, so it is every row at
 *  this row's prices or above; shorts' run upward, so every row at or below.
 *  By price, not by row number: an inverted scale draws them the other way
 *  up. Rows off the plot are not in `rows`, so they are not counted. */
export function railCumulative(rows: readonly RailRow[], row: RailRow, side: "long" | "short"): number {
  let sum = 0;
  for (const r of rows) {
    if (side === "long" ? r.low >= row.low : r.high <= row.high) sum += side === "long" ? r.longUsd : r.shortUsd;
  }
  return sum;
}

/** The prices a row covers on screen, low first: what the chart puts at the
 *  row's two edges. Every level in the row is between them, so this is the
 *  range its figure stands in. Where the chart cannot say (no `yToPrice`,
 *  no scale yet), the prices of the levels the row holds. */
export function railRowPrices(
  row: Pick<RailRow, "index" | "low" | "high">,
  height: number,
  yToPrice: ((y: number) => number | null) | null | undefined,
  count: number = RAIL_ROWS
): { low: number; high: number } {
  if (yToPrice && height > 0 && count > 0) {
    const pitch = height / count;
    const a = yToPrice(row.index * pitch);
    const b = yToPrice((row.index + 1) * pitch);
    if (a != null && b != null && Number.isFinite(a) && Number.isFinite(b) && a > 0 && b > 0) {
      return { low: Math.min(a, b), high: Math.max(a, b) };
    }
  }
  return { low: row.low, high: row.high };
}

/** A row's bar: as long as the row is large beside the largest in view,
 *  whole pixels, at most RAIL_BAR_MAX. */
export function railBarWidth(usd: number, largest: number, max: number = RAIL_BAR_MAX): number {
  if (!(usd > 0) || !(largest > 0)) return 0;
  return Math.min(max, Math.floor((max * usd) / largest));
}
/** A price on the card, as the chart's liquidation labels print an edge
 *  (LiquidationUnderlay's): whole dollars from 1,000 up, cents below, four
 *  figures under a dollar. `fine`: two more places, for a row so thin that
 *  both of its ends would otherwise read the same. */
function railPrice(p: number, fine: boolean): string {
  if (p >= 1_000) {
    const places = fine ? 2 : 0;
    return "$" + p.toLocaleString("en-US", { minimumFractionDigits: places, maximumFractionDigits: places });
  }
  if (p >= 1) return "$" + p.toFixed(fine ? 4 : 2);
  return "$" + p.toPrecision(fine ? 6 : 4);
}

/** "$42,645 – $42,688": the prices a row covers, as the card prints them. */
export function railPriceRange(low: number, high: number): string {
  const fine = low !== high && railPrice(low, false) === railPrice(high, false);
  return railPrice(low, fine) + " – " + railPrice(high, fine);
}

/** The gap in bars before the plot's width is known. */
const FALLBACK_BARS = 11;

/** CHART_RIGHT_GAP_PX as a count of bars, for a chart about to be fitted to
 *  `bars` candles on a plot `plotWidth` px wide: fitted, each bar is
 *  plotWidth / (bars + gap), so the gap that comes out at `px` wide is
 *  px * bars / (plotWidth - px). */
export function rightGapBars(bars: number, plotWidth: number | null, px: number = CHART_RIGHT_GAP_PX): number {
  if (!(bars > 0) || plotWidth == null || !(plotWidth > 2 * px)) return FALLBACK_BARS;
  return (px * bars) / (plotWidth - px);
}

export interface RailCandle {
  time: number;
  high: number;
  low: number;
}

/** The room a side band has: from the plot's right edge back to the newest
 *  candle in view that traded anywhere in `low`..`high`, less half a candle
 *  and `gap` (RAIL_CANDLE_GAP, or that at the factor the page is drawn at). Null when no candle in view trades there: the band
 *  keeps its own length. Candles are oldest first; `timeToX` answers null for
 *  a time the chart has no place for. */
export function railRoom(
  candles: readonly RailCandle[] | null | undefined,
  low: number,
  high: number,
  timeToX: (time: number) => number | null,
  plotWidth: number,
  halfCandle = 0,
  gap: number = RAIL_CANDLE_GAP
): number | null {
  if (!candles || candles.length === 0 || !(plotWidth > 0)) return null;
  for (let i = candles.length - 1; i >= 0; i -= 1) {
    const c = candles[i];
    if (c.low > high || c.high < low) continue;
    const x = timeToX(c.time);
    // Not on the time scale, or right of the plot (the reader has panned back).
    if (x == null || !Number.isFinite(x) || x > plotWidth) continue;
    // Left of the plot: every older candle is further left still.
    if (x < 0) return null;
    return Math.max(0, plotWidth - x - halfCandle - gap);
  }
  return null;
}

/** Half the distance between the last two candles on screen: half a bar's
 *  slot. 0 when it cannot be told. */
export function halfCandleSlot(candles: readonly RailCandle[] | null | undefined, timeToX: (time: number) => number | null): number {
  if (!candles || candles.length < 2) return 0;
  const a = timeToX(candles[candles.length - 1].time);
  const b = timeToX(candles[candles.length - 2].time);
  if (a == null || b == null || !Number.isFinite(a) || !Number.isFinite(b)) return 0;
  return Math.abs(a - b) / 2;
}
