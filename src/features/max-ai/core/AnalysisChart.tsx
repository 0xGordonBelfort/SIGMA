"use client";
// The live analysis chart at the top of the pre-trade card. It draws the SAME
// prices the checks ran on (CheckResult.levels) — entry, stop, target and the
// risk / reward bands between them — over the host's candles, with:
//   • a live head that eases toward the host's latest price tick
//   • EMA 9 / 21 / 50 on the price pane, RSI and MACD as panels underneath
//   • detected chart patterns and the ESTIMATED liquidation levels
// Above the plot sits ONE legend: every overlay is a small square in its own
// colour plus its name, and each is a real toggle button — filled square =
// drawn, hollow square and muted name = switched off. The only dashed stroke
// anywhere on the chart is the live-price line; every level, guide and
// pattern outline is solid, so a dash always means "the price now".
// It holds no data source of its own: candles, ticks, detections and the
// liquidation estimate all arrive as props, and a missing one is said so in
// words. It must never fetch, never sign, never invent a number, and never
// word anything as an instruction — detection, not advice.
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  CrosshairMode,
  LineStyle,
  createChart,
  type AutoscaleInfo,
  type IChartApi,
  type IPriceLine,
  type ISeriesApi,
  type Logical,
  type LogicalRange,
  type UTCTimestamp,
} from "lightweight-charts";
import { cn } from "../host";
import { COLUMN } from "../../perps/columnTheme";
import { COLOR, PILL_OFF, biasColor } from "../tokens";
import { fmtPrice } from "../format";
import { KIND_LABEL } from "../copy";
import type { Bar, Detection } from "../types";
import type { LiquidationMap } from "./analysisTypes";
import type { CheckResult } from "./riskCheck";
import { ema, last as lastDefined, macd, rsi } from "./indicators";
import { formatLiquidationUsd } from "./liquidation";
import {
  LAYERS_STORAGE_KEY,
  alignedPoints,
  barInterval,
  cleanBars,
  defaultLayers,
  definedPoints,
  easeStep,
  headSlot,
  isForming,
  labelWidth,
  layoutLiquidation,
  levelVisibility,
  parseStoredLayers,
  placeLabels,
  slideClear,
  throttleWait,
  timeToLogical,
  type LabelBox,
  type LayerKey,
  type LayerState,
  type LiqBar,
} from "./chartLayers";

export type ChartView = "candles" | "line";
const VIEW_KEY = "maxai:pretrade-chart-view";
/** Candles kept in view; the reader can still pan and zoom. */
const VISIBLE_BARS = 80;
/** Floor for every right price scale, so the three plots start out aligned.
 *  The panels are then matched to the main scale's real width in measure(). */
const SCALE_MIN_WIDTH = 56;
/** Room a panel gains when it is the bottom-most chart and carries the time
 *  axis, so its plot keeps the same height either way. */
const TIME_AXIS_H = 22;
const RSI_H = 56;
const MACD_H = 64;
const RSI_PERIOD = 14;
const MACD_COLOR = "#38bdf8";
const SIGNAL_COLOR = "#eab308";

const EMAS = [
  { key: "ema9", period: 9, color: "#eab308" },
  { key: "ema21", period: 21, color: "#38bdf8" },
  { key: "ema50", period: 50, color: "#c084fc" },
] as const;
type EmaKey = (typeof EMAS)[number]["key"];

/** One entry of the legend above the chart. */
interface LegendEntry {
  key: LayerKey;
  /** What the button shows. */
  label: string;
  /** What the button is called aloud and in its tooltip. */
  name: string;
  /** One square per colour the overlay draws in (patterns have a green and
   *  a red side). Liquidations take one neutral square: their sides, green
   *  for longs and red for shorts, are named in the notes under the chart. */
  colors: string[];
  /** The ticket has no such level, so there is nothing to switch. The entry
   *  stays in the row so it does not jump as the reader types. */
  unset?: boolean;
}

/** The square that keys an overlay. Filled = drawn; hollow = switched off, so
 *  on/off is told by shape as well as by colour. */
function Swatch({ color, on }: { color: string; on: boolean }) {
  return (
    <span
      aria-hidden
      className="box-border h-2 w-2 shrink-0 rounded-[2px] border"
      style={{ borderColor: color, background: on ? color : "transparent" }}
    />
  );
}

interface Band {
  key: string;
  top: number;
  height: number;
  className: string;
}
interface ZoneRect {
  key: string;
  x: number;
  y: number;
  w: number;
  h: number;
  color: string;
}
interface PatternShape {
  id: string;
  color: string;
  lines: string[];
  /** Detections without an outline (sentiment) are a shaded time span. */
  span: { x: number; w: number } | null;
  zones: ZoneRect[];
}
interface PatternLabel extends LabelBox {
  text: string;
  color: string;
}
/** A liquidation bar with where its size label ended up: the distance of the
 *  label's right edge from the plot's right edge, or null for no label. */
/** Size of the text this file draws over the plot (pattern names and the
 *  liquidation "$… est." labels), in px: nothing a reader needs is under 10.
 *  The label boxes are measured with the same number, so it must be changed
 *  here and nowhere else. */
const OVERLAY_TEXT = 10;
interface LiqDrawn extends LiqBar {
  labelRight: number | null;
}
interface Overlay {
  width: number;
  height: number;
  bands: Band[];
  patterns: PatternShape[];
  labels: PatternLabel[];
  liq: LiqDrawn[];
}
const NO_OVERLAY: Overlay = { width: 0, height: 0, bands: [], patterns: [], labels: [], liq: [] };

/** A ticket price line as it stands on the chart, with what it was last told
 *  to show, so a later render can tell "move it" from "nothing changed". */
interface HeldLine {
  line: IPriceLine;
  price: number;
  color: string;
  title: string;
}
type LevelKey = "entry" | "stop" | "target";
/** The ticket's lines and the series they were created on. A line dies with
 *  its series, so lines held for another series are forgotten, not removed. */
interface LevelLines {
  series: unknown;
  held: Record<LevelKey, HeldLine | null>;
}
const noLines = (): LevelLines => ({ series: null, held: { entry: null, stop: null, target: null } });

/** The attribution logo as lightweight-charts 4.2 renders it: an anchor with
 *  this id, appended to the cell of the chart's last pane (35×19, 10px in from
 *  the pane's left and bottom edges). */
const LOGO_SELECTOR = "a#tv-attr-logo";
/** Clear space kept between the logo and any text of ours. */
const LOGO_PAD = 4;

/** The logo's rectangle in the overlay's own pixels, padded — the one thing on
 *  the plot that is not ours to move, so our text is placed around it. Read
 *  from the DOM rather than assumed, because it rides the pane's bottom edge
 *  (which moves with the time axis and the panel layout) and a library update
 *  may put it elsewhere. null when there is no logo to avoid. */
