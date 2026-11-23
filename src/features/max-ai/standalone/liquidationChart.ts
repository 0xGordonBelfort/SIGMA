// Pure helpers for the chart's Liquidations layer, apart from the component so
// the self-check (liquidationChart.check.ts) can run them without React:
//  - placing an outside source's clusters onto the chart's own price axis;
//  - writing a cluster's size in its own unit ("$" only for US dollars).
//
// Nothing here invents a figure or converts one unit into another: an
// intensity stays an intensity, printed without a currency sign.
import { LIQ_EXCHANGES, type HeatCluster, type LiqExchange } from "../core/analysisTypes";
import type { TimeSpan } from "../types";

/** What a cluster's `usd`-named figures really are. "usd" = US dollars (Sigma's
 *  estimate); "intensity" = an outside model's output that is not a dollar
 *  amount (CoinGlass's heatmap) and is never printed with "$". */
export type LiqSizeUnit = "usd" | "intensity";

const finite = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);

/** Places clusters read on one market's prices (CoinGlass: the real market)
 *  onto another market's price axis (the chart: the test network) at the SAME
 *  PERCENT DISTANCE FROM THE MARK: chartPrice = price × (chartMark / realMark).
 *
 *  `realMark` must be the mark the clusters were sided against (CoinGlass's
 *  map: the newest close in its own reply, `heat.markPx`), and `chartMark`
 *  the mark the chart's bands are sided against (Sigma's estimate's mark, or
 *  the market's). Neither is ever guessed: a missing or non-positive mark
 *  returns null and the caller keeps the estimate.
 *
 *  SIDES are kept. A standing long cluster is below the mark and a standing
 *  short above it; the ratio keeps that, and the edges are then held to the
 *  chart mark so floating-point dust can never put a long band above price
 *  (or a short one below). A standing cluster wholly on the wrong side after
 *  that is dropped, never drawn. Sizes are not touched.
 *
 *  The rescaled edges only PLACE the band; they are not a price anyone
 *  quoted. Each placed cluster keeps the source's own edges as `quoteLow` /
 *  `quoteHigh`, and those are what the popover and the label print. */
export function rescaleClustersToChart<T extends HeatCluster>(
  clusters: readonly T[] | null | undefined,
  realMark: number,
  chartMark: number
): (T & QuotedEdges)[] | null {
  if (!clusters || !finite(realMark) || !finite(chartMark) || realMark <= 0 || chartMark <= 0) return null;
  const k = chartMark / realMark;
  if (!finite(k) || k <= 0) return null;
  const out: (T & QuotedEdges)[] = [];
  for (const c of clusters) {
    if (c == null || !finite(c.price) || !finite(c.low) || !finite(c.high)) continue;
    let low = c.low * k;
    let high = c.high * k;
    let price = c.price * k;
    if (c.standing) {
      if (c.side === "long") {
        if (low >= chartMark) continue;
        high = Math.min(high, chartMark);
      } else {
        if (high <= chartMark) continue;
        low = Math.max(low, chartMark);
      }
      price = Math.min(high, Math.max(low, price));
    }
    out.push({
      ...c,
      price,
      low,
      high,
      distancePct: ((price - chartMark) / chartMark) * 100,
      // The source's own edges, as it sent them (not clamped, not scaled).
      quoteLow: c.low,
      quoteHigh: c.high,
    });
  }
  return out;
}

/** The edges a band's price is QUOTED at, when they are not the edges it is
 *  drawn at: an outside map placed on the chart's axis keeps its own. */
export interface QuotedEdges {
  quoteLow?: number;
  quoteHigh?: number;
}

/** How far the chart's mark may move before the mark that outside clusters
 *  are placed against follows it — the estimate's own MARK_DRIFT
 *  (useLiquidationHeat), so the bands move with the mark no more often than
 *  the estimate's do, and are not rebuilt on every poll of the market. */
export const CHART_MARK_DRIFT = 0.0005;

