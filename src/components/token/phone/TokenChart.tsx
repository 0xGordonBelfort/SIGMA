"use client";

// The phone token page's chart, drawn to the founder's reference screenshots
// (2026-12-22/23: "Follow these screenshots exactly"). An SVG, not the trade
// view's chart library: the reference is a bare line on the page ground with
// a few price labels, a dashed line at the last value with its tag, and four
// time labels, and every one of those sits at a measured place.
//
// Measured off the reference (a 393px-wide screen), from the chart's top:
//   the line runs from the left edge to 77.5px short of the right edge;
//   price labels begin 58px from the right edge (so do the strips' scales)
//   and, like every label of the chart, are 10px (a 7px capital);
//   the tag begins 64px from the right edge, 20 tall and as wide as its
//   figure (42 for "$384K", 48 for "$410.2K");
//   time labels sit 13px above the bottom, at four fixed places along the line;
//   the chart is 281px tall on the token page and fills the expanded view.
// The colours are Sigma's own (up green, down rose, as the homepage rows).
// The tag follows the LAST tick (up green, down rose), not the window's move:
// the reference shows a green line under an orange tag and the reverse.
//
// ── WHAT IT CAN DRAW ──
//   line or candles         the first button of the range row
//   volume                  bars along the foot of the plot
//   buys and sells          a disc on the line at each trade's moment, with
//                           its letter: B for a buy, S for a sell (founder,
//                           2026-12-23, of the small dots first drawn on the
//                           token page: "They are too small. There should be
//                           a B and a S present inside the bubble to show
//                           bought and sold."). One disc for every chart: the
//                           holder drawer's, measured off his reference
//   indicators              the reference sheet's seven (chartIndicators.ts):
//                           the three EMAs, Bollinger Bands and VWAP over the
//                           plot; RSI and MACD each in a strip under it
//   average entry           a dashed line at the viewer's own entry
//   a holder's own trades   `lettered`, the drawer a holder's row opens
//                           (HolderDrawer.tsx): their buys and sells are the
//                           discs, and their average entry is a dashed line
//                           with its name in a pill at one end and its figure
//                           in a pill at the other
//   drawings                the reference sheet's six tools (chartDrawings.ts)
// Each is on or off by the "Toggle displays" sheet; which indicators, by the
// "Indicators" sheet.
//
// Nothing is drawn that was not read or computed from what was read: a token
// with no trades of its own has no trade marks, a viewer with no recorded
// entry has no entry line, and an indicator without enough candles behind it
// draws nothing rather than a line that only looks like it.
//
// ── DRAWING ──
// With a tool chosen, the plot takes the finger: each tap places one of the
// tool's points (a custom drawing follows the finger instead), and the
// drawing is handed up when it has all of them. With no tool, in the
// expanded view, a tap on a drawing selects it, and a selected drawing
// follows the finger to a new place. Points are kept as a moment and a
// value, never as pixels (chartDrawings.ts says why).
//
// ── READING THE CHART ──
// Founder, 2026-12-23: "Make sure the indicators and tools work the way they
// would on any chart." With no tool in hand, a finger held on the plot and
// moved along it reads the chart: a line at the candle under it, that
// candle's value and time above it, and the strips' readings at that candle
// in place of their latest. Lifting the finger puts everything back. On the
// token page the plot still lets the page scroll up and down under it; in
// the expanded view, where nothing scrolls, it takes the finger whole.

import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import {
  FIB_LEVELS,
  drawingAt,
  drawingSegments,
  fibValue,
  toolOf,
  type DrawPoint,
  type Drawing,
  type DrawingKind,
  type Pt,
} from "./chartDrawings";
import { INDICATORS, bollinger, ema, macd, rsi, sessionVwap, type IndicatorKey, type Series } from "./chartIndicators";
import { LIVE_LEAD, chartScale, liveWindow, studyReadout, timeLabel, tradeDiscs, usdAxis, usdCompact3, type ChartPoint } from "./phoneTokenMath";
import { ChartGrid } from "./ChartGrid";
import { domainTicks } from "./targetPick";

export const HEIGHT = 281;
export const PLOT_TOP = 18;
/** Under the plot: the time labels' row. */
export const FOOT = 33;
export const RIGHT_GUTTER = 77.5;
/** Where the four time labels stand, as fractions of the line's width. */
export const TIME_AT = [0.074, 0.344, 0.611, 0.881];
/** One indicator strip (RSI, MACD) under the plot. Measured off the founder's
 *  reference of the chart "with indicators turned on" (2026-12-23): each is
 *  63px tall, its name and readings written over its top-left corner.
 *    RSI   100 at the strip's top, 0 at its foot; dashed lines at 70 and 30
 *          (4 on, 3 off) with a tint between them; a scale of 100 / 70 / 50 /
 *          30 / 0, the two ends pulled 6px inside the strip.
 *    MACD  fitted to its own highest and lowest reading (zero included), in
 *          the 40px that start 20px down; a solid line at zero; histogram
 *          bars seven-eighths of a candle wide, bright while they grow away
 *          from zero and dim while they fall back to it.
 *  Lines are 2.5px in the strips and over the plot; strip text is 10px, its
 *  baseline 14.7px under the strip's top. */
const PANE_H = 63;
const MACD_TOP = 20;
const MACD_SPAN = 40;
/** From the foot of the last strip down to the chart's foot (the time labels
 *  sit closer under a strip than under the bare plot). */
const STACK_FOOT = 24;
/** Where the price scale's labels, and the strips' own, begin. */
export const SCALE_X = 58;
/** Where the last value's tag begins. */
export const TAG_X = 64;
/** The holder drawer's average entry (see `lettered`): its pills' height,
 *  where the name's pill begins, and how wide that pill is. */
