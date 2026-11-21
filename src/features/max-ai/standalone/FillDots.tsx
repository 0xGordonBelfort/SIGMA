"use client";
// The reader's own filled trades, drawn on the price pane as thick dots: one
// per fill, on the candle whose time span contains it, at the price it filled.
// Green with an up arrow for a buy, red with a down arrow for a sell — the
// arrow, the word in the readout and the label carry the side, never the
// colour alone. Each dot is a real button whose readout opens on hover,
// keyboard focus and tap.
//
// These are facts about the reader's account, not analysis: they are drawn
// with the Max AI overlay on or off, and this file must never read or name the
// analysis layer. It must also never: invent or round a number (the readout
// shows every digit the fill carries), draw a fill the loaded candles do not
// cover, take pointer events anywhere but on a dot (the chart under it must
// pan and zoom as if this layer were not there), or poll — positions are
// re-measured from the chart's own change notifications, once per frame.
import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { ArrowDown, ArrowUp } from "lucide-react";
import type { Bar, ChartAdapter } from "../types";
import { barInterval, cleanBars } from "../core/chartLayers";

export interface ChartFill {
  /** Unix seconds. */
  time: number;
  side: "buy" | "sell";
  price: number;
  size: number;
}

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** Only the most recent fills are drawn; a busy account would otherwise bury
 *  the candles. */
export const MAX_FILL_DOTS = 60;
/** Visible radius of a dot: 10px of colour inside a 2px dark outline. */
const DOT_R = 7;
/** Dots closer than this on both axes cover each other's centre, where the
 *  arrow is — and the arrow, not the colour, is what says buy or sell. Two
 *  past the radius, so the shaft and a barb of every arrow stay in view. */
const NEAR_PX = DOT_R + 2;
/** How far an overlapping dot is moved aside, and how many times each way. One
 *  step clears NEAR_PX, so a moved dot never lands on the one it moved off. */
const NUDGE_PX = NEAR_PX;
const NUDGE_TRIES = 8;
/** When a whole row is full (a large order filled in many parts on one long
 *  candle), further dots go on rows this many steps above and below. Seven
 *  rows of seventeen hold more than MAX_FILL_DOTS. */
const NUDGE_ROWS = 3;

const BUY = "#4ade80";
const SELL = "#fb7185";

export interface SnappedFill {
  key: string;
  fill: ChartFill;
  /** Open time of the candle the fill happened in. */
  barTime: number;
}

/** Each fill on the candle whose span contains it, oldest first, capped at the
 *  `max` most recent. A fill before the first loaded candle, after the last
 *  candle's end, or inside a hole in the candles is left out: there is no
 *  candle to put it on, and a dot on a neighbouring candle would misdate it.
 *  `times` must be strictly increasing (cleanBars). */
export function snapFillsToBars(
  fills: readonly ChartFill[],
  times: readonly number[],
  interval: number | null,
  max = MAX_FILL_DOTS
): SnappedFill[] {
  const n = times.length;
  if (n === 0) return [];
  const out: SnappedFill[] = [];
  const seen = new Map<string, number>();
  for (const fill of fills) {
    if (!fill || (fill.side !== "buy" && fill.side !== "sell")) continue;
    if (!Number.isFinite(fill.time) || !Number.isFinite(fill.price) || !Number.isFinite(fill.size)) continue;
    if (fill.time < times[0]) continue;
    let lo = 0;
    let hi = n - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (times[mid] <= fill.time) lo = mid;
      else hi = mid - 1;
    }
    // Without an interval (a single candle) only a fill at the candle's own
    // open time can be said to belong to it.
    const end = interval != null && interval > 0 ? times[lo] + interval : times[lo];
    if (fill.time !== times[lo] && fill.time >= end) continue;
    const base = `${fill.time}:${fill.side}:${fill.price}:${fill.size}`;
    const dup = seen.get(base) ?? 0;
    seen.set(base, dup + 1);
    out.push({ key: dup ? `${base}:${dup}` : base, fill, barTime: times[lo] });
  }
  // Stable, so two fills in the same second keep the order they came in.
  out.sort((a, b) => a.fill.time - b.fill.time);
  return max > 0 && out.length > max ? out.slice(out.length - max) : out;
}

