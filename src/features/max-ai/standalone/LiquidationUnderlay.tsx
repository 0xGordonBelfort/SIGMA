"use client";
// The Liquidations chart layer — the liquidation heatmap: the clusters as
// faint horizontal bands UNDER the candles, each across its cluster's price
// range and the whole width of the plot, coloured on one blue-to-yellow-green
// ramp by size (founder, 2026-11-23: brighter zones hold more leverage; never
// green and red, which are the candles'), and, OVER the candles, one small
// label per band that says how much is there and which side.
//
// THE OUTSIDE MAP ACROSS TIME (founder, 2026-11-23): when the clusters are an
// outside heatmap's and it carries its grid (`grid`), the layer under the
// candles is that grid instead — one cell per column × row, each spanning its
// column's time and its row's price band, on the same ramp (brighter = more),
// painted on one canvas in the same measuring pass and following pan and zoom
// the same way. Columns the chart has no time for are not drawn. The bands are
// still laid out (invisible) so the hover rows, labels, strips and popover
// work exactly as before. Sigma's estimate has no grid and keeps the bands.
//
// Two layers, one component, one measuring pass:
//  - The BANDS are a DOM layer that MaxChart lays BEFORE the chart's canvases
//    in the price pane, inside a box MaxChart keeps at the plot's size. The
//    chart's background is transparent, so everything the chart paints is
//    drawn over them. Under the canvases they can take no pointer input, and
//    pointer-events is off as well: the crosshair, the chart drag, the axis
//    drag and the fill-dot hovers work exactly as with the layer off.
//  - The LABELS (and the popover a label opens) are portalled into the same
//    price pane AFTER the canvases, so they can be read and pressed. Only the
//    label is a target. They sit under the fill dots and order rings in
//    z-order, so a dot a label overlaps still gets its own hover and click.
//    A band whose label has no room (a larger neighbour took the row) keeps
//    the same button, drawn as a short strip at the plot's left edge on the
//    band's own row: every band in view can be opened, with pointer or keys.
//  - HOVER-ONLY unless pinned (founder, 2026-11-23): every label and strip is
//    placed as before, but while the labels are not pinned (the pin chip on
//    the corner row, liquidationLabelPin.ts) only the band under the pointer
//    shows its label (or strip), plus the band whose popover is open. The
//    pointer is read from the pane's own passive pointermove, at most once a
//    frame, and applied to the label elements directly: no React state per
//    mouse move. Pinned is the old behaviour exactly.
//
//  - THE SIDE BANDS' CARD (founder, 2026-12-07: "hovering a sideband should
//    show the info bubble ... Fix the hover hit target on each sideband
//    line"; the perps mockup's `.liq-card`, which is Pump.fun's): the strip is
//    a canvas under the candles and can take no pointer, so the band under
//    the pointer is found from the same pointer the labels read (chartGap's
//    railRowAt: the band's row across the whole strip, not the bar alone).
//    That band is repainted in its side's colour and a card beside the strip
//    says its prices, its size, whose liquidations they are and that side's
//    total from the price out to it. The card is portalled after the
//    canvases like the labels, takes no pointer, and is filled and placed on
//    its elements: no React state per band. It names no trader count: the
//    levels are Sigma's model of the market's open interest, which has none.
//
// This file must never: invent a band or a figure (it draws the clusters it is
// handed; a side the data does not report is "—", never 0), draw a cluster
// price has already swept, print a sentence (labels, figures and field names
// only), hold a position in React state (bands and labels are re-measured in
// frames that run only while the price scale may be moving), or compute a
// cluster itself (core/liquidationHeat.ts and the liquidation source do that).
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { ChartAdapter } from "../types";
import type { HeatCluster, LiqExchange, LiqRange } from "../core/analysisTypes";
import { liquidationTimeframeLabel } from "./LiquidationTools";
import {
  compactUsd,
  exactSize,
  heatColor,
  heatGridFits,
  heatGridRects,
  hoveredLiquidationBand,
  type ChartHeatGrid,
  liquidationLabelText,
  type LiqHoverBox,
  type LiqHoverRow,
  type LiqSizeUnit,
} from "./liquidationChart";
import { useLiquidationLabelsPinned } from "./liquidationLabelPin";
import {
  halfCandleSlot,
  RAIL_BAR_MAX,
  RAIL_CANDLE_GAP,
  RAIL_CARD_GAP,
  RAIL_CARD_W,
  RAIL_COLOR,
  RAIL_LIT,
  RAIL_ROWS,
  RAIL_STRIP_W,
  railBarWidth,
  railCumulative,
  railPriceRange,
  railRoom,
  railRowAt,
  railRowPrices,
  railRows,
  railRowSide,
  railRowUsd,
  type RailCandle,
  type RailLevel,
  type RailRow,
} from "./chartGap";

export { compactUsd, exactUsd } from "./liquidationChart";

/** What the chart is given to draw: the shared liquidation read's clusters
 *  (null while it is loading or unavailable), whether they are Sigma's own
 *  model, and the page's ONE liquidation range with its setter — the Signals
 *  card's own, never a copy. */
export interface ChartLiquidations {
  clusters: readonly HeatCluster[] | null;
  estimated: boolean;
  range?: LiqRange;
  onRange?: (r: LiqRange) => void;
  /** What the clusters' sizes are. Absent = US dollars (Sigma's estimate). */
  unit?: LiqSizeUnit;
  /** Whose clusters these are when they are not Sigma's: the name and the
   *  attribution link the popover shows. Absent for the estimate. */
  source?: { name: string; url?: string } | null;
  /** What the outside source RECORDED as liquidated over `range`, in US
   *  dollars — past liquidations, not where the bands sit. Shown in the
   *  Liquidations dropdown only; absent or null when it did not answer. */
  recorded?: RecordedLiquidationsRow | null;
  /** The page's ONE exchange choice (the Signals card's selector, the same
   *  stored value) and its setter, for the chip's cycler. Without a setter
   *  the cycler is not drawn. */
  exchange?: LiqExchange;
  onExchange?: (e: LiqExchange) => void;
  /** False = the route answered that no connected source can split by
   *  exchange: the cycler is disabled and reads All. Absent = not known yet
   *  (an answer is still out): the cycler stays usable and shows `exchange`. */
  perExchange?: boolean;
  /** An outside map's time × price grid, already on the chart's price axis
   *  (chooseChartClusters). Set: the layer is drawn as cells across time
   *  instead of full-width bands. Absent/null (Sigma's estimate): bands. */
  grid?: ChartHeatGrid | null;
  /** The liquidation levels one by one, on the chart's price axis, for the
   *  side bands: a thin bar for each row of prices (chartGap.ts). Absent or
   *  null: the side bands are one bar for each band, as they were. */
  rail?: readonly RailLevel[] | null;
}

/** The dropdown's "Liquidated" row: both sides for one range, and whose. */
export interface RecordedLiquidationsRow {
  longUsd: number;
  shortUsd: number;
  range: LiqRange;
  /** The exchange the figure is for (the Signals card's pick): anything but
   *  "all" is named on the row, so one venue never reads as the market. */
  exchange: LiqExchange;
  source: { name: string; url?: string };
}

