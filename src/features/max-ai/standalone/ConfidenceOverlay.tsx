"use client";
// THE CONFIDENCE OVERLAY (founder, 2026-11-28): what the ticket's Confidence
// score read, drawn on the main price chart once the score has run. The
// higher-timeframe support and resistance are lines across the chart
// (2026-11-29), the liquidity sweep order blocks are rectangles running to
// the chart's right edge with their stop dashed beside them, head and
// shoulders and cup and handle are connected lines, double tops and bottoms
// are horizontal markers (the neckline dashed), and the Fibonacci levels are
// horizontal lines with the entry zone the volume calls for drawn stronger
// and lightly filled.
//
// It draws what the score handed the chart (confidence/store.ts) and nothing
// else. The shapes come and go with the score on screen for THIS market and
// with the chart's overlays menu (confidence/overlayTypes.ts: each type on
// or off), which never changes the score. The words for the same read are
// the magnifier's (perps/ChartConfidenceChips), so the drawing itself is
// hidden from assistive technology.
//
// An anchor is a score candle's open time, and the score's timeframe need
// not be the chart's. On a chart of ANOTHER interval every anchor goes one
// way, through the adapter's time span, at the centre of its own score
// candle (mixing the chart's bar centres with interpolated instants would
// zigzag shapes on a coarser chart). On a chart of the score's OWN interval
// every anchor is one of the chart's bar times and goes exactly to that
// candle's centre (timeToX); through the span it would sit up to half a bar
// left wherever the chart skips intervals (a quiet market's no-trade gaps),
// because the span spreads a bar over the time to the next one. An anchor
// the chart does not hold falls back to the span. When the score reaches
// further back than the chart (a score on another timeframe), a zone or
// level that runs from its anchor to now and began before the chart's first
// candle is drawn from that candle rather than dropped (`orFirst`).
//
// One SVG, laid in the price pane as a direct child at z-[5] (where the
// detection overlay sits on other charts), clipped to the plot so nothing
// runs onto either axis, and pointer-events-none throughout: the chart's drag
// and zoom and the fill dots' hovers work as if it were not there. Positions
// are measured in frames that run only while something may be moving the
// chart: its own notifications, a pointer held on the pane or a wheel over it
// (a drag or wheel on the PRICE AXIS rescales y and tells nobody), and every
// render, which the page drives with each candle and tick (a new high
// rescales the axis without a notification either). State changes only when
// a shape moved, so an idle chart costs nothing.
//
// This file must never: compute a pattern, a level or a price (it maps what
// it is handed), print a sentence (labels only), or take a pointer event.
import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { ChartAdapter } from "../types";
import type { ConfidenceOverlay } from "../confidence/types";
import { useChartOverlayChoices, useConfidenceView } from "../confidence/store";
import { visibleOverlays } from "../confidence/overlayTypes";
import { TF_MS } from "../confidence/timeframes";
import { useMaxAi } from "../core/MaxAiProvider";
import { labelWidth, placeLabels, type LabelBox } from "../core/chartLayers";
import { COLOR, biasColor } from "../tokens";

// ── Geometry (pure) ─────────────────────────────────────────────────────────

/** Text size of the shapes' names and of the small level labels, px. The
 *  label boxes are measured with the same numbers, so they change here only. */
const NAME_TEXT = 10;
const TICK_TEXT = 9;
const boxH = (fs: number) => fs + 3;

/** The shortest a double top / bottom marker is drawn: on a zoomed-out chart
 *  two peaks a few pixels apart must still read as a line. */
export const MARKER_MIN_PX = 24;

/** The sweep block: a faint fill, a firmer outline, the stop firmer still. */
export const LSOB_FILL = 0.1;
export const LSOB_STROKE = 0.55;
const STOP_OPACITY = 0.7;

/** The Fibonacci levels: the entry zone's in the amber of a soft warning,
 *  solid; the rest faint and dashed, so the zone is what is seen first. */
export const FIB_ZONE_LINE = { color: COLOR.warn, opacity: 0.9, width: 1.25, dashed: false } as const;
export const FIB_LEVEL_LINE = { color: COLOR.muted, opacity: 0.45, width: 1, dashed: true } as const;
export const FIB_ZONE_FILL = 0.06;

/** Support and resistance: solid and thin in the market's own colours (green
 *  support, rose resistance), so they never read as the dashed Fibonacci
 *  lines. */