/** The mark to place against: `held` until `live` has drifted more than
 *  CHART_MARK_DRIFT from it (or `held` is not a price yet). A `live` that is
 *  not a price keeps `held`. */
export function holdChartMark(held: number, live: number): number {
  if (!finite(live) || live <= 0) return held;
  if (!finite(held) || held <= 0) return live;
  return Math.abs(live - held) > held * CHART_MARK_DRIFT ? live : held;
}

/** Which clusters the chart draws, and whose they are. An outside map is
 *  used when it has something standing once placed on the chart's axis (as
 *  is when its network IS the chart's; rescaled by the marks otherwise);
 *  anything else — no outside map, marks missing, nothing standing — is
 *  Sigma's own model (`outside: false`). */
export function chooseChartClusters(input: {
  outside: {
    clusters: readonly HeatCluster[];
    markPx: number;
    network: "mainnet" | "testnet";
    /** The map's time × price grid, when it carries one (placeHeatGrid). */
    grid?: HeatGridSource | null;
  } | null;
  chartNetwork: "mainnet" | "testnet";
  chartMark: number;
  estimate: readonly HeatCluster[] | null | undefined;
}): { clusters: readonly HeatCluster[] | null; outside: boolean; unit: LiqSizeUnit; grid: ChartHeatGrid | null } {
  const { outside, chartNetwork, chartMark, estimate } = input;
  if (outside !== null) {
    const same = outside.network === chartNetwork;
    const placed = same ? outside.clusters : rescaleClustersToChart(outside.clusters, outside.markPx, chartMark);
    if (placed && placed.some((c) => c.standing)) {
      // The grid rides with the outside clusters only: Sigma's estimate keeps
      // its full-width bands exactly as before.
      const grid = placeHeatGrid(outside.grid, outside.markPx, chartMark, same);
      return { clusters: placed, outside: true, unit: "intensity", grid };
    }
  }
  return { clusters: estimate ?? null, outside: false, unit: "usd", grid: null };
}

/** "$774K", "$1.2M", "$3.4B": whole thousands, one decimal from a million up.
 *  A figure that rounds up to the next unit is written in that unit ("$1.0M",
 *  never "$1000K"; "$1K", never "$1000"). */
export function compactUsd(usd: number): string {
  if (!Number.isFinite(usd) || usd < 0) return "—";
  if (usd >= 999_950_000) return `$${(usd / 1e9).toFixed(1)}B`;
  if (usd >= 999_500) return `$${(usd / 1e6).toFixed(1)}M`;
  if (usd >= 999.5) return `$${Math.round(usd / 1e3)}K`;
  return `$${Math.round(usd)}`;
}

/** The full figure to the dollar, with thousands separators; "—" for a side
 *  the data does not report. */
export function exactUsd(usd: number | null): string {
  return usd === null ? "—" : `$${Math.round(usd).toLocaleString("en-US")}`;
}

/** compactUsd in the figure's own unit: the same digits, and no "$" for an
 *  intensity (the Signals card's own rule: formatIntensity there). */
export const compactSize = (v: number, unit: LiqSizeUnit): string =>
  unit === "usd" ? compactUsd(v) : compactUsd(v).replace("$", "");

/** exactUsd in the figure's own unit. */
export const exactSize = (v: number | null, unit: LiqSizeUnit): string =>
  unit === "usd" ? exactUsd(v) : exactUsd(v).replace("$", "");

/** "$774K longs" for a figure in US dollars; "774K longs" for an outside
 *  model's intensity. No "est." on the heatmap (founder, 2026-11-23). */
export function liquidationLabelText(size: number, dominant: "long" | "short", unit: LiqSizeUnit = "usd"): string {
  return `${compactSize(size, unit)} ${dominant === "long" ? "longs" : "shorts"}`;
}