const ENTRY_PILL_H = 21;
const ENTRY_PILL_X = 2.5;
const ENTRY_NAME_W = 71;

const UP = "#4ade80";
const DOWN = "#fb7185";
const AXIS = "#6b6c76";
const INK = "#e4e4e7";
const ACCENT = "#4de6fb";
/** The reader's own notes on the chart (the levels they have set): the page's
 *  secondary grey. */
const NOTE = "#9899a3";

/** MACD's signal line (the reference draws it orange beside the blue line). */
const SIGNAL = "#ff8649";
/** The strips' own lines: RSI's dashed 70 and 30, MACD's zero. */
const GUIDE = "#474b52";

const colorOf = (key: IndicatorKey) => INDICATORS.find((i) => i.key === key)?.color ?? INK;

/** One strip under the plot, ready to draw. */
interface Strip {
  key: string;
  top: number;
  /** Its name, then its readings, on the strip's first line: the latest, or
   *  those of the candle being read (its index in the window). */
  title: string;
  read: (at: number | null) => { text: string; color: string }[];
  lines: { d: string; color: string }[];
  guides: { y: number; dashed: boolean }[];
  /** RSI's shaded middle, between 70 and 30. */
  band: { y: number; h: number; color: string } | null;
  /** Its own scale, at the right. */
  labels: { y: number; text: string }[];
  /** MACD's histogram. `strong` is a bar standing further from zero than the
   *  one before it; the reference draws those bright and the rest dim. */
  bars: { x: number; y: number; h: number; up: boolean; strong: boolean }[];
  barWidth: number;
}

export interface ChartShow {
  buys: boolean;
  sells: boolean;
  volume: boolean;
  indicators: boolean;
  drawings: boolean;
  avgEntry: boolean;
}

export interface TradeMark {
  t: number;
  side: "buy" | "sell";
}