/** Faintest and strongest band. A low-opacity overlay under the candles: a
 *  candle over the strongest band still reads as its own colour. The ramp's
 *  dark end needs a little more than the old green to be seen at all. */
const MIN_OPACITY = 0.14;
const MAX_OPACITY = 0.34;
/** The labels' text: neutral, so a label is never read as a candle colour. */
const LABEL_TEXT = "#c9d1c9";

/** Which parts of the layer are drawn (the Liquidations menu's layers,
 *  ChartTools' LIQUIDATION_LAYERS): the colour under the candles, what a
 *  level says (labels, popover, the largest levels' lines), and the bars at
 *  the plot's right edge. */
export interface LiquidationLayersShown {
  heat: boolean;
  levels: boolean;
  rail: boolean;
}
const EVERY_LAYER: LiquidationLayersShown = Object.freeze({ heat: true, levels: true, rail: true });
/** THE SIDE BANDS (the perps mockup's rail; founder, 2026-12-06): one bar per
 *  level at the plot's right edge, beside the price scale, on the middle of
 *  the level's band and as long as the level is large: RAIL_MIN_W for the
 *  smallest standing level to RAIL_MAX_W for the largest, linear in the same
 *  figure the band's colour and label read. RAIL_H thick, or the band's own
 *  height where the band is thinner: a level is a range of prices here and
 *  can be a hundred pixels tall, and a bar that tall is a block, not a bar.
 *  In the band's own colour and denser than its fill, so it reads as a bar
 *  with the colour on or off. It lies under the candles like the bands, and
 *  takes no pointer. */
const RAIL_MIN_W = 14;
const RAIL_MAX_W = 112;
const RAIL_H = 10;
const RAIL_OPACITY = 0.7;
export const liquidationRailWidth = (heat: number) =>
  Math.round(RAIL_MIN_W + Math.min(1, Math.max(0, heat)) * (RAIL_MAX_W - RAIL_MIN_W));
/** A cluster narrower than this on screen is still drawn this thick, centred
 *  on it, or a zoomed-out chart would lose it between two pixel rows. */
const MIN_BAND_PX = 3;
/** This many of the largest clusters get a hairline on each edge, so the
 *  levels that matter most are found before any figure is read. */
const EDGED = 3;
const EDGE_OPACITY = 0.6;

/** One label's height, and the air kept between two. */
const LABEL_H = 14;
const LABEL_GAP = 1;
/** How far a label may leave its band's centre to clear a neighbour. */
const LABEL_NUDGE = LABEL_H / 2;
/** Inside the plot's left edge. The right edge has the last-price label. The
 *  first STRIP_W pixels are the strips' column, so a label never covers one. */
const LABEL_LEFT = 8;
/** A band without a label is opened through a strip this wide, and at least
 *  this tall (a 3px band would otherwise be a 3px target). */
const STRIP_W = 6;
const STRIP_MIN_H = 8;
/** The dropdown triggers' rows at the plot's top (they sit 8px in, 28px tall):
 *  the same 40 the fill dots keep out of. */
const CORNER_H = 40;
const PILL_BG = "rgba(21, 24, 21, 0.85)";
/** The chart library's mark, bottom-left of the plot: 35×19, 10px in. A label
 *  whose row crosses it starts to its right instead of on top of it. */
const MARK_CORNER = { w: 50, h: 34 };

export interface LiquidationBand {
  id: string;
  side: "long" | "short";
  /** Where the band is DRAWN, on the chart's own price axis. */
  low: number;
  high: number;
  /** The price the band is QUOTED at: the source's own edges. The same as
   *  low/high for Sigma's estimate; an outside map placed on the chart's axis
   *  (rescaleClustersToChart) keeps the edges it sent, so a figure printed
   *  beside the source's name is always one the source gave. */
  quoteLow: number;
  quoteHigh: number;
  /** MIN_OPACITY for the smallest standing cluster to MAX_OPACITY for the
   *  largest, linear in `usd`. */
  opacity: number;
  /** Where the band sits on the heat ramp: 0 for the smallest standing
   *  cluster, 1 for the largest (and for one alone), linear in `usd`. */
  heat: number;
  /** The dominant side's size — the figure the label prints: notional in USD
   *  for Sigma's estimate, model intensity for an outside map (the chart's
   *  `unit` says which). The opacity and the rank read the same figure, so
   *  band and label agree. */
  usd: number;
  /** Each side's size at this level, in the same unit; null when the data
   *  does not report that side (never a guessed 0). */
  longUsd: number | null;
  shortUsd: number | null;
  /** The side the label names (the band is coloured by size, not side): the larger of the
   *  two when both are known, the cluster's own otherwise. */
  dominant: "long" | "short";
  /** One of the EDGED largest. */
  edged: boolean;
}

const finite = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
const amount = (v: unknown): number | null => (finite(v) && v >= 0 ? v : null);

/** The clusters worth a band. An outside source's clusters arrive as JSON, so
 *  the shape is checked here rather than trusted: one bad row is dropped, it
 *  does not take the layer down. */
export function liquidationBands(clusters: readonly HeatCluster[] | null | undefined): LiquidationBand[] {
  const kept = (clusters ?? []).filter(
    (c) =>
      c != null &&
      (c.side === "long" || c.side === "short") &&
      c.standing === true &&
      finite(c.low) &&
      finite(c.high) &&
      finite(c.usd) &&
      c.usd > 0 &&
      c.low > 0 &&
      c.high >= c.low
  );
  if (kept.length === 0) return [];
  const sized = kept.map((c) => {
    // The model's clusters carry both sides, counted (SidedHeatCluster). A
    // cluster without the pair is one side only: its own figure is `usd` and
    // the other is unknown, which is not the same as nothing.
    const sided = c as HeatCluster & { longUsd?: unknown; shortUsd?: unknown; quoteLow?: unknown; quoteHigh?: unknown };
    const pair = amount(sided.longUsd) !== null && amount(sided.shortUsd) !== null;
    const longUsd = pair ? amount(sided.longUsd) : c.side === "long" ? c.usd : null;
    const shortUsd = pair ? amount(sided.shortUsd) : c.side === "short" ? c.usd : null;
    const dominant: "long" | "short" =
      longUsd !== null && shortUsd !== null && longUsd !== shortUsd ? (longUsd > shortUsd ? "long" : "short") : c.side;
    // ONE figure for the label, the heat, the opacity and the rank. Were
    // the band sized by the cluster's own side while the label printed the
    // larger opposite side, a faint green band would carry a rose figure.
    const usd = (dominant === "long" ? longUsd : shortUsd) ?? c.usd;
    // The quoted edges travel as a pair or not at all.
    const quoted = finite(sided.quoteLow) && finite(sided.quoteHigh) && sided.quoteLow > 0 && sided.quoteHigh >= sided.quoteLow;
    const quoteLow = quoted ? (sided.quoteLow as number) : c.low;
    const quoteHigh = quoted ? (sided.quoteHigh as number) : c.high;
    return { c, longUsd, shortUsd, dominant, usd, quoteLow, quoteHigh };
  });
  let min = Infinity;
  let max = -Infinity;
  for (const z of sized) {
    min = Math.min(min, z.usd);
    max = Math.max(max, z.usd);
  }
  const span = max - min;
  const heatOf = (usd: number) => (span > 0 ? (usd - min) / span : 1);
  const edged = new Set([...sized].sort((a, b) => b.usd - a.usd).slice(0, EDGED));
  return sized.map((z, i) => ({
    // The index keeps two rows with one id (possible in outside data) apart.
    // Built from the QUOTED edges, which are the source's own: an outside map
    // re-placed when the chart's mark moves keeps its ids, so an open popover
    // is not closed by a mark that moved and nothing else.
    id: `${z.c.side}:${i}:${z.quoteLow}:${z.quoteHigh}`,
    side: z.c.side,
    low: z.c.low,
    high: z.c.high,
    quoteLow: z.quoteLow,
    quoteHigh: z.quoteHigh,
    // One cluster, or all the same size: none is "smaller", so none is faint.
    opacity: MIN_OPACITY + heatOf(z.usd) * (MAX_OPACITY - MIN_OPACITY),
    heat: heatOf(z.usd),
    usd: z.usd,
    longUsd: z.longUsd,
    shortUsd: z.shortUsd,
    dominant: z.dominant,
    edged: edged.has(z),
  }));
}