export const LEVEL_LINE = { opacity: 0.75, width: 1, dashed: false } as const;

/** The chart's mapping, as the geometry needs it. */
export interface PlotMap {
  /** x px of the CENTRE of the score candle that opens at `time` (unix
   *  seconds; see anchorX), or null when the chart cannot place it. With
   *  `orFirst`, a candle whose centre comes before the chart's first candle
   *  is put at that candle instead: a shape that runs from it to now covers
   *  everything the chart holds. */
  x(time: number, orFirst?: boolean): number | null;
  /** y px of a price, or null when the chart cannot place it. */
  y(price: number): number | null;
  /** The plot, px, without the price axis or the time axis. */
  width: number;
  height: number;
}

export interface DrawnRect {
  key: string;
  x: number;
  y: number;
  w: number;
  h: number;
  color: string;
  fill: number;
  /** 0 = no outline. */
  stroke: number;
}

/** Every straight line drawn here is horizontal: a price held over time. */
export interface DrawnLine {
  key: string;
  x1: number;
  x2: number;
  y: number;
  color: string;
  opacity: number;
  width: number;
  dashed: boolean;
}

export interface DrawnPath {
  key: string;
  /** SVG polyline points, "x,y x,y …". */
  points: string;
  color: string;
}

export interface DrawnLabel {
  key: string;
  text: string;
  /** The label's box; the text sits 3px in. */
  x: number;
  y: number;
  w: number;
  h: number;
  color: string;
  size: number;
}

/** In drawing order: fills under lines under outlines under labels. */
export interface OverlayGeometry {
  rects: DrawnRect[];
  lines: DrawnLine[];
  paths: DrawnPath[];
  labels: DrawnLabel[];
}

type WantedLabel = LabelBox & {
  text: string;
  color: string;
  size: number;
  /** For a label tied to a level: the other side of its line, tried when
   *  its own side has no room. */
  alt?: number;
};

/** Half pixels are as fine as a line can be seen to move. */
const px = (v: number) => Math.round(v * 2) / 2;

const overlaps = (a: LabelBox, b: LabelBox, pad: number) =>
  a.x < b.x + b.w + pad && b.x < a.x + a.w + pad && a.y < b.y + b.h + pad && b.y < a.y + a.h + pad;

/** The score's overlays as shapes on the plot. A shape whose anchor the chart
 *  cannot place, or which lies wholly off the plot, is left out; so is a
 *  price the chart cannot place. Labels tied to a price level (the marker
 *  names, the Fibonacci ratios) may not move up or down: each is drawn by its
 *  line or not at all. The shapes' names come after them and are nudged clear
 *  (chartLayers' placeLabels), and dropped when there is no room: a missing
 *  name is better than an unreadable one. `obstacles` are rectangles no label
 *  may touch (the chart library's logo). */