const newId = () => `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;

export function TokenChart({
  points,
  history,
  candles,
  spanMs,
  live,
  emptyText,
  height: fixedHeight,
  show,
  indicators,
  trades,
  avgEntry,
  drawings,
  tool,
  onDrawn,
  onMoved,
  editable,
  selected,
  onSelect,
  domain,
  onPlot,
  axisText,
  tagText: tagTextOf,
  levels,
  lettered,
}: {
  /** The window's candles, oldest first. Null while loading; empty when
   *  nothing traded. */
  points: ChartPoint[] | null;
  /** The same candles with their run-up, for indicators. */
  history?: ChartPoint[] | null;
  /** Draw candles in place of the line. */
  candles: boolean;
  /** How wide the chosen window is, for the time labels' wording. */
  spanMs: number;
  /** THE LIVE WINDOW (founder, 2026-12-23: "It should be moving up and down
   *  in real time and it never quite reaches all the way to the right side of
   *  the chart. A small gap shows the user the chart is filling in as data
   *  comes through."). The window then ends NOW, by a clock of the chart's
   *  own that beats once a second, and reaches back `spanMs` (further where
   *  the source's own window is longer: phoneTokenMath.liveWindow): the line
   *  is carried to this moment at its latest value and slides left as time
   *  passes, and its end stands LIVE_LEAD of the plot short of the right
   *  edge. The line moves up and down as its points do (usePhoneTokenChart
   *  has where those come from). */
  live?: boolean;
  /** What to say when there are no candles. */
  emptyText: string;
  /** A fixed height. Left out, the chart fills the box it is put in. */
  height?: number;
  show: ChartShow;
  indicators: readonly IndicatorKey[];
  trades: readonly TradeMark[];
  avgEntry: number | null;
  drawings: readonly Drawing[];
  /** The drawing tool in hand, or none. */
  tool: DrawingKind | null;
  onDrawn: (d: Drawing) => void;
  /** A selected drawing was dragged to a new place. */
  onMoved?: (id: string, pts: DrawPoint[]) => void;
  /** Whether a tap on a drawing selects it (the expanded view). */
  editable: boolean;
  selected: string | null;
  onSelect: (id: string | null) => void;
  /** THE TARGET CHART'S FOUR (TargetChart.tsx lays a line to slide over this
   *  chart). `domain`: draw over exactly this range in place of the candles'
   *  own fitted one (its range holds the target as well as the candles).
   *  `onPlot`: told the plot's edges whenever they change. `axisText` and
   *  `tagText`: the scale's labels and the last value's tag written another
   *  way (a chart read in dollars of price; left out, market cap's compact
   *  form, as everywhere else). */
  domain?: { min: number; max: number };
  onPlot?: (plot: { top: number; bottom: number; right: number }) => void;
  axisText?: (v: number, step: number) => string;
  tagText?: (v: number) => string;
  /** The levels the reader has set for this token (useTokenTargets: where
   *  they would sell, where they would buy back), in the chart's own unit.
   *  They are the reader's own notes, so they are written in grey (founder,
   *  2026-12-23: "displayed for the person trading in a greyed out font").
   *  In view, a level is a dashed line with its name, as the average entry
   *  is. Out of view (a target far over the last hour's candles, a buy far
   *  under them) the chart is NOT stretched to reach it: its name, its
   *  figure (`text`) and an arrow stand at the plot's top or foot, the side
   *  it lies on. */
  levels?: readonly {
    value: number;
    label: string;
    text?: string;
    /** Drawn only while it is in view, as its line: the page writes it
     *  somewhere of its own (OrderNotes). */
    quiet?: boolean;
  }[];
  /** THE HOLDER DRAWER'S CHART (founder, 2026-12-23, with FOMO's own drawer
   *  for reference: "shows the holders buys and sells in the chart and avg
   *  entry"). Measured off that screenshot:
   *    each trade   a disc 18px across on the line at its moment, ringed 2px
   *                 in the ground's colour, with its letter (B or S), 9.5px
   *                 (since drawn on every chart, with or without this);
   *    avg. entry   a dashed line across the plot, "Avg. entry" in an
   *                 outlined pill at its left end (2.5px in, 21px tall) and
   *                 its figure in one at the right, where the last value's
   *                 tag stands; that tag steps clear of the figure when the
   *                 two would overlap.
   *  The scale makes room for the entry, so its line is always in view. */
  lettered?: boolean;
}) {
  // THIS CHART'S OWN NAMES for its tint, its dotted ground (ChartGrid) and its
  // two clips.
  // Two of these charts can be on the page at once (the target chart stands
  // over the token page's), and with one shared name the second chart's
  // going took the first one's dotted ground and tint with it on iPhone
  // Safari, which keeps one entry per name and drops it when either goes
  // (founder, 2026-12-23: "Our subtle grid dots behind the green and red
  // chart lines are no longer there").
  const uid = useId().replace(/[^a-zA-Z0-9_-]/g, "");
  const ids = { area: `phone-token-area-${uid}`, plot: `phone-token-plot-${uid}`, drawn: `phone-token-drawn-${uid}` };
  const box = useRef<HTMLDivElement | null>(null);
  const [size, setSize] = useState({ w: 390, h: fixedHeight ?? HEIGHT });
  useLayoutEffect(() => {
    const node = box.current;
    if (!node) return;
    const measure = () =>
      setSize({ w: node.clientWidth || 390, h: fixedHeight ?? Math.max(180, node.clientHeight || HEIGHT) });
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(node);
    return () => ro.disconnect();
  }, [fixedHeight]);

  const width = size.w;
  const height = size.h;
  const panes = useMemo(
    () => (show.indicators ? indicators.filter((k) => k === "rsi" || k === "macd") : []),
    [show.indicators, indicators]
  );
  // With strips on, they stand between the plot and the time labels.
  const stackTop = height - STACK_FOOT - panes.length * PANE_H;
  const plotBottom = panes.length ? stackTop - 4 : height - FOOT;
  const timeY = height - 13;
  const plotRight = Math.max(60, width - RIGHT_GUTTER);
  useLayoutEffect(() => {
    onPlot?.({ top: PLOT_TOP, bottom: plotBottom, right: plotRight });
  }, [onPlot, plotBottom, plotRight]);

  // The indicators as numbers, one for each candle of the window: worked over
  // the candles with their run-up, then cut back to the window. VWAP is the
  // session's, as on any chart: it starts over at each UTC midnight, so it
  // needs the run-up too (and starts at the first candle there is when that
  // does not reach back to midnight).
  const series = useMemo(() => {
    if (!points || points.length < 2 || !show.indicators || indicators.length === 0) return null;
    const hist = history && history.length >= points.length ? history : points;
    const closes = hist.map((p) => p.c);
    const cut = (s: Series) => s.slice(hist.length - points.length);
    const want = (k: IndicatorKey) => indicators.includes(k);
    const overlays: { key: string; values: Series; color: string }[] = [];
    if (want("ema20")) overlays.push({ key: "ema20", values: cut(ema(closes, 20)), color: colorOf("ema20") });
    if (want("ema50")) overlays.push({ key: "ema50", values: cut(ema(closes, 50)), color: colorOf("ema50") });
    if (want("ema200")) overlays.push({ key: "ema200", values: cut(ema(closes, 200)), color: colorOf("ema200") });
    if (want("bb")) {
      // All three lines, solid and the same weight, as the reference draws
      // them: the bands and the mean between them.
      const b = bollinger(closes, 20, 2);
      overlays.push({ key: "bb-u", values: cut(b.upper), color: colorOf("bb") });
      overlays.push({ key: "bb-m", values: cut(b.mid), color: colorOf("bb") });
      overlays.push({ key: "bb-l", values: cut(b.lower), color: colorOf("bb") });
    }
    if (want("vwap")) overlays.push({ key: "vwap", values: cut(sessionVwap(hist)), color: colorOf("vwap") });
    const m = want("macd") ? macd(closes) : null;
    return {
      overlays,
      rsi: want("rsi") ? cut(rsi(closes, 14)) : null,
      macd: m ? { line: cut(m.line), signal: cut(m.signal), hist: cut(m.hist) } : null,
    };
  }, [points, history, indicators, show.indicators]);

  // LIVE's clock: this moment, once a second, while the chart is in view.
  const [now, setNow] = useState<number | null>(null);
  useEffect(() => {
    if (!live) {
      setNow(null);
      return;
    }
    const beat = () => {
      if (document.visibilityState === "visible") setNow(Date.now());
    };
    beat();
    const timer = window.setInterval(beat, 1000);
    return () => window.clearInterval(timer);
  }, [live]);

  // The holder drawer's average entry: kept in view (the scale below makes
  // room for it) and drawn with its two pills.
  const entryKept = lettered && show.avgEntry && avgEntry != null && Number.isFinite(avgEntry) && avgEntry > 0 ? avgEntry : null;

  const drawn = useMemo(() => {
    // Two candles make a line. LIVE needs one: its line is carried from the
    // last candle to this moment, so a launch's only trade in the window, or
    // the level price of one with none, is drawn from where it stands.
    if (!points || points.length < (live ? 1 : 2)) return null;
    // The scale makes room for the lines drawn over the candles, and carries
    // as many labels as the plot's height has room for (three on the token
    // page, as its reference; six in the expanded view, as its own).
    const over: number[] = [];
    for (const o of series?.overlays ?? []) for (const v of o.values) if (v != null) over.push(v);
    if (entryKept != null) over.push(entryKept);
    const fitted = chartScale(points, plotBottom - PLOT_TOP, over);
    // A range handed in is drawn as it is, with round labels of its own.
    const fixed = domain && domain.max > domain.min ? domainTicks(domain, plotBottom - PLOT_TOP) : null;
    const min = fixed && domain ? domain.min : fitted.min;
    const max = fixed && domain ? domain.max : fitted.max;
    const ticks = fixed ? fixed.ticks : fitted.ticks;
    const last = points[points.length - 1];
    // The window drawn. On LIVE it ends now and the line's end stands short
    // of the plot's right edge (see `live`); on every other range it is the
    // candles' own first and last moments, edge to edge.
    const moving = live && now != null ? liveWindow(points[0].t, last.t, now, spanMs) : null;
    const t0 = moving ? moving.t0 : points[0].t;
    const t1 = moving ? moving.t1 : last.t;
    // Where the line ends, and the moment at the plot's right edge.
    const end = live ? plotRight * (1 - LIVE_LEAD) : plotRight;
    const tEdge = t1 > t0 ? t0 + ((t1 - t0) * plotRight) / end : t1;
    const tx = (t: number) => (t1 > t0 ? ((t - t0) / (t1 - t0)) * end : end);
    const vy = (v: number) => PLOT_TOP + ((max - v) / (max - min)) * (plotBottom - PLOT_TOP);
    const up = last.c >= (points[0].o > 0 ? points[0].o : points[0].c);
    const tickUp = points.length < 2 || last.c >= points[points.length - 2].c;
    // On LIVE the line is carried from its last point to this moment, level.
    const head = moving && t1 > last.t ? ` L${end.toFixed(1)} ${vy(last.c).toFixed(1)}` : "";
    const line = points.map((p, i) => `${i === 0 ? "M" : "L"}${tx(p.t).toFixed(1)} ${vy(p.c).toFixed(1)}`).join(" ") + head;
    const area = `${line} L${end.toFixed(1)} ${plotBottom} L${tx(points[0].t).toFixed(1)} ${plotBottom} Z`;
    const slot = end / points.length;
    // Never wider than its own place: 240 one-minute candles stand side by side.
    const body = Math.max(Math.min(1.5, slot * 0.8), Math.min(9, slot * 0.62));
    const maxVol = points.reduce((m, p) => Math.max(m, p.v), 0);
    const step = ticks.length > 1 ? Math.abs(ticks[1] - ticks[0]) : max - min;
    return { min, max, ticks, step, tx, vy, last, up, tickUp, line, area, body, slot, maxVol, t0, t1, end, tEdge };
  }, [points, series, plotRight, plotBottom, domain, entryKept, live, now, spanMs]);

  // The same indicators as shapes: lines over the plot, and a strip each for
  // RSI and MACD under it.
  const studies = useMemo(() => {
    if (!drawn || !points || !series) return null;
    const path = (s: Series, y: (v: number) => number) => {
      let d = "";
      let pen = false;
      s.forEach((v, i) => {
        if (v == null) {
          pen = false;
          return;
        }
        d += `${pen ? "L" : "M"}${drawn.tx(points[i].t).toFixed(1)} ${y(v).toFixed(1)} `;
        pen = true;
      });
      return d;
    };
    const overlays = series.overlays.map((o) => ({ key: o.key, d: path(o.values, drawn.vy), color: o.color }));

    const lastOf = (s: Series) => {
      for (let i = s.length - 1; i >= 0; i -= 1) if (s[i] != null) return s[i] as number;
      return null;
    };
    const strips: Strip[] = [];
    for (const key of panes) {
      const top = stackTop + strips.length * PANE_H;
      if (key === "rsi" && series.rsi) {
        const y = (v: number) => top + ((100 - v) / 100) * PANE_H;
        const rsiS = series.rsi;
        strips.push({
          key,
          top,
          title: "RSI 14",
          read: (i) => {
            const now = i == null ? lastOf(rsiS) : (rsiS[i] ?? null);
            return [{ text: now == null ? "—" : String(Math.round(now)), color: colorOf("rsi") }];
          },
          lines: [{ d: path(series.rsi, y), color: colorOf("rsi") }],
          guides: [
            { y: y(70), dashed: true },
            { y: y(30), dashed: true },
          ],
          band: { y: y(70), h: y(30) - y(70), color: colorOf("rsi") },
          labels: [100, 70, 50, 30, 0].map((v) => ({
            y: v === 100 ? top + 6 : v === 0 ? top + PANE_H - 6 : y(v),
            text: String(v),
          })),
          bars: [],
          barWidth: 0,
        });
      }
      if (key === "macd" && series.macd) {
        const m = series.macd;
        const seen = [...m.line, ...m.signal, ...m.hist].filter((v): v is number => v != null);
        const hi = Math.max(0, ...seen);
        const lo = Math.min(0, ...seen);
        // Nothing to fit (too few candles, or a flat series): zero in the middle.
        const y = (v: number) =>
          hi - lo > 0 ? top + MACD_TOP + ((hi - v) / (hi - lo)) * MACD_SPAN : top + MACD_TOP + MACD_SPAN / 2;
        const zero = y(0);
        const bars: Strip["bars"] = [];
        m.hist.forEach((v, i) => {
          if (v == null) return;
          const before = i > 0 ? m.hist[i - 1] : null;
          bars.push({
            x: drawn.tx(points[i].t),
            y: Math.min(y(v), zero),
            h: Math.max(0.5, Math.abs(y(v) - zero)),
            up: v >= 0,
            strong: before == null || Math.abs(v) >= Math.abs(before),
          });
        });
        strips.push({
          key,
          top,
          title: "MACD 12 26 CLOSE 9",
          // The reference's order: the histogram, the line, its signal.
          read: (i) => {
            const pick = (s: Series) => (i == null ? lastOf(s) : (s[i] ?? null));
            const histNow = pick(m.hist);
            return [
              { text: studyReadout(histNow), color: histNow != null && histNow >= 0 ? UP : DOWN },
              { text: studyReadout(pick(m.line)), color: colorOf("macd") },
              { text: studyReadout(pick(m.signal)), color: SIGNAL },
            ];
          },
          lines: [
            { d: path(m.line, y), color: colorOf("macd") },
            { d: path(m.signal, y), color: SIGNAL },
          ],
          guides: [{ y: zero, dashed: false }],
          band: null,
          labels: [{ y: zero, text: "0" }],
          bars,
          // The reference's bars stand shoulder to shoulder: seven parts bar
          // to one part gap.
          barWidth: Math.max(1.2, drawn.slot * 0.875),
        });
      }
    }
    return { overlays, strips };
  }, [drawn, points, series, panes, stackTop]);

  // ── Drawing ──
  const [pending, setPending] = useState<DrawPoint[]>([]);
  const [free, setFree] = useState<DrawPoint[] | null>(null);
  useEffect(() => {
    setPending([]);
    setFree(null);
  }, [tool]);

  const at = (p: DrawPoint): Pt => (drawn ? { x: drawn.tx(p.t), y: drawn.vy(p.v) } : { x: 0, y: 0 });
  const here = (e: ReactPointerEvent<SVGRectElement>): { px: Pt; data: DrawPoint } | null => {
    if (!drawn) return null;
    const r = e.currentTarget.ownerSVGElement?.getBoundingClientRect();
    if (!r) return null;
    const x = e.clientX - r.left;
    const y = e.clientY - r.top;
    return {
      px: { x, y },
      data: {
        t: drawn.t0 + (x / plotRight) * (drawn.tEdge - drawn.t0),
        v: drawn.max - ((y - PLOT_TOP) / (plotBottom - PLOT_TOP)) * (drawn.max - drawn.min),
      },
    };
  };
  // ── Reading the chart, and moving a drawing ──
  // The candle under the finger (its index in the window), and the selected
  // drawing while it is being dragged (where it was grabbed, and where its
  // points are now).
  const [scrub, setScrub] = useState<number | null>(null);
  const [drag, setDrag] = useState<{ id: string; from: DrawPoint; pts: DrawPoint[]; now: DrawPoint[] } | null>(null);
  const downAt = useRef<Pt | null>(null);
  const nearest = (t: number): number | null => {
    if (!points || points.length === 0) return null;
    let best = 0;
    for (let i = 1; i < points.length; i += 1) {
      if (Math.abs(points[i].t - t) < Math.abs(points[best].t - t)) best = i;
    }
    return best;
  };
  const capture = (e: ReactPointerEvent<SVGRectElement>) => {
    // Keeps the finger's moves coming when it runs off the plot. A browser
    // that will not capture this pointer still follows while it stays on it.
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // Not captured.
    }
  };
  const letGo = () => {
    setFree(null);
    setDrag(null);
    setScrub(null);
    downAt.current = null;
  };

  const onDown = (e: ReactPointerEvent<SVGRectElement>) => {
    const p = here(e);
    if (!p) return;
    if (tool === "custom") {
      capture(e);
      setFree([p.data]);
      return;
    }
    // A tap tool places its point when the finger lifts.
    if (tool) return;
    downAt.current = p.px;
    if (editable && show.drawings && selected && drawingAt(drawings, p.px, at, width) === selected) {
      const d = drawings.find((x) => x.id === selected);
      if (d) {
        capture(e);
        setDrag({ id: d.id, from: p.data, pts: d.pts, now: d.pts });
        return;
      }
    }
    capture(e);
    setScrub(nearest(p.data.t));
  };
  const onMove = (e: ReactPointerEvent<SVGRectElement>) => {
    if (tool === "custom") {
      if (!free) return;
      const p = here(e);
      if (!p) return;
      const lastPx = at(free[free.length - 1]);
      if (Math.hypot(p.px.x - lastPx.x, p.px.y - lastPx.y) < 2) return;
      setFree([...free, p.data]);
      return;
    }
    if (drag) {
      const p = here(e);
      if (!p) return;
      const dt = p.data.t - drag.from.t;
      const dv = p.data.v - drag.from.v;
      setDrag({ ...drag, now: drag.pts.map((q) => ({ t: q.t + dt, v: q.v + dv })) });
      return;
    }
    if (scrub !== null) {
      const p = here(e);
      if (p) setScrub(nearest(p.data.t));
    }
  };
  const onUp = (e: ReactPointerEvent<SVGRectElement>) => {
    const p = here(e);
    if (!p) return;
    if (tool === "custom") {
      if (free && free.length >= 2) onDrawn({ id: newId(), kind: "custom", pts: free });
      setFree(null);
      return;
    }
    if (tool) {
      const next = [...pending, p.data];
      if (next.length >= (toolOf(tool).taps ?? 1)) {
        onDrawn({ id: newId(), kind: tool, pts: next });
        setPending([]);
      } else {
        setPending(next);
      }
      return;
    }
    const start = downAt.current;
    downAt.current = null;
    const tapped = !start || Math.hypot(p.px.x - start.x, p.px.y - start.y) < 6;
    if (drag) {
      // A tap on the selected drawing leaves it where it is, still selected.
      const moved = drag;
      setDrag(null);
      if (!tapped) onMoved?.(moved.id, moved.now);
      return;
    }
    setScrub(null);
    if (tapped && editable && show.drawings) onSelect(drawingAt(drawings, p.px, at, width));
  };

  const color = drawn ? (drawn.up ? UP : DOWN) : AXIS;
  const lastY = drawn ? drawn.vy(drawn.last.c) : 0;
  const tagColor = drawn ? (drawn.tickUp ? UP : DOWN) : UP;
  const tagText = drawn ? (tagTextOf ?? usdCompact3)(drawn.last.c) : "";
  const tagWidth = Math.min(60, Math.max(42, tagText.length * 6.1 + 10));
  // The drawer's average entry (see `lettered`). The last value's tag keeps
  // the side of the entry it is on and stands just clear of its figure.
  const entryY = drawn && entryKept != null ? drawn.vy(entryKept) : null;
  const entryText = entryKept != null ? (tagTextOf ?? usdCompact3)(entryKept) : "";
  const entryWidth = Math.min(62, Math.max(42, entryText.length * 6.7 + 16));
  const tagY =
    entryY != null && Math.abs(lastY - entryY) < (20 + ENTRY_PILL_H) / 2
      ? Math.max(10, entryY + (lastY <= entryY ? -1 : 1) * ((20 + ENTRY_PILL_H) / 2))
      : lastY;
  const takesFinger = !!drawn;
  const read = scrub !== null && points && drawn ? (points[scrub] ?? null) : null;
  const readX = read && drawn ? drawn.tx(read.t) : 0;
  const readText = read ? `${(tagTextOf ?? usdCompact3)(read.c)} · ${timeLabel(read.t, spanMs)}` : "";
  const readWidth = readText.length * 5.7 + 16;

  return (
    // How a touch is shared with the page is said on this box and not on the
    // shape inside the drawing that takes the finger: a browser that does not
    // heed it there takes a finger moved along the chart for the page's own
    // scroll, and the reading is lost after a few pixels.
    <div ref={box} style={{ height: fixedHeight ?? "100%", position: "relative", touchAction: tool || editable ? "none" : "pan-y" }}>
      {drawn && points ? (
        <svg width={width} height={height} style={{ display: "block" }} role="img" aria-label="Price chart">
          <defs>
            <linearGradient id={ids.area} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0" stopColor={color} stopOpacity="0.13" />
              <stop offset="1" stopColor={color} stopOpacity="0" />
            </linearGradient>
            <clipPath id={ids.plot}>
              <rect x="0" y={PLOT_TOP - 6} width={plotRight + 6} height={plotBottom - PLOT_TOP + 8} />
            </clipPath>
            {/* A drawing may run the chart's whole width, never into the
                indicator strips or the time labels under the plot. */}
            <clipPath id={ids.drawn}>
              <rect x="0" y={PLOT_TOP - 12} width={width} height={plotBottom - PLOT_TOP + 14} />
            </clipPath>
          </defs>
          {/* The dotted ground (ChartGrid has its measurements): the whole
              chart block down to the time labels' row, or down to the plot's
              foot when indicator strips stand under it. */}
          <ChartGrid id={uid} width={width} height={panes.length ? plotBottom : height} />

          {show.volume && drawn.maxVol > 0
            ? points.map((p, i) => {
                const h = (p.v / drawn.maxVol) * (plotBottom - PLOT_TOP) * 0.2;
                return (
                  <rect
                    key={`v${i}`}
                    x={drawn.tx(p.t) - drawn.body / 2}
                    y={plotBottom - h}
                    width={drawn.body}
                    height={h}
                    fill={p.c >= p.o ? UP : DOWN}
                    opacity="0.28"
                  />
                );
              })
            : null}

          {candles ? (
            points.map((p, i) => {
              const x = drawn.tx(p.t);
              const rise = p.c >= p.o;
              const top = drawn.vy(Math.max(p.o, p.c));
              const bottom = drawn.vy(Math.min(p.o, p.c));
              return (
                <g key={i} stroke={rise ? UP : DOWN} fill={rise ? UP : DOWN}>
                  <line x1={x} x2={x} y1={drawn.vy(p.h)} y2={drawn.vy(p.l)} strokeWidth="1" />
                  <rect x={x - drawn.body / 2} y={top} width={drawn.body} height={Math.max(1, bottom - top)} stroke="none" />
                </g>
              );
            })
          ) : (
            <>
              <path d={drawn.area} fill={`url(#${ids.area})`} />
              <path d={drawn.line} fill="none" stroke={color} strokeWidth="3" strokeLinejoin="round" strokeLinecap="round" />
            </>
          )}

          {studies ? (
            <g clipPath={`url(#${ids.plot})`} fill="none" strokeLinejoin="round">
              {studies.overlays.map((o) => (
                <path key={o.key} d={o.d} stroke={o.color} strokeWidth="2.5" strokeLinecap="round" />
              ))}
            </g>
          ) : null}

          {!lettered && show.avgEntry && avgEntry != null && avgEntry >= drawn.min && avgEntry <= drawn.max ? (
            <g>
              <line x1="0" x2={plotRight} y1={drawn.vy(avgEntry)} y2={drawn.vy(avgEntry)} stroke={INK} strokeWidth="1" strokeDasharray="5 4" opacity="0.7" />
              <text x="6" y={drawn.vy(avgEntry) - 5} fontSize="10" fill={INK} opacity="0.8">
                Avg. entry
              </text>
            </g>
          ) : null}

          {(levels ?? []).map((level, i, all) => {
            if (level.value >= drawn.min && level.value <= drawn.max) {
              const y = drawn.vy(level.value);
              return (
                <g key={`${level.label}:${i}`}>
                  <line x1="0" x2={plotRight} y1={y} y2={y} stroke={AXIS} strokeWidth="1" strokeDasharray="5 4" />
                  <text x="6" y={y - 5} fontSize="10" fill={NOTE}>
                    {level.label}
                  </text>
                </g>
              );
            }
            if (level.quiet) return null;
            // Out of view: at the plot's top or foot, one line each where
            // more than one lies the same way.
            const over = level.value > drawn.max;
            const before = all.slice(0, i).filter((l) => !l.quiet && (l.value > drawn.max) === over && !(l.value >= drawn.min && l.value <= drawn.max)).length;
            return (
              <text key={`${level.label}:${i}`} x="6" y={over ? PLOT_TOP + 9 + before * 12 : plotBottom - 6 - before * 12} fontSize="10" fill={NOTE}>
                {level.label}
                {level.text ? ` ${level.text}` : ""}
                {over ? " \u25B2" : " \u25BC"}
              </text>
            );
          })}

          {entryY != null ? (
            <g>
              <line
                x1={ENTRY_PILL_X + ENTRY_NAME_W}
                x2={width - TAG_X}
                y1={entryY}
                y2={entryY}
                stroke={INK}
                strokeWidth="1"
                strokeDasharray="4 3"
              />
              <rect
                x={ENTRY_PILL_X}
                y={entryY - ENTRY_PILL_H / 2}
                width={ENTRY_NAME_W}
                height={ENTRY_PILL_H}
                rx="6"
                fill="var(--token-ground, #000000)"
                stroke={NOTE}
                strokeWidth="1"
              />
              <text x={ENTRY_PILL_X + ENTRY_NAME_W / 2} y={entryY + 4.2} textAnchor="middle" fontSize="12" fill={NOTE}>
                Avg. entry
              </text>
            </g>
          ) : null}

          <line x1="0" x2={width - TAG_X} y1={lastY} y2={lastY} stroke={color} strokeWidth="1" strokeDasharray="3 3" />
          {!candles && (
            <>
              <circle cx={drawn.end} cy={lastY} r="9" fill={color} opacity="0.2" />
              <circle cx={drawn.end} cy={lastY} r="4" fill={color} />
            </>
          )}
          {/* Every chart's buys and sells are these discs (see `lettered` for
              where their measure comes from, and the founder's word that
              brought them to the token page's own chart). A candle carries
              one disc, its latest trade's (tradeDiscs), and a disc on the
              last candle is drawn over the line's end. */}
          {(show.buys || show.sells) && trades.length > 0 && points.length > 0
            ? tradeDiscs(
                trades.filter((t) => t.t >= drawn.t0 && t.t <= drawn.t1 && (t.side === "buy" ? show.buys : show.sells)),
                points.map((p) => p.t)
              ).map((d) => {
                const buy = d.side === "buy";
                const cx = drawn.tx(points[d.at].t);
                const cy = drawn.vy(points[d.at].c);
                return (
                  <g key={`l${d.at}`}>
                    <circle cx={cx} cy={cy} r="10" fill={buy ? UP : DOWN} stroke="var(--token-ground, #000000)" strokeWidth="2" />
                    <text x={cx} y={cy + 3.4} textAnchor="middle" fontSize="9.5" fontWeight="800" fill={buy ? "#052e16" : "#2b0a10"}>
                      {buy ? "B" : "S"}
                    </text>
                  </g>
                );
              })
            : null}
          {drawn.ticks.map((v) => {
            const y = drawn.vy(v);
            // A label that would sit under the tag gives way to it.
            if (y < PLOT_TOP - 2 || y > plotBottom + 2 || Math.abs(y - tagY) < 19) return null;
            if (entryY != null && Math.abs(y - entryY) < 19) return null;
            return (
              <text key={v} x={width - SCALE_X} y={y + 3.6} fontSize="10" fill={AXIS}>
                {(axisText ?? usdAxis)(v, drawn.step)}
              </text>
            );
          })}
          {/* The tag starts where it always starts and is as wide as its
              figure ("$384K", "$410.2K"). */}
          {/* The entry's figure, where the tag stands (see `lettered`). */}
          {entryY != null ? (
            <>
              <rect
                x={width - TAG_X}
                y={entryY - ENTRY_PILL_H / 2}
                width={entryWidth}
                height={ENTRY_PILL_H}
                rx="6"
                fill="var(--token-ground, #000000)"
                stroke={NOTE}
                strokeWidth="1"
              />
              <text x={width - TAG_X + entryWidth / 2} y={entryY + 4.2} textAnchor="middle" fontSize="12" fill={INK}>
                {entryText}
              </text>
            </>
          ) : null}
          <rect x={width - TAG_X} y={tagY - 10} width={tagWidth} height="20" rx="4" fill={tagColor} />
          <text
            x={width - TAG_X + tagWidth / 2}
            y={tagY + 4}
            textAnchor="middle"
            fontSize="11"
            fontWeight="700"
            fill={drawn.tickUp ? "#052e16" : "#2b0a10"}
          >
            {tagText}
          </text>

          {studies?.strips.map((strip) => (
            <g key={strip.key}>
              <line x1="0" x2={width - TAG_X} y1={strip.top} y2={strip.top} stroke="#101210" strokeWidth="1" />
              {strip.band ? (
                <rect x="0" y={strip.band.y} width={width - TAG_X} height={strip.band.h} fill={strip.band.color} opacity="0.08" />
              ) : null}
              {strip.guides.map((g, i) => (
                <line
                  key={i}
                  x1="0"
                  x2={width - TAG_X}
                  y1={g.y}
                  y2={g.y}
                  stroke={GUIDE}
                  strokeWidth="1"
                  strokeDasharray={g.dashed ? "4 3" : undefined}
                />
              ))}
              {strip.bars.map((b, i) => (
                <rect
                  key={i}
                  x={b.x - strip.barWidth / 2}
                  y={b.y}
                  width={strip.barWidth}
                  height={b.h}
                  fill={b.up ? UP : DOWN}
                  opacity={b.strong ? 1 : 0.45}
                />
              ))}
              {strip.lines.map((l, i) => (
                <path key={i} d={l.d} fill="none" stroke={l.color} strokeWidth="2.5" strokeLinejoin="round" strokeLinecap="round" />
              ))}
              {strip.labels.map((l) => (
                <text key={l.text} x={width - SCALE_X} y={l.y + 3.6} fontSize="10" fill={AXIS}>
                  {l.text}
                </text>
              ))}
              <text x="8.5" y={strip.top + 14.7} fontSize="10" fill={AXIS}>
                {strip.title}
                {strip.read(scrub).map((v, i) => (
                  <tspan key={i} dx="6" fill={v.color}>
                    {v.text}
                  </tspan>
                ))}
              </text>
            </g>
          ))}

          {TIME_AT.map((f) => (
            <text key={f} x={f * plotRight} y={timeY + 3.5} textAnchor="middle" fontSize="10" fill={AXIS}>
              {timeLabel(drawn.t0 + f * (drawn.tEdge - drawn.t0), spanMs)}
            </text>
          ))}

          {show.drawings
            ? drawings.map((d0) => {
                // The one being dragged is drawn where the finger has it.
                const d = drag && drag.id === d0.id ? { ...d0, pts: drag.now } : d0;
                const on = d.id === selected;
                const stroke = on ? ACCENT : INK;
                const segs = drawingSegments(d, at, width);
                return (
                  <g
                    key={d.id}
                    clipPath={`url(#${ids.drawn})`}
                    stroke={stroke}
                    strokeWidth={on ? 2 : 1.5}
                    fill="none"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  >
                    {d.kind === "rect" && d.pts.length >= 2 ? (
                      <rect
                        x={Math.min(at(d.pts[0]).x, at(d.pts[1]).x)}
                        y={Math.min(at(d.pts[0]).y, at(d.pts[1]).y)}
                        width={Math.abs(at(d.pts[0]).x - at(d.pts[1]).x)}
                        height={Math.abs(at(d.pts[0]).y - at(d.pts[1]).y)}
                        fill={stroke}
                        fillOpacity="0.08"
                        stroke="none"
                      />
                    ) : null}
                    {segs.map(([a, b], i) => (
                      <line key={i} x1={a.x} y1={a.y} x2={b.x} y2={b.y} opacity={d.kind === "fib" ? 0.75 : 1} />
                    ))}
                    {d.kind === "fib" && d.pts.length >= 2
                      ? FIB_LEVELS.map((level, i) => (
                          <text key={level} x={(segs[i]?.[0].x ?? 0) + 4} y={(segs[i]?.[0].y ?? 0) - 3} fontSize="9" fill={stroke} stroke="none">
                            {level} · {usdAxis(fibValue(d.pts[0], d.pts[1], level), Math.abs(d.pts[0].v - d.pts[1].v) / 10)}
                          </text>
                        ))
                      : null}
                    {d.kind === "hline" ? (
                      <text x="6" y={at(d.pts[0]).y - 4} fontSize="9" fill={stroke} stroke="none">
                        {usdAxis(d.pts[0].v, drawn.step / 10)}
                      </text>
                    ) : null}
                  </g>
                );
              })
            : null}
          {free && free.length > 1 ? (
            <path d={free.map((p, i) => `${i === 0 ? "M" : "L"}${at(p).x.toFixed(1)} ${at(p).y.toFixed(1)}`).join(" ")} fill="none" stroke={ACCENT} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
          ) : null}
          {pending.map((p, i) => (
            <circle key={i} cx={at(p).x} cy={at(p).y} r="4" fill={ACCENT} stroke="var(--token-ground, #000000)" strokeWidth="1.5" />
          ))}

          {read ? (
            <g pointerEvents="none">
              <line
                x1={readX}
                x2={readX}
                y1={PLOT_TOP - 2}
                y2={panes.length ? height - STACK_FOOT : plotBottom}
                stroke={AXIS}
                strokeWidth="1"
              />
              <circle cx={readX} cy={drawn.vy(read.c)} r="4.5" fill={color} stroke="var(--token-ground, #000000)" strokeWidth="2" />
              <rect
                x={Math.max(2, Math.min(width - readWidth - 2, readX - readWidth / 2))}
                y="0"
                width={readWidth}
                height="16"
                rx="5"
                fill="#1e211e"
              />
              <text
                x={Math.max(2, Math.min(width - readWidth - 2, readX - readWidth / 2)) + readWidth / 2}
                y="11.5"
                textAnchor="middle"
                fontSize="10"
                fontWeight="600"
                fill={INK}
              >
                {readText}
              </text>
            </g>
          ) : null}

          {takesFinger ? (
            <rect
              x="0"
              y={PLOT_TOP - 8}
              width={width}
              height={plotBottom - PLOT_TOP + 16}
              fill="transparent"
              style={{ cursor: tool ? "crosshair" : "default" }}
              onPointerDown={onDown}
              onPointerMove={onMove}
              onPointerUp={onUp}
              onPointerCancel={letGo}
            />
          ) : null}
        </svg>
      ) : (
        <p
          style={{
            position: "absolute",
            inset: 0,
            display: "grid",
            placeItems: "center",
            margin: 0,
            fontSize: 14,
            color: AXIS,
          }}
        >
          {points == null ? "" : emptyText}
        </p>
      )}
    </div>
  );
}