/** A cluster edge as a price: whole dollars from 1,000 up (the edges are band
 *  boundaries, not quotes), cents below, and enough digits under a dollar. */
function edgePrice(p: number): string {
  if (p >= 1_000) return `$${Math.round(p).toLocaleString("en-US")}`;
  if (p >= 1) return `$${p.toFixed(2)}`;
  return `$${p.toPrecision(4)}`;
}
export const liquidationPriceRange = (b: Pick<LiquidationBand, "low" | "high">) =>
  `${edgePrice(b.low)} – ${edgePrice(b.high)}`;

/** The band's price as QUOTED (its source's own edges), never the edges it
 *  is drawn at on another market's axis. */
export const liquidationQuotedRange = (b: Pick<LiquidationBand, "quoteLow" | "quoteHigh">) =>
  liquidationPriceRange({ low: b.quoteLow, high: b.quoteHigh });

/** "$774K longs" — the dominant side's figure; no "$" when the figure is an
 *  intensity. */
export function liquidationLabel(b: LiquidationBand, unit: LiqSizeUnit = "usd"): string {
  return liquidationLabelText(b.usd, b.dominant, unit);
}

/** The two forms of a band's button. They are set on the element, not through
 *  React, because which form a button takes is decided in the measuring pass
 *  (it depends on where the price scale puts its neighbours). */
function asLabel(el: HTMLElement) {
  el.style.width = "";
  el.style.height = `${LABEL_H}px`;
  el.style.padding = "";
  el.style.borderRadius = "";
  el.style.backgroundColor = PILL_BG;
  const text = el.firstElementChild as HTMLElement | null;
  if (text) text.style.display = "";
}
function asStrip(el: HTMLElement, h: number) {
  el.style.width = `${STRIP_W}px`;
  el.style.height = `${h}px`;
  el.style.padding = "0";
  el.style.borderRadius = "0 2px 2px 0";
  // The band's own colour at full strength: the strip is the band's handle.
  el.style.backgroundColor = el.dataset.heatColor ?? "";
  const text = el.firstElementChild as HTMLElement | null;
  if (text) text.style.display = "none";
}

const FOCUS = "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white";