export function overlayGeometry(
  overlays: readonly ConfidenceOverlay[],
  map: PlotMap,
  obstacles: readonly LabelBox[] = []
): OverlayGeometry {
  const W = map.width;
  const H = map.height;
  const out: OverlayGeometry = { rects: [], lines: [], paths: [], labels: [] };
  if (!(W > 0) || !(H > 0)) return out;
  const pinned: WantedLabel[] = [];
  const names: WantedLabel[] = [];
  const nameH = boxH(NAME_TEXT);
  const tickH = boxH(TICK_TEXT);
  const name = (id: string, text: string, color: string, x: number, y: number): WantedLabel => ({
    id,
    text,
    color,
    size: NAME_TEXT,
    x,
    y,
    w: labelWidth(text, NAME_TEXT),
    h: nameH,
  });

  for (const o of overlays) {
    if (o.kind === "lsob") {
      const color = biasColor(o.bias);
      const x0 = map.x(o.fromTime, true);
      const yA = map.y(o.high);
      const yB = map.y(o.low);
      if (x0 == null || yA == null || yB == null || x0 >= W) continue;
      const top = Math.min(yA, yB);
      const bottom = Math.max(yA, yB);
      if (bottom < 0 || top > H) continue;
      // Clamped just outside the plot: a block that began off to the left
      // shows no left edge it does not have on screen.
      const x = px(Math.max(x0, -1));
      out.rects.push({
        key: `${o.id}:block`,
        x,
        y: px(top),
        w: W - x,
        h: Math.max(1, px(bottom - top)),
        color,
        fill: LSOB_FILL,
        stroke: LSOB_STROKE,
      });
      const stop = map.y(o.stop);
      if (stop != null)
        out.lines.push({ key: `${o.id}:stop`, x1: x, x2: W, y: px(stop), color, opacity: STOP_OPACITY, width: 1, dashed: true });
      names.push(name(`${o.id}:name`, o.label, color, Math.max(x, 0) + 4, Math.max(top, 0) + 2));
    } else if (o.kind === "lines") {
      const color = biasColor(o.bias);
      const paths: DrawnPath[] = [];
      let first: { x: number; y: number } | null = null;
      let minX = Infinity;
      let maxX = -Infinity;
      let minY = Infinity;
      let maxY = -Infinity;
      for (let i = 0; i < o.lines.length; i += 1) {
        const pts: { x: number; y: number }[] = [];
        for (const p of o.lines[i]) {
          const x = map.x(p.time);
          const y = map.y(p.price);
          if (x == null || y == null) continue;
          pts.push({ x: px(x), y: px(y) });
        }
        // A line needs two points the chart can place.
        if (pts.length < 2) continue;
        if (!first) first = pts[0];
        for (const p of pts) {
          minX = Math.min(minX, p.x);
          maxX = Math.max(maxX, p.x);
          minY = Math.min(minY, p.y);
          maxY = Math.max(maxY, p.y);
        }
        paths.push({ key: `${o.id}:line${i}`, points: pts.map((p) => `${p.x},${p.y}`).join(" "), color });
      }
      if (!first || maxX < 0 || minX > W || maxY < 0 || minY > H) continue;
      out.paths.push(...paths);
      names.push(name(`${o.id}:name`, o.label, color, first.x, first.y - nameH - 4));
    } else if (o.kind === "markers") {
      const color = biasColor(o.bias);
      let first: { x: number; y: number } | null = null;
      for (let i = 0; i < o.marks.length; i += 1) {
        const m = o.marks[i];
        let a = map.x(m.fromTime, true);
        let b = map.x(m.toTime);
        const y = map.y(m.price);
        if (a == null || b == null || y == null) continue;
        if (b < a) [a, b] = [b, a];
        if (b - a < MARKER_MIN_PX) {
          const mid = (a + b) / 2;
          a = mid - MARKER_MIN_PX / 2;
          b = mid + MARKER_MIN_PX / 2;
        }
        if (b < 0 || a > W || y < 0 || y > H) continue;
        const ly = px(y);
        // The first mark is the tops (or bottoms), solid; the next is the
        // neckline, dashed (confidence/overlays.ts builds them in that order).
        out.lines.push({ key: `${o.id}:mark${i}`, x1: px(a), x2: px(b), y: ly, color, opacity: 0.9, width: 1.25, dashed: i > 0 });
        const w = labelWidth(m.label, TICK_TEXT);
        const lx = Math.max(0, Math.min(Math.max(a, 0), W - w));
        pinned.push({ id: `${o.id}:mark${i}`, text: m.label, color, size: TICK_TEXT, x: lx, y: ly - tickH - 1, alt: ly + 2, w, h: tickH });
        if (!first) first = { x: lx, y: ly };
      }
      // The pattern's name over the first mark's own label.
      if (first) names.push(name(`${o.id}:name`, o.label, color, first.x, first.y - tickH - 1 - nameH - 2));
    } else if (o.kind === "levels") {
      // Across the whole plot, each named at the right end for its timeframe
      // ("4H support"), where the Fibonacci ratios sit too: the labels are
      // laid out together, so none covers another.
      const sides = [
        { price: o.support, side: "support" as const, color: biasColor("bullish") },
        { price: o.resistance, side: "resistance" as const, color: biasColor("bearish") },
      ];
      for (const { price, side, color } of sides) {
        if (price == null) continue;
        const y = map.y(price);
        if (y == null || y < 0 || y > H) continue;
        const ly = px(y);
        out.lines.push({ key: `${o.id}:${side}`, x1: 0, x2: W, y: ly, color, ...LEVEL_LINE });
        const text = `${o.tf} ${side}`;
        const w = labelWidth(text, TICK_TEXT);
        pinned.push({ id: `${o.id}:${side}`, text, color, size: TICK_TEXT, x: W - w - 2, y: ly - tickH - 1, alt: ly + 2, w, h: tickH });
      }
    } else if (o.kind === "fib") {
      const x0 = map.x(o.fromTime, true);
      if (x0 == null || x0 >= W) continue;
      const x = px(Math.max(x0, -1));
      // The zone's extent from every level in it the chart can place, on the
      // plot or not: a zone running off the top still fills what is seen.
      let zTop = Infinity;
      let zBottom = -Infinity;
      for (const l of o.levels) {
        if (!l.inZone) continue;
        const y = map.y(l.price);
        if (y == null) continue;
        zTop = Math.min(zTop, y);
        zBottom = Math.max(zBottom, y);
      }
      const zoneSeen = zTop <= zBottom && zBottom >= 0 && zTop <= H;
      if (zoneSeen && zBottom - zTop >= 1)
        out.rects.push({
          key: `${o.id}:zone`,
          x,
          y: px(zTop),
          w: W - x,
          h: px(zBottom - zTop),
          color: FIB_ZONE_LINE.color,
          fill: FIB_ZONE_FILL,
          stroke: 0,
        });
      const strong: DrawnLine[] = [];
      const faint: DrawnLine[] = [];
      const strongLabels: WantedLabel[] = [];
      const faintLabels: WantedLabel[] = [];
      for (const l of o.levels) {
        const y = map.y(l.price);
        if (y == null || y < 0 || y > H) continue;
        const style = l.inZone ? FIB_ZONE_LINE : FIB_LEVEL_LINE;
        const ly = px(y);
        (l.inZone ? strong : faint).push({ key: `${o.id}:${l.ratio}`, x1: x, x2: W, y: ly, ...style });
        const text = String(l.ratio);
        const w = labelWidth(text, TICK_TEXT);
        (l.inZone ? strongLabels : faintLabels).push({
          id: `${o.id}:${l.ratio}`,
          text,
          color: style.color,
          size: TICK_TEXT,
          x: W - w - 2,
          y: ly - tickH - 1,
          alt: ly + 2,
          w,
          h: tickH,
        });
      }
      // The zone's lines over the faint ones, and their ratios placed first.
      out.lines.push(...faint, ...strong);
      pinned.push(...strongLabels, ...faintLabels);
      if (zoneSeen)
        names.push(name(`${o.id}:name`, o.zoneLabel, FIB_ZONE_LINE.color, Math.max(x, 0) + 4, Math.max(zTop, 0) - nameH - 2));
    }
  }

  const taken: LabelBox[] = [...obstacles];
  const inside = (b: LabelBox) => b.x >= 0 && b.y >= 0 && b.x + b.w <= W && b.y + b.h <= H;
  for (const want of pinned) {
    const spots = want.alt == null ? [want] : [want, { ...want, y: want.alt }];
    const spot = spots.find((s) => inside(s) && !taken.some((t) => overlaps(s, t, 1)));
    if (!spot) continue;
    taken.push(spot);
    out.labels.push({ key: spot.id, text: spot.text, x: spot.x, y: spot.y, w: spot.w, h: spot.h, color: spot.color, size: spot.size });
  }
  for (const box of placeLabels(names, W, H, 2, taken)) {
    const want = names.find((n) => n.id === box.id);
    if (want) out.labels.push({ key: box.id, text: want.text, x: box.x, y: box.y, w: box.w, h: box.h, color: want.color, size: want.size });
  }
  return out;
}