// ── The heatmap's colour (founder, 2026-11-23) ─────────────────────────────
// Blue to yellow-green, never green and red: those are the candles' colours
// and the bands must not be read as candles. BRIGHTER = MORE LEVERAGE: the
// ramp runs from a deep navy for the smallest standing cluster through blue
// and sky blue to a yellow-green for the largest, each step lighter than the one
// before, so brightness alone ranks the levels.
export const HEAT_STOPS: readonly (readonly [number, number, number])[] = [
  [30, 42, 120], // deep navy
  [37, 99, 235], // blue
  [80, 170, 230], // sky blue (not teal: teal-to-yellow passes through a
  // mint that reads as the candles' green)
  [206, 222, 90], // yellow-green
];

/** The ramp's colour at `t` (0 = least leverage, 1 = most), as "rgb(r, g, b)".
 *  Out-of-range and non-finite `t` are held to the ends. */
export function heatColor(t: number): string {
  const x = Number.isFinite(t) ? Math.min(1, Math.max(0, t)) : 0;
  const seg = HEAT_STOPS.length - 1;
  const i = Math.min(seg - 1, Math.floor(x * seg));
  const f = x * seg - i;
  const a = HEAT_STOPS[i];
  const b = HEAT_STOPS[i + 1];
  const c = (k: number) => Math.round(a[k] + (b[k] - a[k]) * f);
  return `rgb(${c(0)}, ${c(1)}, ${c(2)})`;
}

/** The ramp as a CSS gradient, left = least, right = most. */
export const HEAT_GRADIENT = `linear-gradient(90deg, ${HEAT_STOPS.map((s) => `rgb(${s.join(", ")})`).join(", ")})`;

// ── Hover-only labels (founder, 2026-11-23) ────────────────────────────────
/** A band's on-screen rows (plot pixels, `bottom` exclusive) and its size, as
 *  the measuring pass found them. */
export interface LiqHoverRow {
  id: string;
  top: number;
  bottom: number;
  size: number;
}
/** A placed label's (or strip's) box, in the same plot pixels. */
export interface LiqHoverBox {
  id: string;
  x: number;
  y: number;
  w: number;
  h: number;
}

const inBox = (b: LiqHoverBox, x: number, y: number) => x >= b.x && x < b.x + b.w && y >= b.y && y < b.y + b.h;

/** Which band's label a pointer at (x, y) on the plot shows while the labels
 *  are not pinned; null for none.
 *   1. Off the plot (or no position): none.
 *   2. Inside the box of the label already shown (`current`): that one, so a
 *      label nudged a few pixels off its band can still be reached and pressed.
 *   3. Inside a band's rows: that band; where bands overlap, the larger one
 *      (then the tighter one, then the first given).
 *   4. Inside any label's or strip's box: that band (the larger if several).
 *  The gap between two bands shows nothing. */
export function hoveredLiquidationBand(input: {
  rows: readonly LiqHoverRow[];
  boxes: readonly LiqHoverBox[];
  x: number;
  y: number;
  width: number;
  height: number;
  current?: string | null;
}): string | null {
  const { rows, boxes, x, y, width, height, current = null } = input;
  if (!finite(x) || !finite(y) || x < 0 || y < 0 || x >= width || y >= height) return null;
  if (current !== null) {
    const box = boxes.find((b) => b.id === current);
    if (box && inBox(box, x, y)) return current;
  }
  let best: LiqHoverRow | null = null;
  for (const r of rows) {
    if (!(y >= r.top && y < r.bottom)) continue;
    if (
      best === null ||
      r.size > best.size ||
      (r.size === best.size && r.bottom - r.top < best.bottom - best.top)
    )
      best = r;
  }
  if (best) return best.id;
  const sizeOf = new Map(rows.map((r) => [r.id, r.size]));
  let hit: LiqHoverBox | null = null;
  for (const b of boxes) {
    if (!inBox(b, x, y)) continue;
    if (hit === null || (sizeOf.get(b.id) ?? 0) > (sizeOf.get(hit.id) ?? 0)) hit = b;
  }
  return hit ? hit.id : null;
}

/** The chart chip's exchange cycler: the exchange `step` places from
 *  `current` in the picker's own order (LIQ_EXCHANGES), wrapping both ways —
 *  +1 after the last is All again, -1 before All is the last. An unknown
 *  current starts from All. */