export function LiquidationUnderlay({
  adapter,
  clusters,
  range,
  unit = "usd",
  source = null,
  cornerWidth = 0,
  cornerRightWidth = 0,
  grid = null,
  layers = EVERY_LAYER,
  candles = null,
  railLevels = null,
  scale = 1,
}: {
  /** The factor the caller's page is drawn at (Perps: pageScale.ts; 1 = as
   *  designed). The side bands' strip, its bars' most, the gap kept from the
   *  candles and the card beside the strip are the design's times it, so the
   *  strip is the same share of a smaller chart. */
  scale?: number;
  /** The levels the side bands are drawn from, one by one (ChartLiquidations'
   *  `rail`). With them the side bands are the mockup's strip of thin bars;
   *  without, one bar for each band. */
  railLevels?: readonly RailLevel[] | null;
  adapter: ChartAdapter | null;
  clusters: readonly HeatCluster[] | null;
  /** The chart's candles, oldest first: a side band stops short of the
   *  newest one in view that traded through its prices (chartGap.ts). Absent:
   *  every band keeps its own length. */
  candles?: readonly RailCandle[] | null;
  /** The clusters are Sigma's own model. Not shown (no "est." on the
   *  heatmap); kept so the caller's read is passed through unchanged. */
  estimated?: boolean;
  /** The timeframe the clusters were read over, for the popover. */
  range?: LiqRange;
  /** The sizes' unit: "$" is printed for US dollars only. */
  unit?: LiqSizeUnit;
  /** An outside source's name and attribution link, for the popover. */
  source?: { name: string; url?: string } | null;
  /** Width of the controls in the plot's top-left corner (the two dropdown
   *  triggers). A label in their rows starts to their right. */
  cornerWidth?: number;
  /** The same at the plot's top-right corner (chrome there, e.g. the
   *  analysis controls when the header is not a band of its own): a label on
   *  a top row ends before it. */
  cornerRightWidth?: number;
  /** An outside map's grid on the chart's price axis: drawn as cells across
   *  time in place of the bands' fills. */
  grid?: ChartHeatGrid | null;
  /** The parts to draw; every one when absent. With the colour off nothing
   *  is filled (no bands' fills, no cells); with the levels off there are no
   *  labels, no popover and no lines, and the pointer finds nothing. */
  layers?: LiquidationLayersShown;
}) {
  const { heat: showHeat, levels: showLevels, rail: showRail } = layers;
  const bands = useMemo(() => liquidationBands(clusters), [clusters]);
  // Cells only where the chart can place instants between its bars, and
  // (decided per measuring pass, heatGridFits) only while the grid covers a
  // real width on the chart's timeframe; otherwise the bands are painted.
  const gridMode = showHeat && grid !== null && typeof adapter?.timeSpan === "function";
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  // Labels are real buttons in reading order: highest price first, so Tab
  // walks them top to bottom as they lie on the chart.
  const labels = useMemo(() => [...bands].sort((a, b) => b.high - a.high || b.low - a.low), [bands]);
  const boxRef = useRef<HTMLDivElement | null>(null);
  const labelLayerRef = useRef<HTMLDivElement | null>(null);
  const popRef = useRef<HTMLDivElement | null>(null);
  // The price pane, found from the bands' box: MaxChart's plot-sized box holds
  // it, and that sits in the pane beside the chart. The labels are portalled
  // there so they are AFTER the canvases; a callback ref, so no effect has to
  // set state to say where it is.
  const [pane, setPane] = useState<HTMLElement | null>(null);
  const setBox = useCallback((el: HTMLDivElement | null) => {
    boxRef.current = el;
    setPane(el?.parentElement?.parentElement ?? null);
  }, []);

  // ── The open popover ──────────────────────────────────────────────────────
  const [open, setOpen] = useState<string | null>(null);
  // A timeframe change or new clusters that no longer hold the open one close
  // it — decided while rendering, so a popover never shows one frame of the
  // last range's figures under the new range's name. A refresh that keeps the
  // cluster keeps the popover, with the fresh figures.
  const [seen, setSeen] = useState({ range, bands });
  if (seen.range !== range || seen.bands !== bands) {
    setSeen({ range, bands });
    if (open !== null && (seen.range !== range || !bands.some((b) => b.id === open))) setOpen(null);
  }
  const shown = open === null || !showLevels ? null : (bands.find((b) => b.id === open) ?? null);
  const openRef = useRef<string | null>(null);
  const placeRef = useRef<(() => void) | null>(null);
  // The candles the side bands stop short of: read by the measuring pass,
  // which runs again when they change (a new candle, or the forming one
  // reaching a band's prices), without the pass's subscriptions being rebuilt.
  const candlesRef = useRef(candles);
  useEffect(() => {
    candlesRef.current = candles;
    placeRef.current?.();
  }, [candles]);
  // The side bands' strip: its levels and whether it is on, read by the same
  // pass for the same reason.
  const stripOn = showRail && railLevels != null && railLevels.length > 0;
  const railCanvasRef = useRef<HTMLCanvasElement | null>(null);
  // The card for the band under the pointer, and the plot-sized layer it is
  // placed in.
  const railLayerRef = useRef<HTMLDivElement | null>(null);
  const railCardRef = useRef<HTMLDivElement | null>(null);
  const railRef = useRef<{ levels: readonly RailLevel[] | null; on: boolean }>({ levels: railLevels, on: stripOn });
  useEffect(() => {
    railRef.current = { levels: railLevels, on: stripOn };
    placeRef.current?.();
  }, [railLevels, stripOn]);
  // The page's factor, read by the same pass: the strip is drawn again when
  // it changes (a resized window).
  const scaleRef = useRef(scale);
  useEffect(() => {
    scaleRef.current = scale;
    placeRef.current?.();
  }, [scale]);
  // Pinned: every placed label shows. Read by the measuring pass through a
  // ref, so a pin press re-applies visibility without re-measuring anything.
  const pinned = useLiquidationLabelsPinned();
  const pinnedRef = useRef(pinned);
  const applyRef = useRef<(() => void) | null>(null);
  // The pointer (client pixels; null off the pane or for a touch) and the band
  // it is over. Refs, not effect locals: the measuring effect re-runs on new
  // clusters or a corner row that changed width, and a re-run must start from
  // where the pointer really is, or the label under a still pointer would be
  // hidden and a click meant for it would land on the chart.
  const pointerRef = useRef<{ x: number; y: number } | null>(null);
  const hoveredRef = useRef<string | null>(null);

  useEffect(() => {
    const box = boxRef.current;
    const layer = labelLayerRef.current;
    if (!adapter || !box || bands.length === 0) {
      // Nothing is measured, so no side band can be under the pointer.
      if (railCardRef.current) railCardRef.current.style.visibility = "hidden";
      return;
    }
    const canvas = gridMode ? canvasRef.current : null;
    // The ramp's colour per heat, quantised: thousands of cells, few colours.
    const colours = new Map<number, string>();
    const colourOf = (h: number) => {
      const q = Math.round(h * 64);
      let c = colours.get(q);
      if (c === undefined) {
        c = heatColor(q / 64);
        colours.set(q, c);
      }
      return c;
    };
    // The bands' fills and edges: shown unless this pass paints the cells.
    const fills = Array.from(box.querySelectorAll<HTMLElement>("[data-liquidation-fill]"));
    let fillsShown: boolean | null = null;
    const showFills = (on: boolean) => {
      if (fillsShown === on) return;
      fillsShown = on;
      // The fill is the colour's and the edge is the levels': each is shown
      // only while its own layer is on.
      for (const el of fills) el.style.display = on && (el.dataset.liquidationFill === "edge" ? showLevels : showHeat) ? "" : "none";
    };
    /** Paints the cells and answers whether it did; false leaves the canvas
     *  clear and the bands painted. */
    const paintGrid = (width: number, height: number): boolean => {
      if (!canvas || !grid) return false;
      const dpr = window.devicePixelRatio || 1;
      const cw = Math.max(1, Math.round(width * dpr));
      const ch = Math.max(1, Math.round(height * dpr));
      if (canvas.width !== cw) canvas.width = cw;
      if (canvas.height !== ch) canvas.height = ch;
      canvas.style.width = `${width}px`;
      canvas.style.height = `${height}px`;
      const ctx = canvas.getContext("2d");
      if (!ctx) return false;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, width, height);
      const span = adapter.timeSpan?.() ?? null;
      if (!span || !heatGridFits(grid, span)) return false;
      for (const r of heatGridRects(grid, span, (p) => adapter.priceToY(p), width, height)) {
        ctx.globalAlpha = r.opacity;
        ctx.fillStyle = colourOf(r.heat);
        ctx.fillRect(r.x, r.y, r.w, r.h);
      }
      ctx.globalAlpha = 1;
      return true;
    };
    // THE SIDE BANDS UNDER THE POINTER. What the last pass drew is kept for
    // the hover pass: each bar with its row, and the strip's own size.
    let railBars: { row: RailRow; w: number }[] = [];
    let railShown: RailRow[] = [];
    let railBox = { strip: 0, width: 0, height: 0 };
    let railHover: RailRow | null = null;
    // A press that has moved is a drag of the chart: no band is picked up
    // while it lasts (the mockup: "not while the chart is being dragged").
    let dragging = false;
    const findRailHover = (): RailRow | null => {
      const pointer = pointerRef.current;
      if (!pointer || dragging || railShown.length === 0) return null;
      const r = box.getBoundingClientRect();
      return railRowAt(railShown, pointer.x - r.left, pointer.y - r.top, railBox.width, railBox.height, railBox.strip);
    };
    /** The strip's bars, the one under the pointer in its side's colour. */
    const drawRail = () => {
      const canvas = railCanvasRef.current;
      const ctx = canvas?.getContext("2d");
      if (!canvas || !ctx) return;
      const { strip, height } = railBox;
      const dpr = window.devicePixelRatio || 1;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, strip, height);
      // Whole pixels, so every bar has a sharp edge and a pixel of air
      // under it.
      const pitch = height / RAIL_ROWS;
      const thick = Math.max(1, Math.round(pitch) - 1);
      for (const { row, w } of railBars) {
        ctx.fillStyle = row === railHover ? RAIL_LIT[railRowSide(row) ?? "none"] : RAIL_COLOR;
        ctx.fillRect(strip - w, Math.round(row.index * pitch), w, thick);
      }
    };
    /** The card for the band under the pointer: filled, then set beside the
     *  strip, centred on the band and kept inside the plot. What it shows is
     *  remembered, so a pass that changes nothing writes and measures
     *  nothing (a pass runs on every move of the crosshair). */
    let railCardKey = "";
    const showRailCard = () => {
      const card = railCardRef.current;
      const layer = railLayerRef.current;
      const row = railHover;
      if (!card || !layer || !row) {
        // Asked of the element, not of what this pass remembers: the card
        // outlives a pass (new clusters start a new one), and one left
        // showing by the last pass must not stay.
        if (card && card.style.visibility !== "hidden") card.style.visibility = "hidden";
        railCardKey = "";
        return;
      }
      const { strip, width, height } = railBox;
      const side = railRowSide(row);
      const yToPrice = adapter.yToPrice ? (y: number) => adapter.yToPrice?.(y) ?? null : null;
      const prices = railRowPrices(row, height, yToPrice);
      const range = railPriceRange(prices.low, prices.high);
      const size = compactUsd(railRowUsd(row));
      const sum = side ? compactUsd(railCumulative(railShown, row, side)) : "";
      const key = [row.index, range, size, side, sum, strip, width, height].join("|");
      if (key === railCardKey) return;
      railCardKey = key;
      layer.style.width = `${width}px`;
      layer.style.height = `${height}px`;
      const part = (name: string) => card.querySelector<HTMLElement>(`[data-rail-${name}]`);
      const set = (name: string, text: string) => {
        const el = part(name);
        if (el) el.textContent = text;
      };
      set("range", range);
      set("size", size);
      // Whose liquidations, and that side's total out to here: only where
      // the levels say whose they are.
      for (const name of ["side-row", "sum"]) {
        const el = part(name);
        if (el) el.style.display = side ? "" : "none";
      }
      if (side) {
        const dot = part("dot");
        if (dot) dot.style.backgroundColor = RAIL_LIT[side];
        set("side", side === "long" ? "Long liquidations" : "Short liquidations");
        set("sum-label", side === "long" ? "Cumulative longs" : "Cumulative shorts");
        set("sum-size", sum);
      }
      card.dataset.side = side ?? "";
      const pitch = height / RAIL_ROWS;
      const h = card.offsetHeight;
      const top = Math.max(0, Math.min(height - h, Math.round((row.index + 0.5) * pitch - h / 2)));
      card.style.right = `${strip}px`;
      card.style.top = `${top}px`;
      card.style.visibility = "visible";
    };
    // THE SIDE BANDS' STRIP (chartGap.ts): thin grey bars beside the price
    // axis, a row for every 110th of the plot's height, each as long as its
    // row's levels are large and never onto a candle. Painted on its own
    // canvas at the plot's right edge, under the candles like the bands.
    const paintRail = (width: number, height: number, half: number) => {
      const canvas = railCanvasRef.current;
      if (!canvas) return;
      const { levels, on } = railRef.current;
      const rows = on ? railRows(levels, (price) => adapter.priceToY(price), height) : [];
      railBars = [];
      railShown = [];
      if (rows.length === 0 || width <= 0 || height <= 0) {
        canvas.style.display = "none";
        railHover = null;
        showRailCard();
        return;
      }
      // The strip's 150px, a bar's 140 and the 29px kept from a candle are
      // the design's: here at the factor the page is drawn at.
      const k = scaleRef.current;
      const strip = Math.min(Math.round(RAIL_STRIP_W * k), width);
      const dpr = window.devicePixelRatio || 1;
      const cw = Math.max(1, Math.round(strip * dpr));
      const ch = Math.max(1, Math.round(height * dpr));
      if (canvas.width !== cw) canvas.width = cw;
      if (canvas.height !== ch) canvas.height = ch;
      canvas.style.display = "block";
      canvas.style.width = `${strip}px`;
      canvas.style.height = `${height}px`;
      const largest = rows.reduce((m, r) => Math.max(m, r.usd), 0);
      for (const row of rows) {
        let w = railBarWidth(row.usd, largest, Math.min(strip - 10 * k, RAIL_BAR_MAX * k));
        const room = railRoom(candlesRef.current, row.low, row.high, (time) => adapter.timeToX(time), width, half, RAIL_CANDLE_GAP * k);
        if (room != null) w = Math.min(w, Math.floor(room));
        if (w < 1) continue;
        railBars.push({ row, w });
      }
      // Only a band that is drawn can be pointed at, and only those are
      // "the bars shown" the card's total is of.
      railShown = railBars.map((b) => b.row);
      railBox = { strip, width, height };
      // The scale moved under a pointer that did not: what it is over now.
      railHover = findRailHover();
      drawRail();
      showRailCard();
    };
    const labelEls = new Map<string, HTMLElement>();
    layer?.querySelectorAll<HTMLElement>("[data-liquidation-label]").forEach((el) => {
      if (el.dataset.id) labelEls.set(el.dataset.id, el);
    });
    // A label's width is its text's and the text is fixed for these bands, so
    // it is measured once here (the labels are laid out but not yet visible),
    // not on every frame of a drag.
    // A button left as a strip by the last run of this effect is put back to
    // its label form first, or its strip's width would be read as the text's.
    const widths = new Map<string, number>();
    labelEls.forEach((el, id) => {
      asLabel(el);
      widths.set(id, el.offsetWidth);
    });
    let raf = 0;
    let dirty = true;
    let probe = "";
    // What the last measure placed, kept for the hover pass: each band's rows
    // on screen and each placed label's or strip's box.
    let rows: LiqHoverRow[] = [];
    let boxes: LiqHoverBox[] = [];
    let placed = new Set<string>();
    const findHovered = (): string | null => {
      const pointer = pointerRef.current;
      if (!pointer) return null;
      const r = (layer ?? box).getBoundingClientRect();
      return hoveredLiquidationBand({
        rows,
        boxes,
        x: pointer.x - r.left,
        y: pointer.y - r.top,
        width: box.clientWidth,
        height: box.clientHeight,
        current: hoveredRef.current,
      });
    };
    // Which labels are drawn: all placed ones when pinned; otherwise the
    // hovered band's and the open popover's. A hidden button is out of the
    // tab order (visibility), and keeps its place and width.
    const apply = () => {
      const all = pinnedRef.current;
      const openId = openRef.current;
      labelEls.forEach((el, id) => {
        const on = placed.has(id) && (all || id === hoveredRef.current || id === openId);
        el.style.visibility = on ? "visible" : "hidden";
      });
    };
    applyRef.current = apply;
    const place = () => {
      const width = box.clientWidth;
      const height = box.clientHeight;
      if (layer) {
        // The labels' layer is the plot and nothing but the plot: a label can
        // never be drawn on the price axis or the time axis.
        layer.style.width = `${width}px`;
        layer.style.height = `${height}px`;
      }
      const inView: { band: LiquidationBand; top: number; bottom: number; centre: number }[] = [];
      const half = halfCandleSlot(candlesRef.current, (time) => adapter.timeToX(time));
      for (let i = 0; i < bands.length; i += 1) {
        const el = box.children[i] as HTMLElement | undefined;
        if (!el) continue;
        const a = adapter.priceToY(bands[i].high);
        const b = adapter.priceToY(bands[i].low);
        // No scale yet (no candles on the series): nothing can be placed.
        if (a == null || b == null) {
          el.style.display = "none";
          continue;
        }
        let top = Math.round(Math.min(a, b));
        let h = Math.round(Math.max(a, b)) - top;
        if (h < MIN_BAND_PX) {
          top = Math.round((a + b) / 2 - MIN_BAND_PX / 2);
          h = MIN_BAND_PX;
        }
        // Outside the visible prices: not painted at all, and no label.
        if (top + h <= 0 || top >= height) {
          el.style.display = "none";
          continue;
        }
        el.style.display = "block";
        el.style.top = `${top}px`;
        el.style.height = `${h}px`;
        // The side band: as long as its level is large, and never onto a
        // candle (founder, 2026-12-07: "so the bands have room ... so
        // nothing collides").
        const rail = el.querySelector<HTMLElement>("[data-liquidation-rail]");
        if (rail) {
          const own = liquidationRailWidth(bands[i].heat);
          const room = railRoom(candlesRef.current, bands[i].low, bands[i].high, (time) => adapter.timeToX(time), width, half, RAIL_CANDLE_GAP * scaleRef.current);
          rail.style.width = `${room == null ? own : Math.min(own, Math.round(room))}px`;
        }
        // The part of the band that is on screen. A band cut by the plot's
        // edge is labelled at the middle of what the reader can see of it, not
        // at the middle of a band that is mostly off the plot.
        const seenTop = Math.max(0, top);
        const seenBottom = Math.min(height, top + h);
        inView.push({ band: bands[i], top: seenTop, bottom: seenBottom, centre: (seenTop + seenBottom) / 2 });
      }
      rows = inView.map((v) => ({ id: v.band.id, top: v.top, bottom: v.bottom, size: v.band.usd }));
      showFills(!paintGrid(width, height));
      paintRail(width, height, half);

      // ── Labels, in the same pass ──────────────────────────────────────────
      // Largest first: the larger cluster keeps its place on its band's centre
      // and a smaller neighbour gives way — moved by at most half a line, and
      // drawn as a strip when that is not enough.
      const anchors = new Map<string, { x: number; y: number; h: number; strip: boolean }>();
      if (height >= LABEL_H) {
        const ys: number[] = [];
        const clear = (y: number) =>
          y >= 0 && y <= height - LABEL_H && ys.every((o) => Math.abs(o - y) >= LABEL_H + LABEL_GAP);
        // Where a label on row y starts: the plot's left edge, or right of
        // what already lives there — the dropdown triggers at the top and the
        // chart library's mark at the bottom. null: the whole label does not
        // fit on that row (never a cut one).
        const startX = (y: number, w: number): number | null => {
          let x = LABEL_LEFT;
          if (cornerWidth > 0 && y < CORNER_H) x = cornerWidth + LABEL_LEFT;
          else if (y + LABEL_H > height - MARK_CORNER.h) x = MARK_CORNER.w + LABEL_LEFT;
          const limit = cornerRightWidth > 0 && y < CORNER_H ? width - cornerRightWidth : width;
          return x + w <= limit ? x : null;
        };
        for (const { band, centre } of [...inView].sort((p, q) => q.band.usd - p.band.usd)) {
          const w = widths.get(band.id) ?? 0;
          const want = Math.min(height - LABEL_H, Math.max(0, Math.round(centre - LABEL_H / 2)));
          const rows = [want];
          const hit = ys.find((o) => Math.abs(o - want) < LABEL_H + LABEL_GAP);
          if (hit !== undefined) rows.push(want < hit ? hit - LABEL_H - LABEL_GAP : hit + LABEL_H + LABEL_GAP);
          // On a plot too narrow to start right of the triggers or the mark,
          // the first row clear of them — when that is still on the band.
          rows.push(CORNER_H, height - MARK_CORNER.h - LABEL_H);
          for (const y of rows) {
            if (Math.abs(y - want) > LABEL_NUDGE || !clear(y)) continue;
            const x = startX(y, w);
            if (x === null) continue;
            ys.push(y);
            anchors.set(band.id, { x, y, h: LABEL_H, strip: false });
            break;
          }
        }
      }
      // ── Strips: every band in view that got no label ──────────────────────
      const strips = inView
        .filter((v) => !anchors.has(v.band.id))
        .map((v) => {
          const h = Math.min(height, Math.max(STRIP_MIN_H, v.bottom - v.top));
          const top = Math.min(height - h, Math.max(0, Math.round(v.centre - h / 2)));
          return { id: v.band.id, top, bottom: top + h, centre: v.centre };
        })
        .sort((p, q) => p.top - q.top || p.centre - q.centre);
      // Two thin bands a few pixels apart: their strips share the rows between
      // them, split halfway, so neither covers the other.
      for (let i = 1; i < strips.length; i += 1) {
        const prev = strips[i - 1];
        const cur = strips[i];
        if (cur.top >= prev.bottom) continue;
        const mid = Math.min(cur.bottom - 1, Math.max(prev.top + 1, Math.round((prev.centre + cur.centre) / 2)));
        prev.bottom = mid;
        cur.top = mid;
      }
      for (const st of strips) anchors.set(st.id, { x: 0, y: st.top, h: st.bottom - st.top, strip: true });

      const nextBoxes: LiqHoverBox[] = [];
      labelEls.forEach((el, id) => {
        const at = anchors.get(id);
        // Not `display: none` (the width is measured from the laid-out box),
        // and a hidden button is out of the tab order either way: apply()
        // below decides which placed ones are seen.
        if (!at) return;
        if (at.strip) asStrip(el, at.h);
        else asLabel(el);
        el.style.left = `${at.x}px`;
        el.style.top = `${at.y}px`;
        nextBoxes.push({ id, x: at.x, y: at.y, w: at.strip ? STRIP_W : (widths.get(id) ?? 0), h: at.h });
      });
      boxes = nextBoxes;
      placed = new Set(anchors.keys());
      // The scale moved under a pointer that did not: what it is over now.
      hoveredRef.current = findHovered();
      apply();

      // ── The popover follows its label or strip, and closes when the band
      //    has left the plot ─────────────────────────────────────────────────
      const openId = openRef.current;
      const pop = popRef.current;
      if (openId !== null) {
        const at = anchors.get(openId);
        if (!at) setOpen(null);
        else if (pop) {
          const ph = pop.offsetHeight;
          const pw = pop.offsetWidth;
          let left = at.x;
          let top: number;
          if (at.strip) {
            // Beside the strip, which may be as tall as the plot.
            left = STRIP_W + 4;
            top = Math.max(0, Math.min(at.y, height - ph));
          } else {
            const below = at.y + at.h + 4;
            // Under the label; over it when there is no room under.
            top = below + ph <= height ? below : Math.max(0, at.y - 4 - ph);
          }
          pop.style.left = `${Math.max(0, Math.min(left, width - pw - 4))}px`;
          pop.style.top = `${top}px`;
          pop.style.visibility = "visible";
        }
      }
    };
    placeRef.current = place;
    // Frames run only while something may be moving the price scale, and stop
    // once it has sat still for two of them (the chart lays out on the frame
    // after an event, hence two). The chart's notifications start them; so do
    // a pointer held on the pane and a wheel over it, because a drag or a
    // wheel on the PRICE AXIS rescales y and reports to nobody (the crosshair
    // does not move out there) and the bands were seen to stay behind until
    // the pointer came back onto the plot. Two prices fix the whole scale, so
    // two reads say whether anything moved. Idle costs nothing.
    const first = bands[0];
    const SETTLED = 2;
    /** After a release or a wheel: the axis's double-click reset lands after
     *  the release, and a wheel reports no end. */
    const TAIL_MS = 300;
    let held = false;
    let until = 0;
    let quiet = 0;
    const frame = () => {
      raf = 0;
      const mark = `${adapter.priceToY(first.high)}:${adapter.priceToY(first.low)}:${box.clientWidth}:${box.clientHeight}`;
      if (dirty || mark !== probe) {
        dirty = false;
        probe = mark;
        quiet = 0;
        place();
      } else quiet += 1;
      if (held || quiet < SETTLED || performance.now() < until) raf = requestAnimationFrame(frame);
    };
    const wake = () => {
      quiet = 0;
      if (raf === 0) raf = requestAnimationFrame(frame);
    };
    const off = adapter.subscribe(() => {
      dirty = true;
      wake();
    });
    // The price pane: this layer's box sits in MaxChart's plot-sized box, which
    // sits in the pane beside the chart, so the chart's pointer events pass
    // through it on their way up.
    const paneEl = box.parentElement?.parentElement ?? null;
    /** How far a held pointer moves before it is a drag and not a press. */
    const DRAG_PX = 3;
    let pressedAt: { x: number; y: number } | null = null;
    const down = (e: PointerEvent) => {
      held = true;
      pressedAt = { x: e.clientX, y: e.clientY };
      wake();
    };
    // On the window: a drag of the axis may be let go anywhere.
    const up = () => {
      if (!held) return;
      held = false;
      pressedAt = null;
      until = performance.now() + TAIL_MS;
      wake();
      // The drag is over: the band under the pointer is picked up again.
      if (dragging) {
        dragging = false;
        hoverSoon();
      }
    };
    const wheel = () => {
      until = performance.now() + TAIL_MS;
      wake();
    };
    // Hover: the pointer is noted on every move, and read at most once a frame.
    // A touch has no hover (a drag must stay a drag): pinned is the way to
    // see every label there.
    let hoverRaf = 0;
    const hoverFrame = () => {
      hoverRaf = 0;
      const rail = findRailHover();
      if (rail !== railHover) {
        railHover = rail;
        drawRail();
        showRailCard();
      }
      const next = findHovered();
      if (next === hoveredRef.current) return;
      hoveredRef.current = next;
      apply();
    };
    const hoverSoon = () => {
      if (hoverRaf === 0) hoverRaf = requestAnimationFrame(hoverFrame);
    };
    const move = (e: PointerEvent) => {
      pointerRef.current = e.pointerType === "touch" ? null : { x: e.clientX, y: e.clientY };
      // Held and moved: the chart is being dragged.
      if (held && pressedAt && !dragging && Math.hypot(e.clientX - pressedAt.x, e.clientY - pressedAt.y) > DRAG_PX) dragging = true;
      hoverSoon();
    };
    const leave = () => {
      pointerRef.current = null;
      hoverSoon();
    };
    paneEl?.addEventListener("pointerdown", down, { passive: true });
    paneEl?.addEventListener("wheel", wheel, { passive: true });
    paneEl?.addEventListener("pointermove", move, { passive: true });
    paneEl?.addEventListener("pointerleave", leave, { passive: true });
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", up);
    wake();
    return () => {
      placeRef.current = null;
      applyRef.current = null;
      off();
      paneEl?.removeEventListener("pointerdown", down);
      paneEl?.removeEventListener("wheel", wheel);
      paneEl?.removeEventListener("pointermove", move);
      paneEl?.removeEventListener("pointerleave", leave);
      cancelAnimationFrame(hoverRaf);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", up);
      cancelAnimationFrame(raf);
    };
    // `pane`: the labels exist only once the pane is known, and they are
    // looked up when this effect starts.
    // `unit`: it changes every label's text, and so its width.
    // `grid` / `gridMode`: the cells are painted in this pass.
  }, [adapter, bands, cornerWidth, cornerRightWidth, pane, unit, grid, gridMode, showHeat, showLevels]);

  // The popover is placed in the commit that mounts it, beside its label, so
  // it is never seen at the plot's corner first. No frame is started for it.
  // A popover that closes while its band is not hovered (and not pinned)
  // takes its label with it, in the same commit.
  useLayoutEffect(() => {
    openRef.current = open;
    if (open !== null) placeRef.current?.();
    else applyRef.current?.();
  }, [open]);

  // A pin press shows or hides the labels at once; nothing is re-measured.
  useLayoutEffect(() => {
    pinnedRef.current = pinned;
    applyRef.current?.();
  }, [pinned]);

  // Open: Escape and a press anywhere else close it. A press on the open
  // label is left to its own click (the second click closes), and a press in
  // the popover is not "outside".
  useEffect(() => {
    if (open === null) return;
    const onPointer = (e: PointerEvent) => {
      const t = e.target as Element | null;
      if (popRef.current?.contains(t)) return;
      if (t?.closest?.("[data-liquidation-label]")?.getAttribute("data-id") === open) return;
      setOpen(null);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(null);
    };
    document.addEventListener("pointerdown", onPointer);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onPointer);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  const timeframe = range ? liquidationTimeframeLabel(range) : "";

  return (
    <div ref={setBox} aria-hidden data-liquidation-underlay className="pointer-events-none absolute inset-0">
      {bands.map((b) => {
        const color = heatColor(b.heat);
        return (
          <div
            key={b.id}
            data-liquidation-band={b.dominant}
            data-edged={b.edged ? "" : undefined}
            className="absolute inset-x-0"
            // Hidden until the first measure, so a band never flashes at the top.
            style={{ display: "none" }}
          >
            {/* With the grid drawn the band is laid out but its fill is hidden
                (the measuring pass decides, per frame): the cells are the
                picture, the band's rows still drive the hover. Hidden until
                the first measure when a grid may be drawn, so the bands never
                flash under the cells. */}
            <div
              data-liquidation-fill="fill"
              className="absolute inset-0"
              style={{ backgroundColor: color, opacity: b.opacity, display: gridMode || !showHeat ? "none" : undefined }}
            />
            {/* The edges are their own element: inside the fill they would be
                dimmed by its opacity, and the largest levels are the ones that
                must read at a glance. */}
            {b.edged && (
              <div
                data-liquidation-fill="edge"
                className="absolute inset-0 border-y"
                style={{ borderColor: color, opacity: EDGE_OPACITY, display: gridMode || !showLevels ? "none" : undefined }}
              />
            )}
            {/* The side band: this level's bar at the plot's right edge. Not
                a fill: it stays when the cells are painted. */}
            {showRail && !stripOn && (
              <div
                data-liquidation-rail
                className="absolute right-0 top-1/2 max-h-full -translate-y-1/2 rounded-l-[2px]"
                style={{ width: liquidationRailWidth(b.heat), height: RAIL_H, backgroundColor: color, opacity: RAIL_OPACITY }}
              />
            )}
          </div>
        );
      })}
      {/* After the bands: the measuring pass finds band i at children[i]. */}
      {gridMode && <canvas ref={canvasRef} data-liquidation-grid className="absolute left-0 top-0" />}
      {/* The side bands' strip, at the plot's right edge. After the bands too:
          the measuring pass paints it. */}
      <canvas ref={railCanvasRef} data-liquidation-rail-strip className="absolute right-0 top-0" style={{ display: "none" }} />
      {pane &&
        showLevels &&
        createPortal(
          <>
            {/* z-[4]: over the chart's canvases, under the analysis overlay
                (z-[5]) and the fill dots and order rings (z-[6]), which keep
                their own hover and click where a label lies over them. */}
            <div
              ref={labelLayerRef}
              data-liquidation-labels
              className="pointer-events-none absolute left-0 top-0 z-[4] overflow-hidden"
            >
              {labels.map((b) => {
                const text = liquidationLabel(b, unit);
                return (
                  <button
                    key={b.id}
                    type="button"
                    data-liquidation-label={b.dominant}
                    data-id={b.id}
                    data-heat-color={heatColor(b.heat)}
                    aria-expanded={open === b.id}
                    aria-label={`${text}, ${liquidationQuotedRange(b)}`}
                    onClick={() => setOpen(open === b.id ? null : b.id)}
                    className={`pointer-events-auto absolute flex cursor-pointer items-center whitespace-nowrap rounded px-1 text-[10px] font-bold tabular-nums ${FOCUS}`}
                    style={{
                      height: LABEL_H,
                      lineHeight: `${LABEL_H}px`,
                      color: LABEL_TEXT,
                      // The card's colour, not quite solid: readable on a
                      // candle, and the candle is still there behind it.
                      backgroundColor: PILL_BG,
                      // Until the first measure.
                      visibility: "hidden",
                    }}
                  >
                    <span>{text}</span>
                  </button>
                );
              })}
            </div>
            {shown && (
              // z-[7]: what the reader just asked for is not drawn under a dot;
              // the dropdowns (z-10) still open over it.
              <div className="pointer-events-none absolute left-0 top-0 z-[7]">
                <div
                  ref={popRef}
                  role="group"
                  aria-label="Liquidations"
                  data-liquidation-popover
                  className="pointer-events-auto absolute w-max animate-sigma-overlay-in rounded-lg border border-[#232723] bg-[#0e100e]/95 px-2 py-1.5 text-[11px] leading-4 text-[#c9d1c9] shadow-xl shadow-black/60 backdrop-blur-sm"
                  style={{ visibility: "hidden" }}
                >
                  <p className="flex items-center gap-1.5 font-bold text-white">
                    <span aria-hidden className="inline-block h-2.5 w-2.5 rounded-[2px]" style={{ backgroundColor: heatColor(shown.heat) }} />
                    Liquidations
                  </p>
                  <dl className="mt-0.5 grid grid-cols-[auto_auto] gap-x-3 tabular-nums">
                    <dt className="text-[#8b938b]">Price</dt>
                    <dd className="text-right font-bold text-white">{liquidationQuotedRange(shown)}</dd>
                    <dt className="text-[#8b938b]">Longs</dt>
                    <dd className="text-right font-bold text-white">{exactSize(shown.longUsd, unit)}</dd>
                    <dt className="text-[#8b938b]">Shorts</dt>
                    <dd className="text-right font-bold text-white">{exactSize(shown.shortUsd, unit)}</dd>
                    {timeframe && (
                      <>
                        <dt className="text-[#8b938b]">Timeframe</dt>
                        <dd className="text-right text-white">{timeframe}</dd>
                      </>
                    )}
                    {/* Whose bands these are, when they are not Sigma's: the
                        attribution the source's terms ask for. */}
                    {source && (
                      <>
                        <dt className="text-[#8b938b]">Source</dt>
                        <dd className="text-right text-white">
                          {source.url ? (
                            <a
                              href={source.url}
                              target="_blank"
                              rel="noopener noreferrer"
                              className={`underline decoration-[#8b938b] underline-offset-2 hover:text-[#4ade80] ${FOCUS}`}
                            >
                              {source.name}
                            </a>
                          ) : (
                            source.name
                          )}
                        </dd>
                      </>
                    )}
                  </dl>
                </div>
              </div>
            )}
          </>,
          pane
        )}
      {/* THE SIDE BANDS' CARD: the mockup's `.liq-card`, px for px, less its
          trader count (the model has none) and its marker buttons. One card,
          hidden until a band is under the pointer; the measuring pass fills
          and places it. z-[7], with the popover: over the fill dots, under
          the dropdowns. It takes no pointer: the chart under it is still
          the reader's to drag. */}
      {pane &&
        stripOn &&
        createPortal(
          <div
            ref={railLayerRef}
            aria-hidden
            data-liquidation-rail-hover
            className="pointer-events-none absolute left-0 top-0 z-[7] overflow-hidden"
          >
            {/* The card's box and its air are at the page's factor: the
                wrapper, which the pass places in the plot's own pixels, is
                the design's size times it, and the card inside is zoomed. */}
            <div
              ref={railCardRef}
              data-liquidation-rail-card
              className="absolute box-border"
              style={{ width: RAIL_CARD_W * scale, paddingRight: RAIL_CARD_GAP * scale, visibility: "hidden" }}
            >
              <div
                className="box-border rounded-[10px] border border-[#2c322c] bg-[#151815] p-3 shadow-[0_18px_48px_-12px_rgba(0,0,0,0.85)]"
                style={{ zoom: scale }}
              >
                <div className="whitespace-nowrap text-[11px] font-semibold leading-[17px] text-[#8b938b]">
                  Liq. risk · <span data-rail-range className="tabular-nums text-white" />
                </div>
                <div data-rail-size className="mt-1 text-[16px] font-extrabold leading-[22px] tabular-nums text-white" />
                <div
                  data-rail-side-row
                  className="mt-0.5 flex items-center gap-1.5 whitespace-nowrap text-[11px] font-semibold leading-[17px] text-[#c9d1c9]"
                >
                  <span data-rail-dot className="block h-1.5 w-1.5 flex-none rounded-full" />
                  <span data-rail-side />
                </div>
                <div data-rail-sum>
                  <div className="mt-2 flex items-baseline justify-between gap-2 border-t border-[#232723] pt-2">
                    <span data-rail-sum-label className="text-[11px] font-semibold leading-[17px] text-[#8b938b]" />
                    <span data-rail-sum-size className="text-[12px] font-bold leading-[18px] tabular-nums text-white" />
                  </div>
                  <div className="text-[10px] font-medium leading-[14px] text-[#646c64]">Of the bars shown</div>
                </div>
              </div>
            </div>
          </div>,
          pane
        )}
    </div>
  );
}