// ── The layer ───────────────────────────────────────────────────────────────

/** Height of the plot itself (FillDots' plotHeight): the pane covers the time
 *  axis too, and a level below the visible range must not run along it. The
 *  library lays the chart out as a table whose first row is the pane. */
function plotHeight(pane: HTMLElement): number {
  const row = pane.querySelector<HTMLElement>("table tr");
  const h = row?.offsetHeight ?? 0;
  return h > 0 && h <= pane.clientHeight ? h : pane.clientHeight;
}

/** The library's attribution logo in the pane's own pixels, with 2px of air,
 *  read from the DOM because it rides the pane's bottom edge (FillDots'
 *  logoRect). Null when there is none. */
function logoBox(pane: HTMLElement): LabelBox | null {
  const logo = pane.querySelector<HTMLElement>("a#tv-attr-logo");
  if (!logo) return null;
  const host = pane.getBoundingClientRect();
  const r = logo.getBoundingClientRect();
  if (r.width <= 0 || r.height <= 0 || host.width <= 0 || host.height <= 0) return null;
  // Screen rects carry any scale an ancestor applies; the pane is laid out
  // in unscaled pixels.
  const sx = pane.offsetWidth / host.width || 1;
  const sy = pane.offsetHeight / host.height || 1;
  return { id: "logo", x: (r.left - host.left) * sx - 2, y: (r.top - host.top) * sy - 2, w: r.width * sx + 4, h: r.height * sy + 4 };
}

