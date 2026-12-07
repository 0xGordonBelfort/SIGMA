"use client";
// The standalone chart. Same engine and the same options as Sigma's expanded
// trading view (tradeViewV2/Tv2Chart.tsx): lightweight-charts, transparent
// background, #8b938b axis text at 11px, the faint white grid, #4ade80 /
// #dd6b76 candles with a dashed last-price line and a bottom volume band.
// It hands a ChartAdapter up so the Max AI overlay can draw on it.
//
// Chart tools (ChartTools.tsx) add EMA lines to the price pane and an RSI
// pane UNDER it (MACD was dropped from Max AI entirely, founder 2026-11-28).
// The pane is a separate chart instance whose time scale follows the price
// pane's. A pane leads the price pane ONLY while the
// reader is dragging or wheeling that pane; every other change of a pane's
// range (a new axis width, a resize, fresh data) is programmatic and is
// answered by putting the pane back on the price pane's range, never by moving
// the price pane.
//
// The price is drawn as candles or as a line through the closes (`view`). A
// change of view replaces the SERIES on the same chart — the chart instance,
// its adapter and the reader's visible range all stay.
//
// LIVE (`liveMode` with a finite `livePrice`): the last point is eased toward
// the latest price in ONE requestAnimationFrame loop that talks to the series
// with update() — never React state per frame, never setData per frame. The
// loop stops while the tab is hidden and on unmount; a candle that has closed
// is never repainted with a later price; a new `bars` array always wins; the
// head snaps instead of easing after the tab was hidden. With `liveMode` off
// `livePrice` is not read at all: every other timeframe moves only when its
// candle feed does. Following the newest candle while the reader has not
// panned away is the library's own right-edge tracking
// (shiftVisibleRangeOnNewBar, on by default) and is not re-implemented here.
//
// `underlay` is laid UNDER the price pane's canvases, in a box kept at the
// plot's size (no price axis, no time axis). The chart's background is
// transparent, so the grid, the candles and every line are painted over it.
// The box is measured only while there is something in it.
//
// THE PRICE SCALE (`scaleAuto`, `scaleMode`, `scaleInvert`,
// `scaleCandlesOnly`; founder, 2026-12-06): the caller says whether the scale
// fits what is in view, how the prices are written and spaced (as they are,
// in percent or indexed to 100 from the first candle in view, or on a
// logarithmic scale), whether they run downward, and whether the fit counts
// the candles alone or the indicator lines over them too; the library does
// the rest. A drag on the price axis is the
// library's own way of setting the scale by hand, and it switches the fit off
// without telling anyone, so after every press, wheel and double-click on the
// chart the scale's own setting is read back and a change is reported
// (`onScaleAuto`). `corner` is chrome laid in the corner where the two axes
// meet, in a box kept at that corner's size (the price axis's width by the
// time axis's height); `cornerPanel` is what that chrome opens, laid over
// the chart just above the corner and never taller than the chart.
//
// This file must never: recreate the price chart because a tool or the view
// was toggled (that would throw away the reader's pan and zoom and the
// overlay's adapter), fit on a live tick, compute an indicator itself
// (core/indicators.ts is the one implementation), or draw any analysis output
// — only candles and the arithmetic of candles.
import { useCallback, useEffect, useMemo, useRef } from "react";
import {
  CrosshairMode,
  LineStyle,
  PriceScaleMode,
  createChart,
  type AutoscaleInfo,
  type IChartApi,
  type IPriceLine,
  type ISeriesApi,
  type LogicalRange,
  type UTCTimestamp,
} from "lightweight-charts";
import type { Bar, ChartAdapter } from "../types";
import { COLOR } from "../tokens";
import { fmtPrice } from "../format";
import { createLightweightAdapter } from "../adapters/lightweightCharts";
import { rightGapBars } from "./chartGap";
import type { ReadoutStore } from "./readoutStore";
import {
  alignedPoints,
  barInterval,
  cleanBars,
  definedPoints,
  easeStep,
  headSlot,
  isForming,
} from "../core/chartLayers";
import { ema, last as lastDefined, rsi } from "../core/indicators";
import { CHART_TOOLS, type ChartToolKey, type ChartView } from "./ChartTools";
import { chartFontSize } from "./chartFont";
import { chartTickMarkFormatter, chartTimeFormatter } from "./chartTime";

/** The legacy toggle set (EMA 9 / EMA 21 under the chart). Kept as it was for
 *  the callers that still pass `indicators`; the full set is CHART_TOOLS. */
export const INDICATORS = [
  { key: "ema9", label: "EMA 9", color: "#eab308", period: 9 },
  { key: "ema21", label: "EMA 21", color: "#38bdf8", period: 21 },
] as const;
export type IndicatorKey = (typeof INDICATORS)[number]["key"];

const EMA_LINES: { key: ChartToolKey; period: number }[] = [
  { key: "ema9", period: 9 },
  { key: "ema21", period: 21 },
  { key: "ema50", period: 50 },
  { key: "ema200", period: 200 },
];
const toolColor = (key: ChartToolKey) => CHART_TOOLS.find((t) => t.key === key)!.color;

const RSI_PERIOD = 14;
const RSI_H = 64;
/** Room the bottom-most pane gives its time axis. */
const TIME_AXIS_H = 26;

const LINE_QUIET = {
  lineWidth: 1 as const,
  priceLineVisible: false,
  lastValueVisible: false,
  crosshairMarkerVisible: false,
};


/** How long after the reader's last touch a pane may still lead: covers the
 *  library's kinetic scroll after a flick. */
const LEAD_MS = 2000;
const sameRange = (a: LogicalRange, b: LogicalRange) =>
  Math.abs(a.from - b.from) < 1e-3 && Math.abs(a.to - b.to) < 1e-3;

/** The caller's scale mode as the library's. */
const SCALE_MODE = {
  regular: PriceScaleMode.Normal,
  log: PriceScaleMode.Logarithmic,
  percent: PriceScaleMode.Percentage,
  indexed: PriceScaleMode.IndexedTo100,
} as const;