function logoObstacle(el: HTMLElement, width: number, height: number): LabelBox | null {
  const logo = el.querySelector<HTMLElement>(LOGO_SELECTOR);
  if (!logo) return null;
  const host = el.getBoundingClientRect();
  const r = logo.getBoundingClientRect();
  if (r.width <= 0 || r.height <= 0 || host.width <= 0 || host.height <= 0) return null;
  // Screen rects carry any scale an ancestor applies; the overlay is laid out
  // in unscaled pixels.
  const sx = el.offsetWidth / host.width || 1;
  const sy = el.offsetHeight / host.height || 1;
  const x = (r.left - host.left) * sx - LOGO_PAD;
  const y = (r.top - host.top) * sy - LOGO_PAD;
  const w = r.width * sx + LOGO_PAD * 2;
  const h = r.height * sy + LOGO_PAD * 2;
  if (x >= width || y >= height || x + w <= 0 || y + h <= 0) return null; // not over the plot
  return { id: "logo", x, y, w, h };
}

const chartBase = (el: HTMLElement, timeVisible: boolean, logo: boolean) => ({
  width: el.clientWidth || 1,
  height: el.clientHeight || 1,
  layout: {
    background: { color: "transparent" },
    textColor: COLOR.muted,
    fontSize: 10,
    attributionLogo: logo, // required by the lightweight-charts license, once
  },
  grid: {
    vertLines: { color: "rgba(255,255,255,0.028)" },
    horzLines: { color: "rgba(255,255,255,0.04)" },
  },
  timeScale: { visible: timeVisible, borderVisible: false, timeVisible: true, secondsVisible: false },
  crosshair: { mode: CrosshairMode.Normal },
});

const LINE_QUIET = {
  lineWidth: 1 as const,
  priceLineVisible: false,
  lastValueVisible: false,
  crosshairMarkerVisible: false,
};

/** MACD is a price difference, so its size follows the market's price. */
function fmtMacd(v: number): string {
  const a = Math.abs(v);
  if (a >= 1000) return v.toFixed(0);
  if (a >= 1) return v.toFixed(2);
  if (a === 0) return "0";
  return v.toPrecision(2);
}