export interface DotPoint {
  key: string;
  x: number;
  y: number;
}

const inRect = (x: number, y: number, r: Rect, pad: number) =>
  x > r.x - pad && x < r.x + r.w + pad && y > r.y - pad && y < r.y + r.h + pad;

/** Where each dot is drawn. A dot that would cover the centre of one already
 *  placed is moved aside — right or left, whichever free place is nearer its
 *  candle, and onto a row just above or below once that row is full — so every dot
 *  keeps its arrow in view and none is hidden behind another. A dot whose
 *  centre is off the plot, or that would sit on an obstacle (the attribution
 *  logo, the tools button), is not drawn. The readout, not the dot's exact
 *  pixel, carries the fill's price and time. */
export function spreadDots(
  points: readonly DotPoint[],
  width: number,
  height: number,
  obstacles: readonly Rect[] = [],
  radius = DOT_R
): DotPoint[] {
  const placed: DotPoint[] = [];
  if (!(width > 0) || !(height > 0)) return placed;
  // The CENTRE decides, not the whole dot: the newest fills sit on the last
  // candle, which a fitted chart draws within a pixel or two of the plot's
  // right edge, and those are the dots the reader most expects to see.
  const fits = (x: number, y: number) => x >= 0 && x <= width && y >= 0 && y <= height;
  const blocked = (x: number, y: number) => obstacles.some((o) => inRect(x, y, o, radius));
  const taken = (x: number, y: number) =>
    placed.some((p) => Math.abs(p.x - x) < NEAR_PX && Math.abs(p.y - y) < NEAR_PX);
  /** A free x on the row at `y`, nearest the dot's own candle; null when the
   *  row is full both ways. A moved dot keeps off the obstacles as well. */
  const seek = (px: number, y: number): number | null => {
    if (!taken(px, y)) return px;
    // Right then left at each distance, so a moved dot stays as near its own
    // candle as the others allow.
    for (let i = 1; i <= NUDGE_TRIES; i++) {
      for (const dir of [1, -1]) {
        const x = px + dir * i * NUDGE_PX;
        if (fits(x, y) && !taken(x, y) && !blocked(x, y)) return x;
      }
    }
    return null;
  };
  for (const p of points) {
    if (!Number.isFinite(p.x) || !Number.isFinite(p.y) || !fits(p.x, p.y)) continue;
    // Where the fill itself is: on an obstacle it is left out, not moved to
    // somewhere the reader would take for another candle.
    if (blocked(p.x, p.y)) continue;
    let spot: { x: number; y: number } | null = null;
    for (let row = 0; row <= NUDGE_ROWS && !spot; row++) {
      for (const side of row === 0 ? [0] : [-1, 1]) {
        const y = p.y + side * row * NUDGE_PX;
        if (!fits(p.x, y) || blocked(p.x, y)) continue;
        const x = seek(p.x, y);
        if (x != null) {
          spot = { x, y };
          break;
        }
      }
    }
    // No room anywhere near (a plot a few pixels wide): drawn where it is
    // rather than dropped — a fill the reader made is never silently missing.
    placed.push({ key: p.key, x: spot?.x ?? p.x, y: spot?.y ?? p.y });
  }
  return placed;
}

/** Every digit the number carries, with thousands separators and no rounding.
 *  String(n) is the shortest text that reads back as the same number, so
 *  nothing is added and nothing is lost; exponent notation is written out. */