export function cycleExchange(current: LiqExchange, step: 1 | -1): LiqExchange {
  const n = LIQ_EXCHANGES.length;
  const at = Math.max(0, LIQ_EXCHANGES.findIndex((e) => e.id === current));
  return LIQ_EXCHANGES[(at + step + n) % n].id;
}

// ── An outside heatmap across TIME (founder, 2026-11-23) ───────────────────
// When the chart's liquidations are an outside map (CoinGlass), it is drawn
// the way CoinMarketCap draws one: cells across time AND price, each spanning
// its column's time × its row's price band, coloured on the same heat ramp,
// low opacity, under the candles. Sigma's estimate has no time axis and keeps
// the full-width bands.

/** An outside map's grid, placed on the chart's price axis. */
export interface ChartHeatGrid {
  /** Column start times, unix seconds, ascending; column c ends where c + 1
   *  starts, the last at `timeEnd`. */
  times: readonly number[];
  timeEnd: number;
  /** Row centres on the CHART's price axis, ascending, and one row's height. */
  prices: readonly number[];
  rowStep: number;
  /** Row-major: cells[row * times.length + col]. */
  cells: readonly number[];
  /** The largest cell: the top of the ramp. */
  max: number;
}

/** What an outside map's reply carries for its grid (LiquidationHeat's own
 *  fields), checked here rather than trusted: it arrives as JSON. */
export interface HeatGridSource {
  times?: unknown;
  timeEnd?: unknown;
  prices?: unknown;
  rowStep?: unknown;
  cells?: unknown;
  maxUsd?: unknown;
}

/** The grid on the chart's price axis — prices × (chartMark / realMark), the
 *  same placement as rescaleClustersToChart, or as sent when the map's
 *  network IS the chart's — or null when any part of it is not a usable grid
 *  (wrong lengths, unordered times, no end, nothing above zero). Never a
 *  repaired or guessed grid: null means the bands are drawn instead. */
export function placeHeatGrid(
  src: HeatGridSource | null | undefined,
  realMark: number,
  chartMark: number,
  sameNetwork: boolean
): ChartHeatGrid | null {
  if (!src) return null;
  const { times, timeEnd, prices, rowStep, cells, maxUsd } = src;
  if (!Array.isArray(times) || !Array.isArray(prices) || !Array.isArray(cells)) return null;
  const cols = times.length;
  const rows = prices.length;
  if (cols === 0 || rows === 0 || cells.length !== cols * rows) return null;
  if (!times.every((t, i) => finite(t) && t > 0 && (i === 0 || t > (times[i - 1] as number)))) return null;
  if (!finite(timeEnd) || timeEnd <= (times[cols - 1] as number)) return null;
  if (!prices.every((p) => finite(p) && p > 0) || !finite(rowStep) || rowStep <= 0) return null;
  if (!cells.every((v) => finite(v) && v >= 0)) return null;
  if (!finite(maxUsd) || maxUsd <= 0) return null;
  let k = 1;
  if (!sameNetwork) {
    if (!finite(realMark) || !finite(chartMark) || realMark <= 0 || chartMark <= 0) return null;
    k = chartMark / realMark;
  }
  return {
    times: times as number[],
    timeEnd,
    prices: (prices as number[]).map((p) => p * k),
    rowStep: rowStep * k,
    cells: cells as number[],
    max: maxUsd,
  };
}

/** Faintest and strongest cell. The strongest is the bands' own strongest, so
 *  a candle over the hottest cell reads as its own colour; the faintest is
 *  fainter than a band's, because a grid has many more cells than a chart has
 *  bands and a floor of 0.14 everywhere would wash the plot out. */
export const CELL_MIN_OPACITY = 0.06;
export const CELL_MAX_OPACITY = 0.34;

/** The least width, in px on the chart's own time axis, the grid must cover
 *  to be drawn as cells. Under it (a 24 h map on a daily or weekly chart
 *  fills a bar or two) the chart keeps the full-width bands. */
