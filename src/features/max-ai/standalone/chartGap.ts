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

/** One liquidation level: a price and the notional standing there. */
export interface RailLevel {
  price: number;
  usd: number;
}

/** One row of the strip: which row from the top, what stands in it, and the
 *  prices of the levels it holds (for the room beside the candles). */
export interface RailRow {
  index: number;
  usd: number;
  low: number;
  high: number;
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
    const row = by.get(index);
    if (row) {
      row.usd += l.usd;
      row.low = Math.min(row.low, l.price);
      row.high = Math.max(row.high, l.price);
    } else by.set(index, { index, usd: l.usd, low: l.price, high: l.price });
  }
  return [...by.values()].sort((a, b) => a.index - b.index);
}

/** A row's bar: as long as the row is large beside the largest in view,
 *  whole pixels, at most RAIL_BAR_MAX. */
export function railBarWidth(usd: number, largest: number, max: number = RAIL_BAR_MAX): number {
  if (!(usd > 0) || !(largest > 0)) return 0;
  return Math.min(max, Math.floor((max * usd) / largest));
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
 *  and RAIL_CANDLE_GAP. Null when no candle in view trades there: the band
 *  keeps its own length. Candles are oldest first; `timeToX` answers null for
 *  a time the chart has no place for. */
export function railRoom(
  candles: readonly RailCandle[] | null | undefined,
  low: number,
  high: number,
  timeToX: (time: number) => number | null,
  plotWidth: number,
  halfCandle = 0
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
    return Math.max(0, plotWidth - x - halfCandle - RAIL_CANDLE_GAP);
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