const paneOptions = (el: HTMLElement) => ({
  width: el.clientWidth || 1,
  height: el.clientHeight || 1,
  layout: {
    background: { color: "transparent" },
    textColor: COLOR.muted,
    fontSize: 11,
    attributionLogo: false, // shown once, on the price pane
  },
  grid: {
    vertLines: { color: "rgba(255,255,255,0.028)" },
    horzLines: { color: "rgba(255,255,255,0.04)" },
  },
  timeScale: {
    visible: false,
    borderVisible: false,
    timeVisible: true,
    secondsVisible: false,
    // "9 AM", "12 PM", "23 Nov": the labels' text only (chartTime.ts).
    tickMarkFormatter: chartTickMarkFormatter,
    // A change of plot width (the axis being widened to match the price
    // pane's) rescales the bars instead of moving the range's left edge.
    lockVisibleTimeRangeOnResize: true,
  },
  crosshair: { mode: CrosshairMode.Normal },
});

type Charts = { main: IChartApi | null; rsi: IChartApi | null };
/** The price series, tagged so each update is given the shape it takes. */
type MainSeries =
  | { kind: "candles"; series: ISeriesApi<"Candlestick"> }
  | { kind: "line"; series: ISeriesApi<"Line"> };

export default function MaxChart({
  bars,
  indicators,
  tools,
  showVolume = true,
  showTimeAxis = true,
  includePrices,
  overlay,
  underlay,
  rightGap = 0,
  hover,
  plainAxis = false,
  onAdapter,
  view = "candles",
  liveMode = false,
  livePrice,
  scaleAuto = true,
  scaleMode = "regular",
  scaleInvert = false,
  scaleCandlesOnly = false,
  onScaleAuto,
  corner,
  cornerPanel,
  fontScale = 1,
}: {
  /** The factor the caller's page is drawn at (ChartStage's `scale`; 1 = as
   *  designed). The chart is never zoomed, so its own type — the price and
   *  time scales' labels, the crosshair's — is set to this factor of its
   *  11px here, no smaller than 8px (chartFont.ts). The scales size themselves
   *  to their type, so the plot takes what they give up. */
  fontScale?: number;
  /** The price scale fits the candles in view. False keeps the prices the
   *  reader set. */
  scaleAuto?: boolean;
  /** How the prices are written and spaced (ChartScale's ChartScaleMode). */
  scaleMode?: "regular" | "percent" | "indexed" | "log";
  /** Prices run downward. */
  scaleInvert?: boolean;
  /** The fit counts the candles alone: the indicator lines drawn over them
   *  (the EMAs) no longer widen it. False is how the chart always fitted. */
  scaleCandlesOnly?: boolean;
  /** The reader set the scale by hand on the chart itself (a drag on the
   *  price axis switches the fit off; a double-click there switches it on). */
  onScaleAuto?: (auto: boolean) => void;
  /** Laid in the corner where the price axis and the time axis meet. */
  corner?: React.ReactNode;
  /** Laid over the chart, right-aligned, its foot just above the corner. */
  cornerPanel?: React.ReactNode;
  /** Candles, or a line through the closes. */
  view?: ChartView;
  /** The LIVE timeframe is selected: the last point follows `livePrice`. */
  liveMode?: boolean;
  /** Latest live price. Read only while `liveMode` is on. */
  livePrice?: number | null;
  /** Prices the y-axis must keep in view — the selected detection's zones,
   *  which usually project beyond the candles. */
  includePrices?: number[];
  bars: Bar[];
  /** Legacy: EMA lines only. Ignored when `tools` is given. */
  indicators?: IndicatorKey[];
  /** The full tool set. When given it decides everything, the volume band
   *  included, and `indicators` / `showVolume` are not consulted. */
  tools?: ChartToolKey[];
  showVolume?: boolean;
  showTimeAxis?: boolean;
  /** Laid over the PRICE pane only (never over the RSI pane), so
   *  whatever draws through the adapter shares that pane's box exactly. */
  overlay?: React.ReactNode;
  /** Laid UNDER the candles, clipped to the price pane's plot (never under
   *  the axes or the RSI pane). Null or absent = no box, no work. */
  underlay?: React.ReactNode;
  /** The gap, in px, the fitted chart keeps between its newest candle and
   *  the price axis (chartGap.ts), for a page that draws beside the axis.
   *  0 or absent: the candles run to the axis, as they always did. */
  rightGap?: number;
  /** Where the chart writes the time of the candle under the pointer (null
   *  when the pointer is on none), for a readout drawn outside the chart. A
   *  store, so a pointer move renders that readout and nothing else. */
  hover?: ReadoutStore<number | null>;
  /** The price axis and the crosshair print prices with no thousands
   *  separator ("48800.00"), as the perps mockup's axis does: its labels
   *  are then narrow enough for the mockup's 66px axis. Absent: grouped
   *  ("48,800.00"), as the chart always printed them. */
  plainAxis?: boolean;
  onAdapter: (adapter: ChartAdapter | null) => void;
}) {
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const underRef = useRef<HTMLDivElement | null>(null);
  /** The adapter handed up, kept so the underlay's box hears the same changes. */
  const adapterRef = useRef<ChartAdapter | null>(null);
  const rsiWrapRef = useRef<HTMLDivElement | null>(null);
  const charts = useRef<Charts>({ main: null, rsi: null });
  /** The same series as mainRef, for the adapter (which only measures). */
  const priceRef = useRef<ISeriesApi<"Candlestick"> | ISeriesApi<"Line"> | null>(null);
  const mainRef = useRef<MainSeries | null>(null);
  /** The reader's range across a change of view (the series are replaced). */
  const keepRangeRef = useRef<LogicalRange | null>(null);
  // The live head. Refs, not state: they change on every frame.
  const targetRef = useRef<number | null>(null);
  const easedRef = useRef<number | null>(null);
  const paintedRef = useRef<number | null>(null);
  /** High / low of the forming candle as the head has stretched them. */
  const wickRef = useRef<{ high: number; low: number } | null>(null);
  /** The time slot the line's head point sits in (it may be one past the
   *  last delivered candle — see headSlot). */
  const headTimeRef = useRef<number | null>(null);
  /** Points on the line series, the head's extra slot included (0 = none set).
   *  Lets setMainData see that it is about to take a point away. */
  const linePointsRef = useRef(0);
  /** The live price as its own line, while the last candle is closed. */
  const liveLineRef = useRef<IPriceLine | null>(null);
  const volRef = useRef<ISeriesApi<"Histogram"> | null>(null);
  const emaRef = useRef<Partial<Record<ChartToolKey, ISeriesApi<"Line">>>>({});
  const rsiSeriesRef = useRef<ISeriesApi<"Line"> | null>(null);
  const onAdapterRef = useRef(onAdapter);
  onAdapterRef.current = onAdapter;
  const hoverRef = useRef(hover);
  hoverRef.current = hover;
  const plainAxisRef = useRef(plainAxis);
  plainAxisRef.current = plainAxis;
  const cornerRef = useRef<HTMLDivElement | null>(null);
  const onScaleAutoRef = useRef(onScaleAuto);
  onScaleAutoRef.current = onScaleAuto;
  const scaleAutoRef = useRef(scaleAuto);
  scaleAutoRef.current = scaleAuto;
  const fitKeyRef = useRef<string | null>(null);
  const includeRef = useRef<number[]>([]);
  includeRef.current = includePrices ?? [];
  const includeKey = (includePrices ?? []).join(",");
  /** The overlay's subscribers. The library reports pans, zooms and width
   *  changes itself, but NOT a change of the pane's height — which is exactly
   *  what adding or removing a pane is — so those are reported from here. */
  const adapterSubs = useRef(new Set<() => void>());
  const scaleWidthRef = useRef(0);
  /** Set when the series changes: the shared axis width is a floor, so it is
   *  dropped and measured again or it could only ever grow. */
  const remeasureRef = useRef(false);
  /** The pane the reader's hand is on, if any (see the header). */
  const leadRef = useRef<{ chart: IChartApi | null; down: boolean; until: number }>({
    chart: null,
    down: false,
    until: 0,
  });
  // With the tool set, the price pane keeps its candles in view when its plot
  // changes width (a pane's wider axis arriving or leaving). The legacy path
  // keeps the library's default.
  const lockRange = tools !== undefined;

  // One switchboard for both ways of asking: the tool list, or the legacy props.
  const activeKey = (tools ?? [...(indicators ?? []), ...(showVolume ? (["volume"] as const) : [])])
    .slice()
    .sort()
    .join(",");
  const active = useMemo(() => new Set(activeKey ? activeKey.split(",") : []), [activeKey]);
  const volumeOn = active.has("volume");
  const rsiOn = active.has("rsi");
  const emaKey = EMA_LINES.filter((e) => active.has(e.key))
    .map((e) => e.key)
    .join(",");

  // Strictly increasing times and finite numbers, or the library throws.
  const clean = useMemo(() => cleanBars(bars), [bars]);
  const times = useMemo(() => clean.map((b) => b.time as UTCTimestamp), [clean]);
  const closes = useMemo(() => clean.map((b) => b.close), [clean]);
  const cleanRef = useRef(clean);
  cleanRef.current = clean;
  const intervalRef = useRef<number | null>(null);
  intervalRef.current = useMemo(() => barInterval(clean), [clean]);
  const liveOn = liveMode && livePrice != null && Number.isFinite(livePrice);
  targetRef.current = liveOn ? (livePrice as number) : null;
  const hasBars = clean.length > 0;
  const rsiValues = useMemo(() => (rsiOn ? rsi(closes, RSI_PERIOD) : null), [closes, rsiOn]);

  // ── Panes in step with the price pane ────────────────────────────────────
  /** Price-axis widths equal on every pane (so the plots end at the same x),
   *  the panes on the price pane's visible range, and the overlay told. */
  const sync = useCallback((): boolean => {
    const { main, rsi: rsiPane } = charts.current;
    if (!main) return false;
    const panes = [rsiPane].filter((c): c is IChartApi => c != null);
    if (remeasureRef.current) {
      remeasureRef.current = false;
      if (scaleWidthRef.current !== 0) {
        scaleWidthRef.current = 0;
        for (const c of [main, ...panes]) c.applyOptions({ rightPriceScale: { minimumWidth: 0 } });
        // The natural widths exist only after the next paint: ask to be run again.
        return true;
      }
    }
    if (panes.length === 0) {
      if (scaleWidthRef.current !== 0) {
        scaleWidthRef.current = 0;
        main.applyOptions({ rightPriceScale: { minimumWidth: 0 } });
      }
    } else {
      // The widest axis wins: a pane's labels can be wider than the price's.
      let w = main.priceScale("right").width();
      for (const p of panes) w = Math.max(w, p.priceScale("right").width());
      if (w > 0) {
        scaleWidthRef.current = w;
        for (const c of [main, ...panes])
          if (c.priceScale("right").width() !== w) c.applyOptions({ rightPriceScale: { minimumWidth: w } });
      }
      const range = main.timeScale().getVisibleLogicalRange();
      if (range)
        for (const p of panes) {
          const cur = p.timeScale().getVisibleLogicalRange();
          if (!cur || !sameRange(cur, range)) p.timeScale().setVisibleLogicalRange(range);
        }
    }
    adapterSubs.current.forEach((fn) => fn());
    return false;
  }, []);
  const syncRaf = useRef(0);
  const scheduleSync = useCallback(() => {
    cancelAnimationFrame(syncRaf.current);
    // Twice: the chart lays out on the frame after new data or a new size.
    // (And twice more after a width reset, which needs a paint of its own.)
    const step = (left: number) => {
      syncRaf.current = requestAnimationFrame(() => {
        const next = sync() ? 2 : left - 1;
        if (next > 0) step(next);
      });
    };
    step(2);
  }, [sync]);
  useEffect(() => () => cancelAnimationFrame(syncRaf.current), []);

  // Every chart holds one entry per candle (the panes pad with whitespace), so
  // the same logical range means the same candles on all of them.
  const link = useCallback((source: IChartApi) => {
    let busy = false;
    const handler = (range: LogicalRange | null) => {
      if (!range || busy) return;
      const main = charts.current.main;
      const lead = leadRef.current;
      const leading = source === main || (lead.chart === source && (lead.down || performance.now() < lead.until));
      busy = true;
      try {
        if (!leading) {
          // Nobody's hand is on this pane, so this change was not the reader's:
          // the pane goes back to the price pane's range and nothing travels up.
          const want = main?.timeScale().getVisibleLogicalRange();
          if (want && !sameRange(want, range)) source.timeScale().setVisibleLogicalRange(want);
          return;
        }
        for (const other of Object.values(charts.current)) {
          if (!other || other === source) continue;
          const cur = other.timeScale().getVisibleLogicalRange();
          // A follower that is already on this range is left alone, which
          // ends the echo.
          if (cur && sameRange(cur, range)) continue;
          other.timeScale().setVisibleLogicalRange(range);
        }
      } finally {
        busy = false;
      }
    };
    source.timeScale().subscribeVisibleLogicalRangeChange(handler);
    return () => {
      try {
        source.timeScale().unsubscribeVisibleLogicalRangeChange(handler);
      } catch {
        /* chart already removed */
      }
    };
  }, []);
  /** Marks a pane as led by the reader while a pointer is down on it, and for
   *  LEAD_MS after the last press, wheel or touch (the kinetic tail). */
  const trackLead = useCallback((el: HTMLElement, chart: IChartApi) => {
    const press = () => {
      leadRef.current = { chart, down: true, until: 0 };
    };
    const nudge = () => {
      const cur = leadRef.current;
      leadRef.current = { chart, down: cur.chart === chart && cur.down, until: performance.now() + LEAD_MS };
    };
    const release = () => {
      if (leadRef.current.chart === chart)
        leadRef.current = { chart, down: false, until: performance.now() + LEAD_MS };
    };
    el.addEventListener("pointerdown", press);
    el.addEventListener("touchstart", press, { passive: true });
    el.addEventListener("wheel", nudge, { passive: true });
    window.addEventListener("pointerup", release);
    window.addEventListener("pointercancel", release);
    window.addEventListener("touchend", release);
    return () => {
      el.removeEventListener("pointerdown", press);
      el.removeEventListener("touchstart", press);
      el.removeEventListener("wheel", nudge);
      window.removeEventListener("pointerup", release);
      window.removeEventListener("pointercancel", release);
      window.removeEventListener("touchend", release);
      if (leadRef.current.chart === chart) leadRef.current = { chart: null, down: false, until: 0 };
    };
  }, []);
  /** A new pane starts with the price pane's axis width, so its plot is the
   *  right width before it is given a range. */
  const paneAxisWidth = useCallback(
    () => Math.max(scaleWidthRef.current, charts.current.main?.priceScale("right").width() ?? 0),
    []
  );
  /** Set in the same tick as a pane's data, so the pane never paints a range
   *  of its own that the price pane would then follow. */
  const followMain = useCallback((pane: IChartApi | null) => {
    const range = charts.current.main?.timeScale().getVisibleLogicalRange();
    if (pane && range) pane.timeScale().setVisibleLogicalRange(range);
  }, []);

  // ── Price pane: created once, for the life of the component ──────────────
  useEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    const chart = createChart(el, {
      width: el.clientWidth || 1,
      height: el.clientHeight || 1,
      layout: {
        background: { color: "transparent" },
        textColor: COLOR.muted,
        fontSize: 11,
        attributionLogo: true, // required by the lightweight-charts license
      },
      grid: {
        vertLines: { color: "rgba(255,255,255,0.028)" },
        horzLines: { color: "rgba(255,255,255,0.04)" },
      },
      // "9 AM", "12 PM", "23 Nov" on the axis and the crosshair alike, in the
      // reader's own time zone: the labels' text only (chartTime.ts).
      timeScale: { borderVisible: false, timeVisible: true, secondsVisible: false, tickMarkFormatter: chartTickMarkFormatter },
      rightPriceScale: { borderVisible: false },
      crosshair: { mode: CrosshairMode.Normal },
      localization: {
        // Read at each label, so the page's choice holds without the chart
        // being rebuilt.
        priceFormatter: (v: number) => (plainAxisRef.current ? fmtPrice(v).slice(1).replace(/,/g, "") : fmtPrice(v).slice(1)),
        timeFormatter: chartTimeFormatter,
      },
    });
    const registry = charts.current;
    const subs = adapterSubs.current;
    registry.main = chart;
    const unlink = link(chart);
    const ro = new ResizeObserver(() => {
      chart.applyOptions({ width: el.clientWidth, height: el.clientHeight });
      // A pane opening or closing changes this pane's height and nothing else.
      scheduleSync();
    });
    ro.observe(el);
    const base = createLightweightAdapter(chart, () => priceRef.current);
    const adapter: ChartAdapter = {
      ...base,
      subscribe(onChange) {
        const off = base.subscribe(onChange);
        subs.add(onChange);
        return () => {
          subs.delete(onChange);
          off();
        };
      },
    };
    adapterRef.current = adapter;
    onAdapterRef.current(adapter);
    // The candle under the pointer, for the page's readout (`hover`).
    const onMove = (param: { time?: unknown }) => hoverRef.current?.set(typeof param.time === "number" ? param.time : null);
    chart.subscribeCrosshairMove(onMove);
    return () => {
      chart.unsubscribeCrosshairMove(onMove);
      hoverRef.current?.set(null);
      adapterRef.current = null;
      onAdapterRef.current(null);
      unlink();
      ro.disconnect();
      chart.remove();
      registry.main = null;
      priceRef.current = null;
      mainRef.current = null;
      liveLineRef.current = null;
      keepRangeRef.current = null;
      volRef.current = null;
      emaRef.current = {};
      fitKeyRef.current = null;
      scaleWidthRef.current = 0;
    };
  }, [link, scheduleSync]);

  // ── The underlay's box: the plot, and nothing but the plot ───────────────
  const hasUnderlay = underlay != null;
  useEffect(() => {
    const adapter = adapterRef.current;
    if (!hasUnderlay || !adapter) return;
    let last = "";
    const size = () => {
      const main = charts.current.main;
      const el = wrapRef.current;
      const box = underRef.current;
      if (!main || !el || !box) return;
      try {
        // The axes' sizes are the library's to say: the price axis widens with
        // its labels and the time axis leaves when a pane opens under this one.
        const w = Math.max(0, el.clientWidth - main.priceScale("right").width());
        const h = Math.max(0, el.clientHeight - main.timeScale().height());
        const next = `${w}:${h}`;
        if (next === last) return;
        last = next;
        box.style.width = `${w}px`;
        box.style.height = `${h}px`;
      } catch {
        /* mid-teardown */
      }
    };
    // Declared after the chart's own effect, so the adapter exists; and before
    // the underlay's own subscription, so the box is sized when it measures.
    const off = adapter.subscribe(size);
    // A drag or wheel on the price axis can widen it without any of those
    // notifications. The plot's own canvas changes size exactly then, so it is
    // watched too (the first canvas in the chart is the price pane's plot).
    const plot = charts.current.main?.chartElement().querySelector("canvas") ?? null;
    const ro = plot ? new ResizeObserver(size) : null;
    if (plot && ro) ro.observe(plot);
    size();
    return () => {
      off();
      ro?.disconnect();
    };
  }, [hasUnderlay]);

  // ── The price series: candles or a line, replaced when the view changes ──
  useEffect(() => {
    const chart = charts.current.main;
    if (!chart) return;
    const shared = {
      priceLineVisible: true,
      priceLineColor: COLOR.up,
      priceLineStyle: LineStyle.Dashed,
      priceLineWidth: 1 as const,
      lastValueVisible: true,
      priceFormat: { type: "price" as const, minMove: 0.00000001, precision: 8 },
      autoscaleInfoProvider: (original: () => AutoscaleInfo | null) => {
        const info = original();
        if (!info?.priceRange || includeRef.current.length === 0) return info;
        return {
          ...info,
          priceRange: {
            minValue: Math.min(info.priceRange.minValue, ...includeRef.current),
            maxValue: Math.max(info.priceRange.maxValue, ...includeRef.current),
          },
        };
      },
    };
    const main: MainSeries =
      view === "line"
        ? {
            kind: "line",
            series: chart.addLineSeries({ ...shared, color: COLOR.up, lineWidth: 2, crosshairMarkerVisible: false }),
          }
        : {
            kind: "candles",
            series: chart.addCandlestickSeries({
              ...shared,
              upColor: COLOR.up,
              downColor: COLOR.down,
              borderUpColor: COLOR.up,
              borderDownColor: COLOR.down,
              wickUpColor: COLOR.up,
              wickDownColor: COLOR.down,
            }),
          };
    mainRef.current = main;
    priceRef.current = main.series;
    const registry = charts.current;
    return () => {
      wickRef.current = null;
      headTimeRef.current = null;
      paintedRef.current = null;
      linePointsRef.current = 0;
      // On unmount the chart's own cleanup ran first and took every series
      // with it; there is nothing left to remove.
      if (registry.main !== chart) return;
      try {
        keepRangeRef.current = chart.timeScale().getVisibleLogicalRange();
        chart.removeSeries(main.series);
        // The volume band and the EMAs go too and are added back after the
        // new price series, so they keep their place in the drawing order
        // (lines over the candles, never under them).
        if (volRef.current) chart.removeSeries(volRef.current);
        for (const s of Object.values(emaRef.current)) if (s) chart.removeSeries(s);
      } catch {
        /* chart already removed */
      }
      volRef.current = null;
      emaRef.current = {};
      mainRef.current = null;
      priceRef.current = null;
      liveLineRef.current = null; // went with its series
    };
  }, [view]);

  /** The host's candles onto the price series, exactly as delivered. Whatever
   *  the live head had painted is gone after this: the host's bars win.
   *
   *  `head` is the eased live price when LIVE is ticking. In Line view it goes
   *  into the SAME setData call, in the slot the head belongs in, rather than
   *  being dropped here and added back by paintHead: the library moves a
   *  panned-away view one candle for every point taken off the end and does
   *  not move it back when the point returns, so drop-and-re-add walked the
   *  reader's view left on every candle message during the head's extra slot.
   *  When a point does have to come off (LIVE left, or the live price lost,
   *  during that slot) the reader's range is put back by hand. */
  const setMainData = useCallback((head: number | null = null) => {
    const main = mainRef.current;
    if (!main) return;
    const all = cleanRef.current;
    wickRef.current = null;
    headTimeRef.current = null;
    paintedRef.current = null;
    if (main.kind === "line") {
      const points = all.map((b) => ({ time: b.time as UTCTimestamp, value: b.close }));
      const bar = all[all.length - 1];
      if (head != null && bar) {
        const t = headSlot(bar.time, intervalRef.current, Date.now() / 1000);
        if (t > bar.time) points.push({ time: t as UTCTimestamp, value: head });
        else points[points.length - 1] = { time: bar.time as UTCTimestamp, value: head };
        headTimeRef.current = t;
        paintedRef.current = head;
      }
      const before = linePointsRef.current;
      const scale = charts.current.main?.timeScale();
      const range = before > points.length ? scale?.getVisibleLogicalRange() : null;
      main.series.setData(points);
      linePointsRef.current = points.length;
      // Only when the last point was off-screen: a view sitting on the right
      // edge is the library's to keep there.
      if (range && range.to < before - 1) scale?.setVisibleLogicalRange(range);
    } else
      main.series.setData(
        all.map((b) => ({
          time: b.time as UTCTimestamp,
          open: b.open,
          high: b.high,
          low: b.low,
          close: b.close,
        }))
      );
  }, []);

  // ── The live head ────────────────────────────────────────────────────────
  /** While the last candle is closed and the next has not been delivered, the
   *  live price is shown as a line of its own and the series' own last-price
   *  line is hidden: two labels at two prices would read as two last prices. */
  const setLiveLine = useCallback((price: number | null) => {
    const main = mainRef.current;
    if (!main) return;
    const line = liveLineRef.current;
    if (price == null) {
      if (!line) return;
      main.series.removePriceLine(line);
      liveLineRef.current = null;
      main.series.applyOptions({ priceLineVisible: true, lastValueVisible: true });
    } else if (line) {
      line.applyOptions({ price });
    } else {
      main.series.applyOptions({ priceLineVisible: false, lastValueVisible: false });
      liveLineRef.current = main.series.createPriceLine({
        price,
        color: COLOR.up,
        lineWidth: 1,
        lineStyle: LineStyle.Dashed,
        axisLabelVisible: true,
        title: "",
      });
    }
  }, []);
  /** One update of the last point only. Candles: the host's open stands, the
   *  close follows the eased price and the wick grows when the price leaves
   *  the range — but only while that candle is still forming. Line: the head
   *  point moves, and steps one slot on when the clock passes the candle's end
   *  so the line keeps extending until the next candle is delivered. */
  const paintHead = useCallback(
    (value: number) => {
      const main = mainRef.current;
      const all = cleanRef.current;
      const bar = all[all.length - 1];
      if (!main || !bar) return;
      const nowSec = Date.now() / 1000;
      try {
        if (main.kind === "line") {
          const t = Math.max(headSlot(bar.time, intervalRef.current, nowSec), headTimeRef.current ?? bar.time);
          headTimeRef.current = t;
          main.series.update({ time: t as UTCTimestamp, value });
          linePointsRef.current = all.length + (t > bar.time ? 1 : 0);
        } else if (isForming(bar.time, intervalRef.current, nowSec)) {
          setLiveLine(null);
          const wick = wickRef.current ?? { high: bar.high, low: bar.low };
          wick.high = Math.max(wick.high, value);
          wick.low = Math.min(wick.low, value);
          wickRef.current = wick;
          main.series.update({
            time: bar.time as UTCTimestamp,
            open: bar.open,
            high: wick.high,
            low: wick.low,
            close: value,
          });
        } else {
          // The last candle has closed and the next has not arrived (a candle
          // boundary, or a market with no trades). It never traded at the
          // current price, so it goes back to the host's numbers and the live
          // price moves as a line of its own.
          if (wickRef.current) {
            wickRef.current = null;
            main.series.update({
              time: bar.time as UTCTimestamp,
              open: bar.open,
              high: bar.high,
              low: bar.low,
              close: bar.close,
            });
          }
          setLiveLine(value);
        }
        paintedRef.current = value;
      } catch {
        // A frame that lands mid-teardown is skipped; the next setData redraws.
      }
    },
    [setLiveLine]
  );
  /** The live price is gone (or LIVE was left): the series goes back to what
   *  the host sent, so nothing the head painted outlives the feed. */
  const restoreHead = useCallback(() => {
    try {
      setLiveLine(null);
      if (paintedRef.current != null) setMainData();
    } catch {
      /* mid-teardown; the next setData redraws */
    }
    wickRef.current = null;
    headTimeRef.current = null;
    paintedRef.current = null;
  }, [setLiveLine, setMainData]);

  // Candles.
  useEffect(() => {
    const chart = charts.current.main;
    if (!chart || !mainRef.current) return;
    // In LIVE the head goes straight back on the host's bars at the price it
    // had reached, so a candle message is not a flicker — for the line, in the
    // one setData (see setMainData).
    const head = targetRef.current != null ? easedRef.current : null;
    setMainData(head);
    const keep = keepRangeRef.current;
    keepRangeRef.current = null;
    // Fit only when the SERIES changes (new market or timeframe), never on a
    // live tick — a fit on every update would undo the reader's pan and zoom.
    const key = `${clean[0]?.time}:${clean[1]?.time}:${Math.round(Math.log10(clean[0]?.close || 1) * 4)}`;
    if (fitKeyRef.current !== key) {
      fitKeyRef.current = key;
      remeasureRef.current = true;
      // THE NEWEST CANDLE STOPS SHORT OF THE PRICE AXIS where the page asks
      // for it (`rightGap`; chartGap.ts), so what is drawn beside the axis
      // (the liquidation side bands) has room. The library takes the gap in
      // bars and keeps it through the fit.
      const plot = chart.chartElement().clientWidth - chart.priceScale("right").width();
      chart.timeScale().applyOptions({ rightOffset: rightGap > 0 ? rightGapBars(clean.length, plot > 0 ? plot : null, rightGap) : 0 });
      chart.timeScale().fitContent();
    } else if (keep) {
      // Same candles on a new series (the view changed): the reader's pan and
      // zoom are put back as they were.
      chart.timeScale().setVisibleLogicalRange(keep);
    }
    // Candles: the forming candle's close and wick are one update of a point
    // that is already there, so no point is added or taken away.
    if (head != null) paintHead(head);
    scheduleSync();
  }, [clean, view, rightGap, setMainData, paintHead, scheduleSync]);

  // One frame loop for the live head. Runs only in LIVE with a price and
  // candles, and only while the tab is visible.
  useEffect(() => {
    if (!liveOn || !hasBars) {
      // Dropped so the first tick of the next LIVE spell is a jump, not a
      // slide from a price that may be minutes old.
      easedRef.current = null;
      restoreHead();
      return;
    }
    const subs = adapterSubs.current;
    let raf = 0;
    let prev = 0;
    let probe = "";
    let resumed = false;
    const frame = (now: number) => {
      raf = requestAnimationFrame(frame);
      const goal = targetRef.current;
      const main = mainRef.current;
      const all = cleanRef.current;
      const bar = all[all.length - 1];
      if (goal == null || !main || !bar) return;
      // Capped so a long frame cannot be mistaken for elapsed easing time.
      const dt = prev ? Math.min(now - prev, 100) : 0;
      prev = now;
      const cur = easedRef.current;
      // A gap this wide is another market or a reconnect, not a move to
      // animate across.
      const jump = cur == null || Math.abs(goal - cur) > Math.abs(goal) * 0.2;
      const next = jump ? goal : easeStep(cur, goal, dt);
      easedRef.current = next;
      const nowSec = Date.now() / 1000;
      // The clock passing the candle's end is a change too, and has to be
      // noticed while the price sits still.
      const slotMoved =
        main.kind === "line" && headSlot(bar.time, intervalRef.current, nowSec) > (headTimeRef.current ?? bar.time);
      const closed = main.kind === "candles" && !isForming(bar.time, intervalRef.current, nowSec);
      if (next !== paintedRef.current || slotMoved || closed !== (liveLineRef.current != null) || resumed)
        paintHead(next);
      resumed = false;
      // The head can push the autoscale, which the library reports to nobody:
      // whatever is laid over the plot (the overlay, the fill dots) is told.
      let mark = "";
      try {
        mark = `${main.series.priceToCoordinate(bar.open)}:${charts.current.main?.priceScale("right").width()}`;
      } catch {
        /* mid-teardown */
      }
      if (mark !== probe) {
        probe = mark;
        subs.forEach((fn) => fn());
      }
    };
    const start = () => {
      if (raf || document.hidden) return;
      prev = 0;
      raf = requestAnimationFrame(frame);
    };
    const stop = () => {
      cancelAnimationFrame(raf);
      raf = 0;
    };
    const onVisibility = () => {
      if (document.hidden) return stop();
      // Coming back is a jump, not a move: the eased price is as old as the
      // moment of hiding and the wick was stretched by it. Both are dropped,
      // so the head lands on the current tick and the forming candle is
      // repainted from the host's own high and low.
      easedRef.current = null;
      wickRef.current = null;
      resumed = true;
      start();
    };
    document.addEventListener("visibilitychange", onVisibility);
    start();
    return () => {
      stop();
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [liveOn, hasBars, view, paintHead, restoreHead]);

  // Volume band: a series added to and removed from the same chart.
  useEffect(() => {
    const chart = charts.current.main;
    if (!chart) return;
    if (volumeOn && !volRef.current) {
      const vol = chart.addHistogramSeries({
        priceFormat: { type: "volume" },
        priceScaleId: "",
        lastValueVisible: false,
        priceLineVisible: false,
      });
      vol.priceScale().applyOptions({ scaleMargins: { top: 0.78, bottom: 0 } });
      volRef.current = vol;
    }
    if (!volumeOn && volRef.current) {
      chart.removeSeries(volRef.current);
      volRef.current = null;
    }
    // The candles keep clear of the band while it is there.
    chart.priceScale("right").applyOptions({
      scaleMargins: volumeOn ? { top: 0.12, bottom: 0.26 } : { top: 0.12, bottom: 0.08 },
    });
    volRef.current?.setData(
      clean.map((b) => ({
        time: b.time as UTCTimestamp,
        value: Number.isFinite(b.volume) ? b.volume : 0,
        color: b.close >= b.open ? "rgba(74,222,128,0.5)" : "rgba(221,107,118,0.5)",
      }))
    );
    scheduleSync();
    // `view`: a change of view removed this series with the price series.
  }, [clean, volumeOn, view, scheduleSync]);

  // EMA lines on the price pane.
  useEffect(() => {
    const chart = charts.current.main;
    if (!chart) return;
    const on = new Set(emaKey ? emaKey.split(",") : []);
    for (const line of EMA_LINES) {
      let s = emaRef.current[line.key];
      if (on.has(line.key) && !s) {
        s = chart.addLineSeries({ ...LINE_QUIET, color: toolColor(line.key) });
        emaRef.current[line.key] = s;
      }
      if (!on.has(line.key) && s) {
        chart.removeSeries(s);
        delete emaRef.current[line.key];
        s = undefined;
      }
      // Nulls (not enough candles yet) are dropped, never drawn as zero.
      if (s) s.setData(definedPoints(times, ema(closes, line.period)));
    }
    // `view`: a change of view removed these lines with the price series.
  }, [times, closes, emaKey, view]);

  // ── RSI pane ─────────────────────────────────────────────────────────────
  useEffect(() => {
    const el = rsiWrapRef.current;
    if (!rsiOn || !el) return;
    const chart = createChart(el, {
      ...paneOptions(el),
      rightPriceScale: {
        borderVisible: false,
        scaleMargins: { top: 0.1, bottom: 0.1 },
        minimumWidth: paneAxisWidth(),
      },
      localization: { priceFormatter: (v: number) => v.toFixed(0), timeFormatter: chartTimeFormatter },
    });
    const s = chart.addLineSeries({
      ...LINE_QUIET,
      color: toolColor("rsi"),
      // RSI lives on 0–100 whatever the visible stretch happens to span.
      autoscaleInfoProvider: () => ({ priceRange: { minValue: 0, maxValue: 100 } }),
    });
    for (const price of [30, 70])
      s.createPriceLine({
        price,
        color: COLOR.faint,
        lineWidth: 1,
        lineStyle: LineStyle.Solid, // dashes are kept for the live-price line
        axisLabelVisible: true,
        title: "",
      });
    const registry = charts.current;
    registry.rsi = chart;
    rsiSeriesRef.current = s;
    const unlink = link(chart);
    const unlead = trackLead(el, chart);
    const ro = new ResizeObserver(() => chart.applyOptions({ width: el.clientWidth, height: el.clientHeight }));
    ro.observe(el);
    return () => {
      unlink();
      unlead();
      ro.disconnect();
      chart.remove();
      registry.rsi = null;
      rsiSeriesRef.current = null;
    };
  }, [rsiOn, link, trackLead, paneAxisWidth]);
  useEffect(() => {
    const s = rsiSeriesRef.current;
    if (!s || !rsiValues) return;
    // One entry per candle (whitespace before the RSI exists), so the pane's
    // candle numbering is the price pane's.
    s.setData(alignedPoints(times, rsiValues));
    followMain(charts.current.rsi);
    scheduleSync();
  }, [times, rsiValues, followMain, scheduleSync]);

  // The time axis sits on the bottom-most pane only.
  useEffect(() => {
    charts.current.main?.applyOptions({
      timeScale: { visible: showTimeAxis && !rsiOn, lockVisibleTimeRangeOnResize: lockRange },
    });
    charts.current.rsi?.applyOptions({ timeScale: { visible: showTimeAxis } });
    scheduleSync();
  }, [showTimeAxis, rsiOn, lockRange, scheduleSync]);

  // Re-run the autoscale when the prices to keep in view change.
  useEffect(() => {
    charts.current.main?.priceScale("right").applyOptions({ autoScale: true });
    priceRef.current?.applyOptions({});
  }, [includeKey]);

  // ── The type's size: the caller's page factor ────────────────────────────
  // After the charts exist (the effects above), and again whenever the
  // factor changes or the RSI pane comes or goes: a pane made later starts
  // at the design size like any other.
  useEffect(() => {
    const fontSize = chartFontSize(fontScale);
    charts.current.main?.applyOptions({ layout: { fontSize } });
    charts.current.rsi?.applyOptions({ layout: { fontSize } });
  }, [fontScale, rsiOn]);

  // ── The price scale: the caller's setting, and the reader's own hand ─────
  // Declared after the effect above, which fits the scale again: on mount the
  // caller's setting is the one that stands.
  useEffect(() => {
    charts.current.main?.priceScale("right").applyOptions({
      autoScale: scaleAuto,
      mode: SCALE_MODE[scaleMode],
      invertScale: scaleInvert,
    });
  }, [scaleAuto, scaleMode, scaleInvert]);
  // The indicator lines' part in the fit. With `scaleCandlesOnly` each EMA
  // line tells the scale it has nothing to fit; without it the line's own
  // values count, as they always did. Declared after the effect that makes
  // and removes those lines (same `emaKey`), so a line switched on later
  // takes the setting too.
  useEffect(() => {
    for (const s of Object.values(emaRef.current)) {
      s?.applyOptions({ autoscaleInfoProvider: scaleCandlesOnly ? () => null : undefined });
    }
  }, [scaleCandlesOnly, emaKey]);
  useEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    let frame = 0;
    // After the library has acted on the event: its own setting, read back.
    const read = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        const main = charts.current.main;
        if (!main) return;
        const auto = main.priceScale("right").options().autoScale;
        if (auto !== scaleAutoRef.current) onScaleAutoRef.current?.(auto);
      });
    };
    el.addEventListener("pointerup", read);
    el.addEventListener("dblclick", read);
    el.addEventListener("wheel", read, { passive: true });
    window.addEventListener("pointerup", read);
    return () => {
      cancelAnimationFrame(frame);
      el.removeEventListener("pointerup", read);
      el.removeEventListener("dblclick", read);
      el.removeEventListener("wheel", read);
      window.removeEventListener("pointerup", read);
    };
  }, []);

  // ── The corner's box: the price axis's width by the time axis's height ───
  const hasCorner = corner != null && showTimeAxis;
  useEffect(() => {
    const adapter = adapterRef.current;
    if (!hasCorner || !adapter) return;
    const size = () => {
      const box = cornerRef.current;
      const { main, rsi: rsiPane } = charts.current;
      if (!main || !box) return;
      try {
        // The time axis is on the bottom-most pane.
        const axis = rsiPane ?? main;
        const w = Math.max(main.priceScale("right").width(), axis.priceScale("right").width());
        box.style.width = `${w}px`;
        box.style.height = `${axis.timeScale().height() || TIME_AXIS_H}px`;
      } catch {
        /* mid-teardown */
      }
    };
    const off = adapter.subscribe(size);
    size();
    return off;
  }, [hasCorner, rsiOn]);

  const rsiNow = rsiValues ? lastDefined(rsiValues) : null;
  const axisH = showTimeAxis ? TIME_AXIS_H : 0;
  const PANE_LABEL =
    "pointer-events-none absolute left-1.5 top-0.5 text-[10px] font-bold tabular-nums text-[#8b938b]";

  return (
    // The outer box keeps its height: the price pane gives way to the panes.
    <div className="absolute inset-0 flex flex-col overflow-hidden">
      <div className="relative min-h-[96px] flex-1">
        {/* Before the chart in the DOM, so the chart's canvases paint over it. */}
        {hasUnderlay && (
          <div ref={underRef} className="pointer-events-none absolute left-0 top-0 overflow-hidden">
            {underlay}
          </div>
        )}
        <div ref={wrapRef} className="absolute inset-0" />
        {overlay}
      </div>
      {rsiOn && (
        <div
          className="relative min-h-[40px] shrink overflow-hidden border-t border-[#232723]"
          style={{ height: RSI_H + axisH }}
        >
          <div ref={rsiWrapRef} className="absolute inset-0" />
          <p className={PANE_LABEL}>
            RSI {RSI_PERIOD}
            <span className="ml-1 text-[#c9d1c9]">{rsiNow == null ? "—" : rsiNow.toFixed(1)}</span>
          </p>
        </div>
      )}
      {/* Where the two axes meet, at the foot of the bottom-most pane. Not
          clipped by the outer box's overflow: what it opens, it opens upward
          over the chart, inside the box. */}
      {hasCorner && (
        <div ref={cornerRef} data-chart-corner className="absolute bottom-0 right-0 z-20" style={{ width: 0, height: TIME_AXIS_H }}>
          {corner}
        </div>
      )}
      {hasCorner && cornerPanel != null && (
        <div className="absolute right-0 top-1 z-30 flex flex-col justify-end" style={{ bottom: TIME_AXIS_H + 4 }}>
          {cornerPanel}
        </div>
      )}
    </div>
  );
}