export const MIN_GRID_PX = 40;

/** Whether the grid is drawn as cells on this chart: its span on the chart's
 *  time axis — from its first column (or the chart's first bar, if later) to
 *  its newest column's end — is placeable and at least `minPx` wide. The
 *  newest column must be placeable: it is the standing map the labels
 *  describe, and cells without it would show levels that are not there now.
 *  Measured on the chart's axis, not clipped to the plot: a pan that moves
 *  the grid off screen does not flip the picture back to bands. */
export function heatGridFits(grid: ChartHeatGrid, span: TimeSpan, minPx = MIN_GRID_PX): boolean {
  const cols = grid.times.length;
  if (cols === 0) return false;
  const start = Math.max(grid.times[0], span.from);
  const end = grid.timeEnd;
  if (!(end > start) || end > span.to) return false;
  const a = span.toX(start);
  const b = span.toX(end);
  return a !== null && b !== null && Math.abs(b - a) >= minPx;
}

/** One cell to paint, in plot pixels (whole pixels, so neighbours abut). */
export interface HeatCellRect {
  x: number;
  y: number;
  w: number;
  h: number;
  /** On the ramp: value / the grid's largest (0..1]. */
  heat: number;
  opacity: number;
}

/** The cells to paint: each non-zero cell whose column the chart has time for
 *  (clipped to the chart's span — a column wholly outside it is not drawn and
 *  no time is invented for it) and that is inside the plot. A cell narrower or
 *  shorter than a pixel is still one pixel. */
export function heatGridRects(
  grid: ChartHeatGrid,
  span: TimeSpan,
  priceToY: (price: number) => number | null,
  width: number,
  height: number
): HeatCellRect[] {
  const out: HeatCellRect[] = [];
  const cols = grid.times.length;
  const rows = grid.prices.length;
  if (!(width > 0) || !(height > 0)) return out;
  // Column edges in px, once each.
  const xs: ({ x0: number; x1: number } | null)[] = [];
  for (let c = 0; c < cols; c += 1) {
    const s = Math.max(grid.times[c], span.from);
    const e = Math.min(c + 1 < cols ? grid.times[c + 1] : grid.timeEnd, span.to);
    const a = s < e ? span.toX(s) : null;
    const b = s < e ? span.toX(e) : null;
    if (a === null || b === null) {
      xs.push(null);
      continue;
    }
    let x0 = Math.round(Math.max(0, Math.min(a, b)));
    let x1 = Math.round(Math.min(width, Math.max(a, b)));
    if (Math.max(a, b) <= 0 || Math.min(a, b) >= width) {
      xs.push(null);
      continue;
    }
    if (x1 <= x0) {
      x1 = x0 + 1;
      if (x1 > width) {
        x0 = width - 1;
        x1 = width;
      }
    }
    xs.push({ x0, x1 });
  }
  for (let r = 0; r < rows; r += 1) {
    const a = priceToY(grid.prices[r] + grid.rowStep / 2);
    const b = priceToY(grid.prices[r] - grid.rowStep / 2);
    if (a == null || b == null || !finite(a) || !finite(b)) continue;
    const top = Math.min(a, b);
    const bottom = Math.max(a, b);
    if (bottom <= 0 || top >= height) continue;
    let y0 = Math.round(Math.max(0, top));
    let y1 = Math.round(Math.min(height, bottom));
    if (y1 <= y0) {
      y1 = y0 + 1;
      if (y1 > height) {
        y0 = height - 1;
        y1 = height;
      }
    }
    for (let c = 0; c < cols; c += 1) {
      const col = xs[c];
      const v = grid.cells[r * cols + c];
      if (col === null || !(v > 0)) continue;
      const heat = Math.min(1, v / grid.max);
      out.push({
        x: col.x0,
        y: y0,
        w: col.x1 - col.x0,
        h: y1 - y0,
        heat,
        opacity: CELL_MIN_OPACITY + heat * (CELL_MAX_OPACITY - CELL_MIN_OPACITY),
      });
    }
  }
  return out;
}