/** What was measured, and for which overlays on which chart: a drawing is
 *  only shown with the overlays and adapter it was made from, so a new score
 *  or a new chart never flashes the previous shapes. */
interface Drawn {
  overlays: readonly ConfidenceOverlay[];
  adapter: ChartAdapter;
  geometry: OverlayGeometry;
  width: number;
  height: number;
}

/** Frames keep running until the scale has sat still for this many. The chart
 *  lays out on the frame after an event, hence two. */
const SETTLED = 2;
/** After a release or a wheel: the axis's double-click reset lands after the
 *  release, and a wheel reports no end. */
const TAIL_MS = 300;

/** Where a score candle's open time `t` goes on the chart: the centre of that
 *  candle. On a chart of the score's own interval (`sameInterval`), the
 *  chart's own bar at `t` (timeToX: exact, gaps or not), falling back to the
 *  span for a time the chart does not hold. Otherwise t + half a candle,
 *  through the chart's time span, so the chart's interval does not matter;
 *  held to the span's end; with `orFirst`, an anchor older than the chart's
 *  first candle starts at that candle. Without a span (fewer than two bars),
 *  the chart's own bar time. */
export function anchorX(
  t: number,
  halfCandleS: number,
  span: { from: number; to: number; toX(time: number): number | null } | null,
  timeToX: (time: number) => number | null,
  orFirst = false,
  sameInterval = false
): number | null {
  if (sameInterval) {
    const exact = timeToX(t);
    if (exact != null) return exact;
  }
  if (span) {
    const between = span.toX(Math.min(t + halfCandleS, span.to));
    if (between != null) return between;
    return orFirst && t + halfCandleS < span.from ? span.toX(span.from) : null;
  }
  return timeToX(t);
}

/** Lay it in MaxChart's `overlay` slot (ChartStage's `analysisOverlay`), as a
 *  direct child of the price pane. `coin` is the market on the chart: a score
 *  run for another market draws nothing here. `chartTf` is the chart's candle
 *  interval (null in live mode): when it is the score's own, anchors go to
 *  the chart's own candles exactly. */