export function exactDigits(n: number): string {
  if (!Number.isFinite(n)) return "—";
  let s = String(Math.abs(n));
  const e = s.search(/e/i);
  if (e >= 0) {
    const mantissa = s.slice(0, e);
    const exp = Number(s.slice(e + 1));
    const dot = mantissa.indexOf(".");
    const digits = mantissa.replace(".", "");
    const point = (dot < 0 ? mantissa.length : dot) + exp;
    if (point <= 0) s = `0.${"0".repeat(-point)}${digits}`;
    else if (point >= digits.length) s = digits + "0".repeat(point - digits.length);
    else s = `${digits.slice(0, point)}.${digits.slice(point)}`;
  }
  const [whole, frac] = s.split(".");
  const grouped = whole.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  return `${n < 0 ? "-" : ""}${grouped}${frac ? `.${frac}` : ""}`;
}

/** A price in full. Padded to cents (never cut to them): "$57,247.00",
 *  "$0.00001234". */
export function exactPrice(n: number): string {
  if (!Number.isFinite(n)) return "—";
  const s = exactDigits(Math.abs(n));
  const dot = s.indexOf(".");
  const decimals = dot < 0 ? 0 : s.length - dot - 1;
  const padded = decimals >= 2 ? s : `${s}${dot < 0 ? "." : ""}${"0".repeat(2 - decimals)}`;
  return `${n < 0 ? "-" : ""}$${padded}`;
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
/** "21 Nov 14:02", in the reader's own time zone like the chart's axis. */
export function fillTimeLabel(unixSec: number): string {
  const d = new Date(unixSec * 1000);
  if (Number.isNaN(d.getTime())) return "—";
  const two = (v: number) => String(v).padStart(2, "0");
  return `${d.getDate()} ${MONTHS[d.getMonth()]} ${two(d.getHours())}:${two(d.getMinutes())}`;
}

const sideWord = (side: ChartFill["side"]) => (side === "buy" ? "Bought" : "Sold");
const sizeText = (fill: ChartFill, unit?: string) => `${exactDigits(fill.size)}${unit ? ` ${unit}` : ""}`;

/** "Bought 0.00034 BTC at $57,247.00, 21 Nov 14:02". */
export function fillLabel(fill: ChartFill, unit?: string): string {
  return `${sideWord(fill.side)} ${sizeText(fill, unit)} at ${exactPrice(fill.price)}, ${fillTimeLabel(fill.time)}`;
}

/** The attribution logo's rectangle in the layer's own pixels, read from the
 *  DOM because it rides the pane's bottom edge. null when there is none. */
function logoRect(layer: HTMLElement): Rect | null {
  const logo = layer.parentElement?.querySelector<HTMLElement>("a#tv-attr-logo");
  if (!logo) return null;
  const host = layer.getBoundingClientRect();
  const r = logo.getBoundingClientRect();
  if (r.width <= 0 || r.height <= 0 || host.width <= 0 || host.height <= 0) return null;
  // Screen rects carry any scale an ancestor applies; the layer is laid out
  // in unscaled pixels.
  const sx = layer.offsetWidth / host.width || 1;
  const sy = layer.offsetHeight / host.height || 1;
  return { x: (r.left - host.left) * sx, y: (r.top - host.top) * sy, w: r.width * sx, h: r.height * sy };
}

/** Height of the plot itself. The layer covers the chart's time axis too, and
 *  a price below the visible range must not put a dot on the axis. The library
 *  lays the chart out as a table whose first row is the pane. */
function plotHeight(layer: HTMLElement): number {
  const row = layer.parentElement?.querySelector<HTMLElement>("table tr");
  const h = row?.offsetHeight ?? 0;
  return h > 0 && h <= layer.clientHeight ? h : layer.clientHeight;
}

const FOCUS = "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white";

/** Lay it inside the price pane's box (MaxChart's `overlay` slot), over the
 *  chart and under the chart-tools menu. */
export function FillDots({
  adapter,
  bars,
  fills,
  unit,
  avoid,
}: {
  adapter: ChartAdapter | null;
  /** The candles on the chart: a fill is placed on the one that contains it. */
  bars: Bar[];
  fills: readonly ChartFill[];
  /** What the size counts ("BTC"). Left out of the readout when not given. */
  unit?: string;
  /** Rectangles in the pane's pixels a dot must not cover. */
  avoid?: readonly Rect[];
}) {
  const layerRef = useRef<HTMLDivElement | null>(null);
  const tipId = useId();
  const [dots, setDots] = useState<DotPoint[]>([]);
  // `h` is the plot (where a dot may be); `layerH` is this layer, which also
  // covers the chart's time axis when the price pane carries it — and CSS
  // `bottom` is measured from the layer's edge, not the plot's.
  const [box, setBox] = useState({ w: 0, h: 0, layerH: 0 });
  const [open, setOpen] = useState<string | null>(null);

  const snapped = useMemo(() => {
    const clean = cleanBars(bars);
    return snapFillsToBars(
      fills,
      clean.map((b) => b.time),
      barInterval(clean)
    );
  }, [bars, fills]);
  const byKey = useMemo(() => new Map(snapped.map((s) => [s.key, s])), [snapped]);
  const avoidKey = (avoid ?? []).map((r) => `${r.x},${r.y},${r.w},${r.h}`).join(";");

  const measure = useCallback(() => {
    const layer = layerRef.current;
    if (!layer || !adapter || snapped.length === 0) {
      setDots((prev) => (prev.length ? [] : prev));
      return;
    }
    const width = adapter.plotWidth?.() ?? layer.clientWidth;
    const height = plotHeight(layer);
    const points: DotPoint[] = [];
    for (const s of snapped) {
      const x = adapter.timeToX(s.barTime);
      const y = adapter.priceToY(s.fill.price);
      if (x == null || y == null) continue;
      // Half pixels are as fine as a dot can be seen to move.
      points.push({ key: s.key, x: Math.round(x * 2) / 2, y: Math.round(y * 2) / 2 });
    }
    const logo = logoRect(layer);
    const obstacles = avoidKey
      ? avoidKey.split(";").map((t) => {
          const [x, y, w, h] = t.split(",").map(Number);
          return { x, y, w, h };
        })
      : [];
    if (logo) obstacles.push(logo);
    const next = spreadDots(points, width, height, obstacles);
    // The chart reports every crosshair move; state changes only when a dot
    // actually moved.
    setDots((prev) =>
      prev.length === next.length && prev.every((p, i) => p.key === next[i].key && p.x === next[i].x && p.y === next[i].y)
        ? prev
        : next
    );
    setBox((prev) =>
      prev.w === layer.clientWidth && prev.h === height && prev.layerH === layer.clientHeight
        ? prev
        : { w: layer.clientWidth, h: height, layerH: layer.clientHeight }
    );
  }, [adapter, snapped, avoidKey]);

  // One measure per frame however many notifications arrive in it.
  const raf = useRef(0);
  const schedule = useCallback(() => {
    cancelAnimationFrame(raf.current);
    raf.current = requestAnimationFrame(measure);
  }, [measure]);
  useEffect(() => {
    schedule();
    const off = adapter?.subscribe(schedule);
    return () => {
      cancelAnimationFrame(raf.current);
      off?.();
    };
  }, [adapter, schedule]);

  // The readout closes on Escape and on a press anywhere that is not a dot —
  // also when it was opened by hover or tap and nothing holds the focus.
  useEffect(() => {
    if (open == null) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(null);
    };
    const onPointer = (e: PointerEvent) => {
      const t = e.target;
      if (!(t instanceof Element) || !t.closest("[data-fill-dot]") || !layerRef.current?.contains(t)) setOpen(null);
    };
    document.addEventListener("keydown", onKey);
    document.addEventListener("pointerdown", onPointer);
    return () => {
      document.removeEventListener("keydown", onKey);
      document.removeEventListener("pointerdown", onPointer);
    };
  }, [open]);

  const shown = open == null ? null : dots.find((d) => d.key === open);
  const shownFill = shown ? byKey.get(shown.key)?.fill : undefined;
  // The readout stays inside the chart: it opens toward whichever side and
  // whichever of above / below has the room.
  const tipLeft = shown ? shown.x > box.w / 2 : false;
  const tipAbove = shown ? shown.y > box.h / 2 : false;
  const GAP = DOT_R + 5;

  return (
    // z-[6]: the library's canvases carry z-indexes of their own and would
    // otherwise take the pointer from the dots; the analysis overlay is z-[5]
    // and the chart-tools menu z-10, which must stay on top.
    <div ref={layerRef} className="pointer-events-none absolute inset-0 z-[6]">
      {dots.map((d) => {
        const fill = byKey.get(d.key)?.fill;
        if (!fill) return null;
        const buy = fill.side === "buy";
        const Arrow = buy ? ArrowUp : ArrowDown;
        return (
          <button
            key={d.key}
            type="button"
            tabIndex={0}
            data-fill-dot=""
            aria-label={fillLabel(fill, unit)}
            aria-describedby={open === d.key ? tipId : undefined}
            // No larger than what is seen: nudged dots overlap, and an unseen
            // margin would take the pointer from the neighbour under it.
            className={`pointer-events-auto absolute flex h-[14px] w-[14px] -translate-x-1/2 -translate-y-1/2 cursor-default items-center justify-center rounded-full ${FOCUS}`}
            style={{ left: d.x, top: d.y }}
            onPointerEnter={() => setOpen(d.key)}
            onPointerLeave={(e) => {
              // A focused dot keeps its readout when the pointer wanders off.
              if (document.activeElement !== e.currentTarget) setOpen((cur) => (cur === d.key ? null : cur));
            }}
            onFocus={() => setOpen(d.key)}
            onBlur={() => setOpen((cur) => (cur === d.key ? null : cur))}
            // A tap: touch leaves the dot (closing the hover) before the click.
            onClick={() => setOpen(d.key)}
          >
            <span
              aria-hidden
              className="flex h-[14px] w-[14px] items-center justify-center rounded-full border-2 border-[#0e100e]"
              style={{ backgroundColor: buy ? BUY : SELL }}
            >
              <Arrow size={8} strokeWidth={4} className="text-[#0e100e]" />
            </span>
          </button>
        );
      })}
      {shown && shownFill && (
        <div
          id={tipId}
          role="tooltip"
          className="pointer-events-none absolute z-[1] w-max animate-sigma-overlay-in rounded-lg border border-[#232723] bg-[#0e100e]/95 px-2 py-1.5 text-[11px] leading-4 text-[#c9d1c9] shadow-xl shadow-black/60 backdrop-blur-sm"
          style={{
            ...(tipLeft ? { right: Math.max(0, box.w - shown.x + GAP) } : { left: shown.x + GAP }),
            ...(tipAbove ? { bottom: Math.max(0, box.layerH - shown.y + GAP) } : { top: shown.y + GAP }),
            maxWidth: Math.max(120, (tipLeft ? shown.x : box.w - shown.x) - GAP - 4),
          }}
        >
          <p className="flex items-center gap-1 font-bold" style={{ color: shownFill.side === "buy" ? BUY : SELL }}>
            {shownFill.side === "buy" ? <ArrowUp size={11} aria-hidden /> : <ArrowDown size={11} aria-hidden />}
            {sideWord(shownFill.side)}
          </p>
          <dl className="mt-0.5 grid grid-cols-[auto_auto] gap-x-3 tabular-nums">
            <dt className="text-[#8b938b]">Price</dt>
            <dd className="break-all text-right font-bold text-white">{exactPrice(shownFill.price)}</dd>
            <dt className="text-[#8b938b]">Size</dt>
            <dd className="break-all text-right text-white">{sizeText(shownFill, unit)}</dd>
            <dt className="text-[#8b938b]">Time</dt>
            <dd className="text-right text-white">{fillTimeLabel(shownFill.time)}</dd>
          </dl>
        </div>
      )}
    </div>
  );
}