export default function AnalysisChart({
  bars,
  result,
  detections,
  liquidation = null,
  liquidationState,
  livePrice = null,
  live = false,
  stale = false,
  symbol,
  compact = false,
  className,
}: {
  /** Candles from the host's live feed. `time` is unix SECONDS. */
  bars: Bar[];
  /** The graded ticket; its levels are the entry, stop and target drawn. */
  result: CheckResult;
  /** Chart patterns to draw. May be empty. */
  detections?: Detection[];
  /** The ESTIMATED liquidation map, or null when that source is not connected. */
  liquidation?: LiquidationMap | null;
  /** Why there is or is not a map, so the legend can tell "still being
   *  estimated" from "this market has none". Left out, it follows the map:
   *  "ready" with one, "unavailable" without. */
  liquidationState?: "loading" | "ready" | "unavailable";
  /** Latest mid price tick. null on mock surfaces: the head rests on the last close. */
  livePrice?: number | null;
  /** True when `bars` is a live feed; false labels the chart as demo data. */
  live?: boolean;
  /** The live feed's connection is down or not yet up, so the price shown may
   *  be old. Only read while `live`: the badge says so, the header price is
   *  muted, and the head rests on the host's last candle instead of moving as
   *  if ticks were still arriving. */
  stale?: boolean;
  symbol?: string;
  compact?: boolean;
  className?: string;
}) {
  // ── Reader's choices ─────────────────────────────────────────────────────
  const [view, setViewState] = useState<ChartView>("candles");
  const [overrides, setOverrides] = useState<Partial<LayerState>>({});
  /** The switches as of the last tap, not the last render: two legend taps
   *  can land before React renders between them, and the second must build
   *  on the first instead of undoing it. */
  const overridesRef = useRef<Partial<LayerState>>({});
  useEffect(() => {
    try {
      if (window.localStorage.getItem(VIEW_KEY) === "line") setViewState("line");
      const stored = parseStoredLayers(window.localStorage.getItem(LAYERS_STORAGE_KEY));
      overridesRef.current = stored;
      setOverrides(stored);
    } catch {
      // Storage can be blocked; the defaults apply.
    }
  }, []);
  const setView = (v: ChartView) => {
    setViewState(v);
    try {
      window.localStorage.setItem(VIEW_KEY, v);
    } catch {
      // The choice still applies for this visit.
    }
  };
  // Only the switches the reader flipped are stored, so the compact card
  // keeps its own defaults for everything they never touched.
  const layers = useMemo(() => ({ ...defaultLayers(compact), ...overrides }), [compact, overrides]);
  const toggleLayer = (k: LayerKey) => {
    const prev = overridesRef.current;
    const next = { ...prev, [k]: !(prev[k] ?? defaultLayers(compact)[k]) };
    overridesRef.current = next;
    setOverrides(next);
    try {
      window.localStorage.setItem(LAYERS_STORAGE_KEY, JSON.stringify(next));
    } catch {
      // The choice still applies for this visit.
    }
  };

  // ── Data, derived once per candle update ─────────────────────────────────
  const clean = useMemo(() => cleanBars(bars), [bars]);
  const series = useMemo(() => {
    const times = clean.map((b) => b.time as UTCTimestamp);
    const closes = clean.map((b) => b.close);
    return { times, closes, interval: barInterval(clean) };
  }, [clean]);
  const rsiValues = useMemo(() => rsi(series.closes, RSI_PERIOD), [series]);
  const macdValues = useMemo(() => macd(series.closes), [series]);
  const lastBar = clean[clean.length - 1] ?? null;
  const hasBars = clean.length > 0;
  const hasLive = livePrice != null && Number.isFinite(livePrice);
  const reconnecting = live && stale;
  // A tick held across a dropped connection is a number, not a feed: the
  // header may still print it (muted), the head must not animate toward it.
  const feedUp = hasLive && !reconnecting;

  const { entry, stop, target } = result.levels;
  const ratioOk = result.ratio != null && result.ratio >= 2;
  const stopValid = result.items.find((i) => i.key === "wrong")?.pass === true;

  // ── Refs the chart callbacks read (they outlive a render) ────────────────
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const rsiWrapRef = useRef<HTMLDivElement | null>(null);
  const macdWrapRef = useRef<HTMLDivElement | null>(null);
  const charts = useRef<{ main: IChartApi | null; rsi: IChartApi | null; macd: IChartApi | null }>({
    main: null,
    rsi: null,
    macd: null,
  });
  // The series and the view it was built for travel together: the frame loop
  // can run between a render and its effects, and a candle update sent to a
  // line series throws.
  const mainRef = useRef<
    | { kind: "candles"; series: ISeriesApi<"Candlestick"> }
    | { kind: "line"; series: ISeriesApi<"Line"> }
    | null
  >(null);
  const emaRef = useRef<Partial<Record<EmaKey, ISeriesApi<"Line">>>>({});
  const rsiSeriesRef = useRef<ISeriesApi<"Line"> | null>(null);
  const macdSeriesRef = useRef<{
    hist: ISeriesApi<"Histogram">;
    macd: ISeriesApi<"Line">;
    signal: ISeriesApi<"Line">;
  } | null>(null);
  const linesRef = useRef<LevelLines>(noLines());
  /** Which levels the axis was last auto-fitted around. */
  const autoKeyRef = useRef<string | null>(null);
  const fitKeyRef = useRef<string | null>(null);
  /** Which of the three level switches were on at the last sync. */
  const shownKeyRef = useRef<string | null>(null);

  const includeRef = useRef<number[]>([]);
  // A level switched off is not drawn, so it must not hold the price axis
  // open either: only the levels on the chart are kept in view.
  const shownLevels = levelVisibility(layers);
  // As plain booleans, so the price-line effect re-runs on these three
  // switches only and not on every other legend tap.
  const { entry: showEntry, stop: showStop, target: showTarget } = shownLevels;
  includeRef.current = [
    shownLevels.entry ? entry : null,
    shownLevels.stop ? stop : null,
    shownLevels.target ? target : null,
  ].filter((v): v is number => v != null);
  const levelsRef = useRef({ entry, stop, target });
  levelsRef.current = { entry, stop, target };
  const barsRef = useRef(clean);
  barsRef.current = clean;
  const seriesRef = useRef(series);
  seriesRef.current = series;
  const detectionsRef = useRef(detections);
  detectionsRef.current = detections;
  const liquidationRef = useRef(liquidation);
  liquidationRef.current = liquidation;
  const layersRef = useRef(layers);
  layersRef.current = layers;
  const liveRef = useRef(live);
  liveRef.current = live;
  const mainAxis = !layers.rsi && !layers.macd;
  const mainAxisRef = useRef(mainAxis);
  mainAxisRef.current = mainAxis;

  /** Latest tick from the host — what the head eases toward. */
  const targetRef = useRef<number | null>(null);
  targetRef.current = feedUp ? livePrice : null;
  /** Where the head is drawn right now. */
  const easedRef = useRef<number | null>(null);
  const paintedRef = useRef<number | null>(null);
  /** Time slot of the line's head. Only ever moves forward between setData
   *  calls — the chart library refuses an update older than its last point. */
  const headTimeRef = useRef<number | null>(null);
  /** How far the live price has stretched the forming candle since the host
   *  last sent candles. Dropped the moment a new array arrives. */
  const wickRef = useRef<{ high: number; low: number } | null>(null);

  const [overlay, setOverlay] = useState<Overlay>(NO_OVERLAY);
  const overlaySigRef = useRef("");
  /** The header price: the host's real tick, refreshed ~10×/s so it can be
   *  read. It carries the market it was read for, so a tick from the market
   *  just left is never printed next to the new symbol. */
  const [shown, setShown] = useState<{ symbol: string | undefined; value: number } | null>(null);
  const shownAtRef = useRef(0);
  const shownSymbolRef = useRef(symbol);
  /** In Candles, once the last candle has closed: the live price as a line of
   *  its own, because that candle is no longer repainted. */
  const liveLineRef = useRef<IPriceLine | null>(null);
  /** A fit just asked of the main chart. The chart applies a range on its
   *  next frame, so until then its own answer is still the old range. */
  const pendingFitRef = useRef<LogicalRange | null>(null);
  const fitRaf = useRef(0);

  // ── Overlay geometry ─────────────────────────────────────────────────────
  // Everything laid over the plot is placed from the chart's own price→pixel
  // and index→pixel mappings, so it tracks every pan, zoom, tick and resize.
  const measure = useCallback(() => {
    const el = wrapRef.current;
    const chart = charts.current.main;
    const main = mainRef.current?.series;
    if (!el || !chart || !main) return;
    const ts = chart.timeScale();
    const scaleW = chart.priceScale("right").width();
    const width = Math.max(0, el.clientWidth - scaleW);
    const height = Math.max(0, el.clientHeight - (mainAxisRef.current ? ts.height() : 0));
    const y = (p: number | null) => (p == null ? null : main.priceToCoordinate(p));
    const { times, interval } = seriesRef.current;
    // Not timeToCoordinate: that only answers for a time a candle sits on, and
    // zones run past the last candle.
    const x = (t: number) => {
      const l = timeToLogical(times, t, interval);
      return l == null ? null : ts.logicalToCoordinate(l as Logical);
    };

    const bands: Band[] = [];
    const band = (key: string, a: number | null, b: number | null, className: string) => {
      const ya = y(a);
      const yb = y(b);
      if (ya == null || yb == null) return;
      const top = Math.max(0, Math.min(ya, yb));
      const bottom = Math.min(height, Math.max(ya, yb));
      if (bottom - top < 1) return;
      bands.push({ key, top, height: bottom - top, className });
    };
    const lv = levelsRef.current;
    const on = layersRef.current;
    // A band is drawn only between two lines that are both on the chart.
    const vis = levelVisibility(on);
    if (vis.riskBand) band("risk", lv.entry, lv.stop, "bg-[#fb7185]/[0.10]");
    if (vis.rewardBand) band("reward", lv.entry, lv.target, "bg-[#4ade80]/[0.10]");

    const patterns: PatternShape[] = [];
    const wanted: PatternLabel[] = [];
    const first = times[0];
    const lastTime = times[times.length - 1];
    if (on.patterns && first != null) {
      for (const d of detectionsRef.current ?? []) {
        // A detection made on other candles (another timeframe, an older
        // window) has nothing here to be drawn against.
        if (d.fromTime < first || d.fromTime > lastTime || d.toTime < first) continue;
        const color = biasColor(d.bias);
        let anchor: { x: number; y: number; t: number } | null = null;
        const lines: string[] = [];
        for (const line of d.outline) {
          const pts: string[] = [];
          for (const p of line) {
            const px = x(p.time);
            const py = y(p.price);
            if (px == null || py == null) continue;
            pts.push(`${px.toFixed(1)},${py.toFixed(1)}`);
            if (!anchor || p.time >= anchor.t) anchor = { x: px, y: py, t: p.time };
          }
          if (pts.length > 1) lines.push(pts.join(" "));
        }
        const x0 = x(d.fromTime);
        const x1 = x(d.toTime);
        const span =
          d.outline.length === 0 && x0 != null && x1 != null ? { x: x0, w: Math.max(0, x1 - x0) } : null;
        const zones: ZoneRect[] = [];
        d.zones.forEach((z, i) => {
          const zx0 = x(z.fromTime);
          const zx1 = x(z.toTime);
          const yHi = y(z.high);
          const yLo = y(z.low);
          if (zx0 == null || zx1 == null || yHi == null || yLo == null) return;
          zones.push({
            key: `${z.role}:${i}`,
            x: zx0,
            y: yHi,
            w: Math.max(0, zx1 - zx0),
            h: Math.max(2, yLo - yHi),
            color: z.role === "entry" ? color : COLOR.soft,
          });
        });
        if (lines.length === 0 && !span && zones.length === 0) continue;
        patterns.push({ id: d.id, color, lines, span, zones });
        const text = KIND_LABEL[d.kind];
        const w = labelWidth(text, OVERLAY_TEXT);
        const h = 13;
        // Just above and behind the pattern's last point, so the label does
        // not sit on the candles that come after it.
        if (anchor) wanted.push({ id: d.id, text, color, x: anchor.x - w, y: anchor.y - h - 4, w, h });
        else if (span) wanted.push({ id: d.id, text, color, x: span.x + 3, y: 3, w, h });
      }
    }
    // Re-read on every pass: the logo moves with the pane's bottom edge, and
    // every resize, view change and panel switch already ends up here.
    const logo = logoObstacle(el, width, height);
    const fixed = logo ? [logo] : [];

    const map = liquidationRef.current;
    const liqText: LabelBox[] = [];
    const liq: LiqDrawn[] = (on.liquidations && map ? layoutLiquidation(map.clusters, y, width, height) : []).map(
      (b) => {
        if (!b.labelled) return { ...b, labelRight: null };
        // Sized generously (the real text is narrower) so the estimate errs
        // toward keeping clear. The label names a price level, so it only
        // ever slides sideways — onto its own bar if need be — never to
        // another height. The measured string still carries the old " est."
        // suffix on purpose: copy-only change (founder 2026-11-23 — no
        // "Estimated"/"est." on liquidation views), the layout is unchanged.
        const w = labelWidth(`${formatLiquidationUsd(b.usd)} est.`, OVERLAY_TEXT);
        const natural = { id: b.key, x: width - b.width - 4 - w, y: b.top + b.height / 2 - 5, w, h: 10 };
        const box = slideClear(natural, width, fixed);
        if (box) liqText.push(box);
        return { ...b, labelRight: box ? width - box.x - box.w : null };
      }
    );

    // The liquidation labels are fixed to their levels, so the pattern names
    // give way to them as well as to the logo.
    const placed = placeLabels(wanted, width, height, 2, [...fixed, ...liqText]);
    const labels = placed.map((b) => ({ ...wanted.find((wl) => wl.id === b.id)!, ...b }));

    // The panels' plots must end where the main plot ends, whatever the
    // price labels of this market happen to measure.
    for (const panel of [charts.current.rsi, charts.current.macd]) {
      if (panel && scaleW > 0 && panel.priceScale("right").width() !== scaleW)
        panel.applyOptions({ rightPriceScale: { minimumWidth: scaleW } });
    }

    const next: Overlay = { width, height, bands, patterns, labels, liq };
    const sig = JSON.stringify(next);
    if (sig === overlaySigRef.current) return; // an unchanged frame costs no render
    overlaySigRef.current = sig;
    setOverlay(next);
  }, []);
  const measureRaf = useRef(0);
  const scheduleMeasure = useCallback(() => {
    cancelAnimationFrame(measureRaf.current);
    // Twice: the chart lays out on the frame after new data or a new size.
    measureRaf.current = requestAnimationFrame(() => {
      measure();
      measureRaf.current = requestAnimationFrame(measure);
    });
  }, [measure]);

  // ── Time scales in lock-step ─────────────────────────────────────────────
  // Every chart holds one entry per candle (the panels pad with whitespace),
  // so the same logical range means the same candles on all three.
  const link = useCallback((source: IChartApi) => {
    const handler = (range: LogicalRange | null) => {
      if (!range) return;
      for (const other of Object.values(charts.current)) {
        if (!other || other === source) continue;
        const cur = other.timeScale().getVisibleLogicalRange();
        // This comparison is the whole re-entrancy guard. A follower applies
        // the range on its NEXT frame and only then reports its own change,
        // so a flag held during this call would already be down again; what
        // ends the echo is that the follower, by then, is already here.
        if (cur && Math.abs(cur.from - range.from) < 1e-3 && Math.abs(cur.to - range.to) < 1e-3) continue;
        other.timeScale().setVisibleLogicalRange(range);
      }
    };
    source.timeScale().subscribeVisibleLogicalRangeChange(handler);
    return () => source.timeScale().unsubscribeVisibleLogicalRangeChange(handler);
  }, []);
  // Set in the same tick as the panel's data, so the panel never paints (and
  // never reports) a range of its own that the price pane would then follow.
  const followMain = useCallback((panel: IChartApi | null) => {
    const range = pendingFitRef.current ?? charts.current.main?.timeScale().getVisibleLogicalRange();
    if (panel && range) panel.timeScale().setVisibleLogicalRange(range);
  }, []);

  // ── The live head ────────────────────────────────────────────────────────
  /** The live price as its own dashed line and axis label (null removes it),
   *  standing in for the series' last-value line while that is frozen. */
  const setLiveLine = useCallback((price: number | null) => {
    const main = mainRef.current;
    if (!main) return;
    const line = liveLineRef.current;
    if (price == null) {
      if (!line) return;
      liveLineRef.current = null;
      main.series.removePriceLine(line);
      main.series.applyOptions({ priceLineVisible: true, lastValueVisible: true });
    } else if (line) {
      line.applyOptions({ price });
    } else {
      // Two labels at two prices would read as two last prices.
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
  // One update of the last point only. Candles: the host's open/high/low
  // stand, the close follows the eased price and the wick grows if the price
  // leaves the range — but only while that candle is still forming. Line: the
  // head point moves.
  const paintHead = useCallback((value: number) => {
    const main = mainRef.current;
    const all = barsRef.current;
    const bar = all[all.length - 1];
    if (!main || !bar) return;
    try {
      if (main.kind === "line") {
        const slot = liveRef.current
          ? headSlot(bar.time, seriesRef.current.interval, Date.now() / 1000)
          : bar.time;
        const t = Math.max(slot, headTimeRef.current ?? bar.time);
        headTimeRef.current = t;
        main.series.update({ time: t as UTCTimestamp, value });
      } else if (!liveRef.current || isForming(bar.time, seriesRef.current.interval, Date.now() / 1000)) {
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
        // The last candle has closed and the host has not sent the next one
        // (a candle boundary, or a thin market with no trades). It never
        // traded at the current price, so it goes back to the host's numbers
        // and the live price moves as a line of its own.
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
  }, [setLiveLine]);
  /** The live price is gone: the last point goes back to what the host sent,
   *  so nothing the head painted outlives the feed that painted it. */
  const restoreHead = useCallback(() => {
    const main = mainRef.current;
    const all = barsRef.current;
    const bar = all[all.length - 1];
    try {
      setLiveLine(null);
      if (main && bar && paintedRef.current != null) {
        if (main.kind === "line")
          main.series.update({ time: (headTimeRef.current ?? bar.time) as UTCTimestamp, value: bar.close });
        else
          main.series.update({
            time: bar.time as UTCTimestamp,
            open: bar.open,
            high: bar.high,
            low: bar.low,
            close: bar.close,
          });
      }
    } catch {
      // Mid-teardown; the next setData redraws.
    }
    wickRef.current = null;
    paintedRef.current = null;
  }, [setLiveLine]);

  // ── Main chart: created once per view ────────────────────────────────────
  useEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    const chart = createChart(el, {
      ...chartBase(el, mainAxisRef.current, true),
      rightPriceScale: {
        borderVisible: false,
        scaleMargins: { top: 0.12, bottom: 0.12 },
        minimumWidth: SCALE_MIN_WIDTH,
      },
      localization: { priceFormatter: (v: number) => fmtPrice(v).slice(1) },
    });
    // The registry object itself is stable; held here for the cleanup.
    const registry = charts.current;
    registry.main = chart;
    // Only the ticket's own prices widen the axis. Liquidation clusters and
    // pattern zones never do: a far one simply falls outside the view.
    const autoscaleInfoProvider = (original: () => AutoscaleInfo | null) => {
      const info = original();
      if (!info?.priceRange || includeRef.current.length === 0) return info;
      return {
        ...info,
        priceRange: {
          minValue: Math.min(info.priceRange.minValue, ...includeRef.current),
          maxValue: Math.max(info.priceRange.maxValue, ...includeRef.current),
        },
      };
    };
    const shared = {
      priceLineVisible: true,
      priceLineColor: COLOR.up,
      priceLineStyle: LineStyle.Dashed,
      priceLineWidth: 1 as const,
      lastValueVisible: true,
      priceFormat: { type: "price" as const, minMove: 0.00000001, precision: 8 },
      autoscaleInfoProvider,
    };
    mainRef.current =
      view === "candles"
        ? {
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
          }
        : {
            kind: "line",
            series: chart.addLineSeries({ ...shared, color: COLOR.up, lineWidth: 2, crosshairMarkerVisible: false }),
          };
    const unlink = link(chart);
    const ro = new ResizeObserver(() => {
      chart.applyOptions({ width: el.clientWidth, height: el.clientHeight });
      scheduleMeasure();
    });
    ro.observe(el);
    chart.timeScale().subscribeVisibleLogicalRangeChange(scheduleMeasure);
    return () => {
      cancelAnimationFrame(measureRaf.current);
      cancelAnimationFrame(fitRaf.current);
      pendingFitRef.current = null;
      unlink();
      ro.disconnect();
      chart.remove();
      registry.main = null;
      mainRef.current = null;
      liveLineRef.current = null; // went with the chart
      emaRef.current = {};
      linesRef.current = noLines(); // went with the chart
      autoKeyRef.current = null;
      shownKeyRef.current = null;
      fitKeyRef.current = null;
      headTimeRef.current = null;
      wickRef.current = null;
      paintedRef.current = null;
    };
  }, [view, link, scheduleMeasure]);

  // Candles in. The host's array always wins: it replaces everything drawn,
  // including whatever the live price had done to the forming candle. Only a
  // new market or timeframe resets the view, so an update never undoes the
  // reader's pan or zoom.
  useEffect(() => {
    const chart = charts.current.main;
    const main = mainRef.current;
    if (!chart || !main) return;
    const key = `${view}:${clean[0]?.time}:${clean[1]?.time}:${Math.round(Math.log10(clean[0]?.close || 1) * 4)}`;
    const fresh = fitKeyRef.current !== key;
    // A new market: the head starts on its price instead of sliding across
    // from the last market's.
    if (fresh) easedRef.current = null;
    wickRef.current = null;
    const bar = clean[clean.length - 1];
    headTimeRef.current = bar?.time ?? null;
    // Not while the tab is hidden: the frame loop is stopped then, so the
    // eased price is as old as the moment of hiding and would be painted onto
    // every candle that arrives meanwhile.
    const head = targetRef.current != null && !document.hidden ? easedRef.current : null;
    if (main.kind === "candles") {
      main.series.setData(
        clean.map((b) => ({ time: b.time as UTCTimestamp, open: b.open, high: b.high, low: b.low, close: b.close }))
      );
      // Straight back onto the eased price, so the close does not flick to
      // the candle's last trade and back on every candle update.
      if (head != null) paintHead(head);
      // Nothing of the head survived setData, so there is nothing to restore.
      else paintedRef.current = null;
    } else {
      // One point per candle; the last one is the head.
      main.series.setData(
        clean.map((b, i) => ({
          time: b.time as UTCTimestamp,
          value: i === clean.length - 1 && head != null ? head : b.close,
        }))
      );
      paintedRef.current = head;
    }
    if (fresh && clean.length > 0) {
      fitKeyRef.current = key;
      const fit = { from: Math.max(0, clean.length - VISIBLE_BARS), to: clean.length + 2 } as LogicalRange;
      chart.timeScale().setVisibleLogicalRange(fit);
      // The panels' data effects run right after this one and must follow
      // THIS range, not the one the chart still reports until its next frame.
      pendingFitRef.current = fit;
      cancelAnimationFrame(fitRaf.current);
      fitRaf.current = requestAnimationFrame(() => {
        pendingFitRef.current = null; // queued after the chart's own frame: applied by now
      });
    }
    scheduleMeasure();
  }, [clean, view, paintHead, scheduleMeasure]);

  // EMAs on the price pane. Null until an average has enough candles — those
  // entries are left out, never back-filled.
  useEffect(() => {
    const chart = charts.current.main;
    if (!chart) return;
    for (const e of EMAS) {
      const on = layers[e.key];
      let s = emaRef.current[e.key];
      if (on && !s) {
        s = chart.addLineSeries({ ...LINE_QUIET, color: e.color });
        emaRef.current[e.key] = s;
      }
      if (!on && s) {
        chart.removeSeries(s);
        delete emaRef.current[e.key];
      }
      if (on && s) s.setData(definedPoints(series.times, ema(series.closes, e.period)));
    }
  }, [series, view, layers.ema9, layers.ema21, layers.ema50]); // eslint-disable-line react-hooks/exhaustive-deps

  // Entry, stop and target lines — the ticket's own prices, as graded. On a
  // market ticket the entry is the last close and moves with nearly every
  // candle message, so a line that only moved is updated in place: removing
  // and recreating all three several times a second would flicker them and,
  // with the autoscale below, undo the reader's drag of the price axis.
  useEffect(() => {
    const main = mainRef.current?.series;
    if (!main) return;
    if (linesRef.current.series !== main) linesRef.current = { ...noLines(), series: main };
    const held = linesRef.current.held;
    // All three are solid: the live-price line is the only dashed line on the
    // chart, so a dash always means "the price now", never a ticket level.
    const shownNow: Record<LevelKey, boolean> = { entry: showEntry, stop: showStop, target: showTarget };
    const sync = (key: LevelKey, value: number | null, color: string, title: string) => {
      const cur = held[key];
      // Switched off in the legend is the same, to the chart, as not set.
      const price = shownNow[key] ? value : null;
      if (price == null) {
        if (cur) main.removePriceLine(cur.line);
        held[key] = null;
      } else if (!cur) {
        held[key] = {
          line: main.createPriceLine({
            price,
            color,
            lineWidth: 1,
            lineStyle: LineStyle.Solid,
            axisLabelVisible: true,
            title,
          }),
          price,
          color,
          title,
        };
      } else if (cur.price !== price || cur.color !== color || cur.title !== title) {
        cur.line.applyOptions({ price, color, title });
        held[key] = { line: cur.line, price, color, title };
      }
    };
    sync("entry", entry, COLOR.soft, "Entry");
    sync("stop", stop, COLOR.rose, stopValid ? "Stop" : "Stop · wrong side");
    sync(
      "target",
      target,
      ratioOk ? COLOR.up : COLOR.rose,
      result.ratio == null ? "Target" : `Target · ${result.ratio.toFixed(1)}:1`
    );
    // The axis is fitted again only when the set of levels really changes —
    // a stop or target moved, or the entry came or went. An entry drifting
    // with the last close is already inside the candles' own range.
    // The key is built from what is DRAWN, not from the raw ticket: a stop
    // typed while Stop is hidden moves nothing on the chart, so it must not
    // throw away the reader's own drag of the price axis.
    const autoKey = `${showEntry && entry != null}:${showStop ? stop : null}:${showTarget ? target : null}`;
    const shownKey = `${showEntry}:${showStop}:${showTarget}`;
    const toggled = shownKeyRef.current != null && shownKeyRef.current !== shownKey;
    shownKeyRef.current = shownKey;
    if (autoKeyRef.current !== autoKey) {
      autoKeyRef.current = autoKey;
      const scale = charts.current.main?.priceScale("right");
      // A legend tap changes what the axis has to keep in view, but only asks
      // for a fit if the scale is fitting already: a reader who dragged the
      // price axis keeps their range through a tap. An edited level always
      // fits, or the new line could sit off the plot.
      if (!toggled || scale?.options().autoScale) scale?.applyOptions({ autoScale: true });
    }
    // The risk / reward bands are measured from the entry, wherever it is now.
    scheduleMeasure();
  }, [
    entry,
    stop,
    target,
    stopValid,
    ratioOk,
    result.ratio,
    view,
    showEntry,
    showStop,
    showTarget,
    scheduleMeasure,
  ]);

  // ── RSI panel ────────────────────────────────────────────────────────────
  useEffect(() => {
    const el = rsiWrapRef.current;
    if (!layers.rsi || !el) return;
    const chart = createChart(el, {
      ...chartBase(el, false, false),
      rightPriceScale: {
        borderVisible: false,
        scaleMargins: { top: 0.08, bottom: 0.08 },
        minimumWidth: SCALE_MIN_WIDTH,
      },
      localization: { priceFormatter: (v: number) => v.toFixed(0) },
    });
    const s = chart.addLineSeries({
      ...LINE_QUIET,
      color: COLOR.soft,
      // RSI lives on 0–100 whatever the visible stretch happens to span.
      autoscaleInfoProvider: () => ({ priceRange: { minValue: 0, maxValue: 100 } }),
    });
    for (const price of [30, 70])
      s.createPriceLine({
        price,
        color: COLOR.faint,
        lineWidth: 1,
        // Solid and faint: dashes are kept for the live-price line alone.
        lineStyle: LineStyle.Solid,
        axisLabelVisible: true,
        title: "",
      });
    // The registry object itself is stable; held here for the cleanup.
    const registry = charts.current;
    registry.rsi = chart;
    rsiSeriesRef.current = s;
    const unlink = link(chart);
    const ro = new ResizeObserver(() => chart.applyOptions({ width: el.clientWidth, height: el.clientHeight }));
    ro.observe(el);
    return () => {
      unlink();
      ro.disconnect();
      chart.remove();
      registry.rsi = null;
      rsiSeriesRef.current = null;
    };
  }, [layers.rsi, link]);
  useEffect(() => {
    const s = rsiSeriesRef.current;
    if (!s) return;
    // One entry per candle (whitespace before the RSI exists), so the panel's
    // candle numbering is the price pane's.
    s.setData(alignedPoints(series.times, rsiValues));
    followMain(charts.current.rsi);
    scheduleMeasure();
  }, [series, rsiValues, layers.rsi, view, followMain, scheduleMeasure]);

  // ── MACD panel ───────────────────────────────────────────────────────────
  useEffect(() => {
    const el = macdWrapRef.current;
    if (!layers.macd || !el) return;
    const chart = createChart(el, {
      ...chartBase(el, true, false),
      rightPriceScale: {
        borderVisible: false,
        scaleMargins: { top: 0.12, bottom: 0.08 },
        minimumWidth: SCALE_MIN_WIDTH,
      },
      localization: { priceFormatter: fmtMacd },
    });
    const priceFormat = { type: "custom" as const, formatter: fmtMacd, minMove: 0.00000001 };
    const hist = chart.addHistogramSeries({ priceFormat, priceLineVisible: false, lastValueVisible: false });
    const macdLine = chart.addLineSeries({ ...LINE_QUIET, priceFormat, color: MACD_COLOR });
    const signal = chart.addLineSeries({ ...LINE_QUIET, priceFormat, color: SIGNAL_COLOR });
    // The registry object itself is stable; held here for the cleanup.
    const registry = charts.current;
    registry.macd = chart;
    macdSeriesRef.current = { hist, macd: macdLine, signal };
    const unlink = link(chart);
    const ro = new ResizeObserver(() => chart.applyOptions({ width: el.clientWidth, height: el.clientHeight }));
    ro.observe(el);
    return () => {
      unlink();
      ro.disconnect();
      chart.remove();
      registry.macd = null;
      macdSeriesRef.current = null;
    };
  }, [layers.macd, link]);
  useEffect(() => {
    const s = macdSeriesRef.current;
    if (!s) return;
    // One entry per candle on all three, as for the RSI.
    s.hist.setData(
      alignedPoints(
        series.times,
        macdValues.map((m) => m.hist)
      ).map((p) =>
        "value" in p ? { ...p, color: p.value >= 0 ? "rgba(74,222,128,0.55)" : "rgba(251,113,133,0.55)" } : p
      )
    );
    s.macd.setData(
      alignedPoints(
        series.times,
        macdValues.map((m) => m.macd)
      )
    );
    s.signal.setData(
      alignedPoints(
        series.times,
        macdValues.map((m) => m.signal)
      )
    );
    followMain(charts.current.macd);
    scheduleMeasure();
  }, [series, macdValues, layers.macd, view, followMain, scheduleMeasure]);

  // The time axis sits on the bottom-most chart only.
  useEffect(() => {
    charts.current.main?.applyOptions({ timeScale: { visible: mainAxis } });
    charts.current.rsi?.applyOptions({ timeScale: { visible: !layers.macd } });
    scheduleMeasure();
  }, [mainAxis, layers.rsi, layers.macd, view, scheduleMeasure]);

  // Layers that only change what is laid over the plot.
  useEffect(() => {
    scheduleMeasure();
  }, [detections, liquidation, layers.patterns, layers.liquidations, scheduleMeasure]);

  // ── One frame loop for the live head ─────────────────────────────────────
  // Runs only while there is a live price on a connected feed and the tab is
  // visible. It talks to the chart directly; React state changes only when
  // the price axis actually rescales (the overlay). The header price has its
  // own clock, below. A stale feed is treated as no live price at all: the
  // head goes back to the host's candle, and the eased price is dropped so
  // the first tick after the reconnect is a jump, not a slide from the old one.
  useEffect(() => {
    if (!feedUp || !hasBars) {
      easedRef.current = null;
      restoreHead();
      return;
    }
    let raf = 0;
    let prev = 0;
    let probe = "";
    let resumed = false;
    const frame = (now: number) => {
      raf = requestAnimationFrame(frame);
      const goal = targetRef.current;
      const main = mainRef.current;
      const all = barsRef.current;
      const bar = all[all.length - 1];
      if (goal == null || !main || !bar) return;
      // Capped so a long frame cannot be mistaken for elapsed easing time.
      const dt = prev ? Math.min(now - prev, 100) : 0;
      prev = now;
      const cur = easedRef.current;
      // A gap this wide is a different market or a reconnect, not a move to
      // animate across.
      const jump = cur == null || Math.abs(goal - cur) > Math.abs(goal) * 0.2;
      const next = jump ? goal : easeStep(cur, goal, dt);
      easedRef.current = next;
      const slotMoved =
        main.kind === "line" &&
        liveRef.current &&
        headSlot(bar.time, seriesRef.current.interval, Date.now() / 1000) > (headTimeRef.current ?? bar.time);
      // The candle closing is a change of the clock, not of the price: it
      // has to be noticed even while the price sits still.
      const closed =
        main.kind === "candles" &&
        liveRef.current &&
        !isForming(bar.time, seriesRef.current.interval, Date.now() / 1000);
      if (next !== paintedRef.current || slotMoved || closed !== (liveLineRef.current != null) || resumed)
        paintHead(next);
      resumed = false;
      // The head can push the autoscale; the bands and bars must follow it.
      const mark = `${main.series.priceToCoordinate(bar.open)}:${charts.current.main?.priceScale("right").width()}`;
      if (mark !== probe) {
        probe = mark;
        measure();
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
      // moment of hiding, and the wick was stretched by it. Both are dropped
      // so the head lands on the current tick and the forming candle is
      // repainted from the host's own high and low — never with a wick at a
      // price left over from before the tab was hidden.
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
  }, [feedUp, hasBars, view, paintHead, restoreHead, measure]);

  // ── The header price ─────────────────────────────────────────────────────
  // Its own throttle, independent of the chart: it keeps reading the host's
  // tick while candles are still loading, and it is cleared the moment the
  // live price goes away.
  useEffect(() => {
    if (!hasLive || livePrice == null) {
      setShown(null);
      return;
    }
    const tick = { symbol, value: livePrice };
    const show = () => {
      shownAtRef.current = performance.now();
      setShown(tick);
    };
    // Another market's first tick is shown at once, not held behind the last
    // market's.
    const wait = shownSymbolRef.current !== symbol ? 0 : throttleWait(shownAtRef.current, performance.now());
    shownSymbolRef.current = symbol;
    if (wait === 0) {
      show();
      return;
    }
    const id = window.setTimeout(show, wait);
    return () => window.clearTimeout(id);
  }, [livePrice, hasLive, symbol]);

  // ── Render ───────────────────────────────────────────────────────────────
  // A held tick is only printed for the market it was read on; otherwise the
  // prop itself, which is already the new market's.
  const price = hasLive ? (shown && shown.symbol === symbol ? shown.value : livePrice) : (lastBar?.close ?? null);
  const trend = result.items.find((i) => i.key === "trend");
  const rsiNow = lastDefined(rsiValues);
  const macdNow = macdValues[macdValues.length - 1] ?? null;
  // The legend's order is fixed and nothing is ever left out of it, so the
  // row keeps its shape whatever the ticket or the feeds hold.
  const legend: LegendEntry[] = [
    ...EMAS.map((e): LegendEntry => ({ key: e.key, label: `EMA ${e.period}`, name: `EMA ${e.period}`, colors: [e.color] })),
    { key: "entry", label: "Entry", name: "Entry", colors: [COLOR.soft], unset: entry == null },
    { key: "stop", label: "Stop", name: "Stop", colors: [COLOR.rose], unset: stop == null },
    { key: "target", label: "Target", name: "Target", colors: [ratioOk ? COLOR.up : COLOR.rose], unset: target == null },
    { key: "patterns", label: "Patterns", name: "Detected chart patterns", colors: [COLOR.up, COLOR.rose] },
    {
      key: "liquidations",
      label: "Liquidations",
      name: "Liquidation levels",
      // One neutral square: it only says shown or hidden. Which colour is
      // which side is said in words in the notes under the chart, never by
      // a pair of unlabelled squares.
      colors: [COLOR.muted],
    },
    // Panels, not lines: a neutral square.
    { key: "rsi", label: "RSI", name: `RSI ${RSI_PERIOD} panel`, colors: [COLOR.muted] },
    { key: "macd", label: "MACD", name: "MACD 12 26 9 panel", colors: [COLOR.muted] },
  ];

  return (
    <div className={cn("min-w-0", className)}>
      <div className="flex items-center justify-between gap-2">
        <span className="flex min-w-0 items-baseline gap-1.5">
          {symbol && <span className="truncate text-[11px] font-bold text-white">{symbol}</span>}
          <span
            className={cn(
              "text-[13px] font-extrabold tabular-nums",
              // Muted while the connection is down: this price may be old.
              reconnecting ? "text-[#8b938b]" : "text-white"
            )}
          >
            {fmtPrice(price)}
          </span>
          {reconnecting ? (
            <span
              title="The price feed is reconnecting; the price shown may be old"
              className="flex shrink-0 items-center gap-1 text-[10px] font-bold uppercase tracking-wide text-[#8b938b]"
            >
              {/* Steady, not pulsing: a pulse reads as ticks arriving. */}
              <span className="h-1.5 w-1.5 rounded-full bg-[#646c64]" />
              Reconnecting
            </span>
          ) : live ? (
            <span className="flex shrink-0 items-center gap-1 text-[10px] font-bold uppercase tracking-wide text-[#8b938b]">
              <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-[#4ade80]" />
              Live
            </span>
          ) : (
            <span className="shrink-0 rounded border border-[#232723] px-1 text-[10px] font-bold uppercase tracking-wide text-[#646c64]">
              Demo
            </span>
          )}
        </span>
        <span
          role="group"
          aria-label="Chart view"
          className="inline-flex shrink-0 items-center gap-0.5 rounded-lg border border-[#232723] bg-[#0e100e] p-0.5"
        >
          {(["candles", "line"] as const).map((v) => (
            <button
              key={v}
              type="button"
              aria-pressed={view === v}
              onClick={() => setView(v)}
              className={cn(
                "h-6 rounded-md px-2 text-[10.5px] font-bold capitalize transition-colors duration-150",
                view === v ? "bg-[#1e221e] text-white" : PILL_OFF
              )}
            >
              {v}
            </button>
          ))}
        </span>
      </div>

      {/* The one legend: each entry is the key AND the switch for its overlay. */}
      <div role="group" aria-label="Chart overlays" className="mt-1.5 flex flex-wrap gap-x-0.5 gap-y-0.5">
        {legend.map((l) => {
          const on = layers[l.key];
          const drawn = on && !l.unset;
          const label = l.unset
            ? // The stored switch still applies once the level exists, so say
              // so now rather than let a typed stop silently draw nothing.
              on
              ? `${l.name}: not set on this ticket.`
              : `${l.name}: not set on this ticket. Hidden when set.`
            : on
              ? `${l.name}: shown. Activate to hide.`
              : `${l.name}: hidden. Activate to show.`;
          return (
            <button
              key={l.key}
              type="button"
              title={label}
              aria-label={label}
              // No pressed state while the level does not exist: "pressed"
              // would announce an overlay that is not on the chart.
              aria-pressed={l.unset ? undefined : on}
              // aria-disabled, not disabled: the entry stays reachable and is
              // announced with its reason instead of vanishing from the row.
              aria-disabled={l.unset || undefined}
              onClick={() => {
                if (!l.unset) toggleLayer(l.key);
              }}
              className={cn(
                "inline-flex h-6 max-w-full items-center gap-1 rounded-md px-1 text-[10px] font-bold tabular-nums transition-colors duration-150",
                "focus:outline-none focus-visible:ring-2 focus-visible:ring-white",
                drawn ? "text-[#c9d1c9] hover:text-white" : "text-[#646c64]",
                l.unset ? "cursor-default" : !on && "hover:text-[#c9d1c9]"
              )}
            >
              <span className="flex shrink-0 items-center gap-0.5">
                {l.colors.map((c) => (
                  <Swatch key={c} color={l.unset ? COLOR.faint : c} on={drawn} />
                ))}
              </span>
              <span className="truncate">{l.unset ? `${l.label} (${on ? "not set" : "not set, off"})` : l.label}</span>
            </button>
          );
        })}
      </div>

      <div className={cn("relative mt-1.5 overflow-hidden", compact ? "h-[170px]" : "h-[220px]")}>
        <div ref={wrapRef} className="absolute inset-0" />
        {/* Everything drawn over the plot. Clipped to the plot so nothing
            covers the price axis, and it never catches the pointer. */}
        <div
          className="pointer-events-none absolute left-0 top-0 overflow-hidden"
          style={{ width: overlay.width, height: overlay.height }}
          aria-hidden
        >
          {overlay.bands.map((b) => (
            <div key={b.key} className={cn("absolute inset-x-0", b.className)} style={{ top: b.top, height: b.height }} />
          ))}
          {overlay.liq.map((b) => (
            <div key={b.key}>
              {/* Longs green, shorts red. A light fill so the candles and
                  the size label read through it. The only solid edge is the
                  1px LEFT end: these bars are 2 to 7px tall (2px at the
                  usual zoom), so a top and bottom edge would be the whole
                  bar and paint it as an opaque line. Never add one. */}
              <div
                className={cn(
                  "absolute right-0 border-l",
                  b.side === "long" ? "border-[#4ade80] bg-[#4ade80]/[0.22]" : "border-[#fb7185] bg-[#fb7185]/[0.22]"
                )}
                style={{ top: b.top, height: b.height, width: b.width }}
              />
              {b.labelRight != null && (
                <span
                  className={cn(
                    "absolute whitespace-nowrap text-[10px] font-bold leading-none tabular-nums",
                    b.side === "long" ? "text-[#4ade80]" : "text-[#fb7185]"
                  )}
                  // A halo in the card's colour, as the pattern names have:
                  // the figure stays readable over candles and over its bar.
                  style={{
                    right: b.labelRight,
                    top: b.top + b.height / 2 - 5,
                    textShadow: `0 0 2px ${COLUMN.card}, 0 0 2px ${COLUMN.card}, 0 0 3px ${COLUMN.card}`,
                  }}
                >
                  {formatLiquidationUsd(b.usd)}
                </span>
              )}
            </div>
          ))}
          {overlay.patterns.length > 0 && (
            <svg
              className="absolute left-0 top-0 animate-sigma-overlay-in"
              width={overlay.width}
              height={overlay.height}
            >
              {overlay.patterns.map((p) => (
                <g key={p.id}>
                  {p.span && (
                    <rect x={p.span.x} y={0} width={p.span.w} height={overlay.height} fill={p.color} opacity={0.05} />
                  )}
                  {p.zones.map((z) => (
                    <rect
                      key={z.key}
                      x={z.x}
                      y={z.y}
                      width={z.w}
                      height={z.h}
                      fill={z.color}
                      fillOpacity={0.06}
                      stroke={z.color}
                      strokeOpacity={0.4}
                      strokeWidth={1}
                    />
                  ))}
                  {p.lines.map((pts, i) => (
                    <polyline
                      key={i}
                      points={pts}
                      fill="none"
                      stroke={p.color}
                      strokeWidth={1.25}
                      strokeLinejoin="round"
                      strokeLinecap="round"
                      opacity={0.9}
                    />
                  ))}
                </g>
              ))}
              {overlay.labels.map((l) => (
                <text
                  key={l.id}
                  x={l.x + 3}
                  y={l.y + l.h - 2.5}
                  fontSize={OVERLAY_TEXT}
                  fontWeight={800}
                  fill={l.color}
                  // A card-coloured halo keeps the name readable over candles.
                  stroke={COLUMN.card}
                  strokeWidth={3}
                  paintOrder="stroke"
                  style={{ textTransform: "uppercase", letterSpacing: "0.04em" }}
                >
                  {l.text}
                </text>
              ))}
            </svg>
          )}
        </div>
        {!hasBars && (
          <p className="absolute inset-0 flex items-center justify-center text-[11.5px] text-[#8b938b]">
            Waiting for candles…
          </p>
        )}
      </div>

      {layers.rsi && (
        <div className="relative overflow-hidden" style={{ height: RSI_H + (layers.macd ? 0 : TIME_AXIS_H) }}>
          <div ref={rsiWrapRef} className="absolute inset-0" />
          <p className="pointer-events-none absolute left-1 top-0.5 text-[10px] font-bold tabular-nums text-[#8b938b]">
            RSI {RSI_PERIOD}
            <span className="ml-1 text-[#c9d1c9]">{rsiNow == null ? "—" : rsiNow.toFixed(1)}</span>
          </p>
        </div>
      )}
      {layers.macd && (
        <div className="relative overflow-hidden" style={{ height: MACD_H + TIME_AXIS_H }}>
          <div ref={macdWrapRef} className="absolute inset-0" />
          <p className="pointer-events-none absolute left-1 top-0.5 text-[10px] font-bold tabular-nums text-[#8b938b]">
            MACD 12 26 9
            <span className="ml-1" style={{ color: MACD_COLOR }}>
              {macdNow?.macd == null ? "—" : fmtMacd(macdNow.macd)}
            </span>
            <span className="ml-1" style={{ color: SIGNAL_COLOR }}>
              {macdNow?.signal == null ? "—" : fmtMacd(macdNow.signal)}
            </span>
          </p>
        </div>
      )}

      {/* Notes in words — the keys themselves are the legend above. */}
      <p className="mt-1 flex flex-wrap gap-x-2.5 gap-y-0.5 text-[10px] font-semibold text-[#8b938b]">
        {trend?.pass != null && (
          <span className={trend.pass ? "text-[#c9d1c9]" : "text-[#fb7185]"}>
            {trend.pass ? "With the trend" : "Against the trend"}
          </span>
        )}
        {layers.patterns && <span>Green outline = bullish pattern, red = bearish</span>}
        {layers.liquidations &&
          (liquidation ? (
            // The colour key is in words, in each side's own colour, for as
            // long as the layer is on: the legend square above is neutral.
            // Clusters outside the visible prices are said to be out of view.
            <>
              {overlay.liq.length > 0 ? (
                <span className="text-[#c9d1c9]">Liquidation levels</span>
              ) : (
                <span>No liquidation levels in this price range</span>
              )}
              <span>
                <span className="text-[#4ade80]">Green bars = long side</span>,{" "}
                <span className="text-[#fb7185]">red = short side</span>
              </span>
            </>
          ) : (liquidationState ?? "unavailable") === "loading" ? (
            <span>Liquidation levels loading…</span>
          ) : (
            <span>No liquidation levels for this market</span>
          ))}
      </p>
    </div>
  );
}