export function ConfidenceOverlayLayer({
  adapter,
  coin,
  chartTf = null,
}: {
  adapter: ChartAdapter | null;
  coin: string | null;
  chartTf?: string | null;
}) {
  const { enabled } = useMaxAi();
  const view = useConfidenceView();
  const choices = useChartOverlayChoices();
  const source = enabled && adapter && view && coin != null && view.coin === coin ? view.read.overlays : null;
  // The types the overlays menu has on. Memoised: the layout effect below
  // keys on this array, so it must be the same one until something changes.
  const overlays = useMemo(() => {
    if (!source) return null;
    const shown = visibleOverlays(source, choices);
    return shown.length > 0 ? shown : null;
  }, [source, choices]);
  /** Half of one score candle, in seconds: anchors sit at their candle's centre. */
  const halfCandleS = view ? TF_MS[view.tf] / 2000 : 0;
  /** The chart is on the score's own interval: anchors are its bar times. */
  const sameInterval = view != null && chartTf === view.tf;
  const svgRef = useRef<SVGSVGElement | null>(null);
  const clipId = useId();
  const [drawn, setDrawn] = useState<Drawn | null>(null);
  const wakeRef = useRef<(() => void) | null>(null);

  // A layout effect: the first pass runs before the browser paints, so a
  // score that is published again (the ticket re-runs it whenever its levels
  // change) swaps its shapes in without a blank frame. The frames after it
  // catch the chart's own layout.
  useLayoutEffect(() => {
    const pane = svgRef.current?.parentElement ?? null;
    if (!adapter || !overlays || !pane) return;
    let sig = "";
    /** One measuring pass; true when a shape moved. */
    const measure = (): boolean => {
      const width = adapter.plotWidth?.() ?? pane.clientWidth;
      const height = plotHeight(pane);
      // One span per pass: it is good until the chart's next change.
      const span = adapter.timeSpan?.() ?? null;
      // Every anchor at the centre of its own score candle (see the header):
      // the chart's own candle on the score's interval, the span otherwise.
      const map: PlotMap = {
        x: (t, orFirst = false) => anchorX(t, halfCandleS, span, (u) => adapter.timeToX(u), orFirst, sameInterval),
        y: (p) => adapter.priceToY(p),
        width,
        height,
      };
      const logo = logoBox(pane);
      const geometry = overlayGeometry(overlays, map, logo ? [logo] : []);
      const next = JSON.stringify([width, height, geometry]);
      if (next === sig) return false;
      sig = next;
      setDrawn({ overlays, adapter, geometry, width, height });
      return true;
    };
    let raf = 0;
    let held = false;
    let until = 0;
    let quiet = 0;
    const frame = () => {
      raf = 0;
      if (measure()) quiet = 0;
      else quiet += 1;
      if (held || quiet < SETTLED || performance.now() < until) raf = requestAnimationFrame(frame);
    };
    const wake = () => {
      quiet = 0;
      if (raf === 0) raf = requestAnimationFrame(frame);
    };
    wakeRef.current = wake;
    const off = adapter.subscribe(wake);
    // The price pane: the chart's pointer events pass through it on their
    // way up, the price axis's included.
    const down = () => {
      held = true;
      wake();
    };
    // On the window: a drag of the axis may be let go anywhere.
    const up = () => {
      if (!held) return;
      held = false;
      until = performance.now() + TAIL_MS;
      wake();
    };
    const wheel = () => {
      until = performance.now() + TAIL_MS;
      wake();
    };
    pane.addEventListener("pointerdown", down, { passive: true });
    pane.addEventListener("wheel", wheel, { passive: true });
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", up);
    measure();
    wake();
    return () => {
      wakeRef.current = null;
      off();
      pane.removeEventListener("pointerdown", down);
      pane.removeEventListener("wheel", wheel);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", up);
      cancelAnimationFrame(raf);
    };
  }, [adapter, overlays, halfCandleS, sameInterval]);

  // Every render may follow new candles or a tick, which can rescale the
  // price axis without a notification: look again (a pass that finds nothing
  // moved changes nothing).
  useEffect(() => {
    wakeRef.current?.();
  });

  if (!overlays) return null;
  const d = drawn && drawn.overlays === overlays && drawn.adapter === adapter ? drawn : null;
  return (
    <svg
      ref={svgRef}
      aria-hidden
      data-confidence-overlay
      className="pointer-events-none absolute inset-0 z-[5] h-full w-full animate-sigma-overlay-in"
    >
      {d && (
        <>
          <defs>
            <clipPath id={clipId}>
              <rect x={0} y={0} width={d.width} height={d.height} />
            </clipPath>
          </defs>
          <g clipPath={`url(#${clipId})`}>
            {d.geometry.rects.map((r) => (
              <rect
                key={r.key}
                x={r.x}
                y={r.y}
                width={r.w}
                height={r.h}
                fill={r.color}
                fillOpacity={r.fill}
                stroke={r.stroke > 0 ? r.color : "none"}
                strokeOpacity={r.stroke}
                strokeWidth={1}
              />
            ))}
            {d.geometry.lines.map((l) => (
              <line
                key={l.key}
                x1={l.x1}
                x2={l.x2}
                y1={l.y}
                y2={l.y}
                stroke={l.color}
                strokeOpacity={l.opacity}
                strokeWidth={l.width}
                strokeDasharray={l.dashed ? "4 3" : undefined}
              />
            ))}
            {d.geometry.paths.map((p) => (
              <polyline
                key={p.key}
                points={p.points}
                fill="none"
                stroke={p.color}
                strokeWidth={1.25}
                strokeLinejoin="round"
                strokeLinecap="round"
                opacity={0.9}
              />
            ))}
            {d.geometry.labels.map((l) => (
              <text
                key={l.key}
                x={l.x + 3}
                y={l.y + l.h - 2.5}
                fontSize={l.size}
                fontWeight={800}
                fill={l.color}
                // A card-coloured halo keeps the label readable over candles
                // (the analysis chart's own recipe).
                stroke={COLOR.card}
                strokeWidth={3}
                paintOrder="stroke"
                style={{ textTransform: "uppercase", letterSpacing: "0.04em" }}
              >
                {l.text}
              </text>
            ))}
          </g>
        </>
      )}
    </svg>
  );
}
