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
//
// The reader's OPEN limit orders ride the same layer: a blue ring at the limit
// price with a faint dashed line running to the plot's right edge, because the
// order is still waiting there. A ring, not a filled disc with an arrow, so an
// order is never mistaken for a fill by anyone who cannot tell blue from green.
// Nothing here turns a dot from blue to green or red: an order that fills
// leaves `orders` and arrives in `fills`, and the two lists draw themselves. A
// cancelled order is in neither list and simply goes. There is no cancel
// control on a dot — cancelling lives in the account menu.
import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import { ArrowDown, ArrowUp, Clock } from "lucide-react";
import type { Bar, ChartAdapter } from "../types";
import { barInterval, cleanBars } from "../core/chartLayers";

export interface ChartFill {
  /** Unix seconds. */
  time: number;
  side: "buy" | "sell";
  price: number;
  size: number;
}

/** A resting limit order that has not (or not wholly) filled. */
export interface ChartOrder {
  id: number;
  /** Unix seconds the order was placed. */
  time: number;
  side: "buy" | "sell";
  price: number;
  /** What is still open. */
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

/** Only the most recent open orders are drawn. */
export const MAX_ORDER_DOTS = 40;

const BUY = "#4ade80";
const SELL = "#fb7185";
const OPEN = "#38bdf8";
/** The waiting line: the dot's blue, faint enough to sit behind the candles. */
const OPEN_LINE = "rgba(56,189,248,0.45)";

export interface SnappedFill {
  key: string;
  fill: ChartFill;
  /** Open time of the candle the fill happened in. */
  barTime: number;
}

/** Open time of the candle whose span contains `time`, or null when no loaded
 *  candle does. `times` must be strictly increasing (cleanBars). */
function barOpenFor(time: number, times: readonly number[], interval: number | null): number | null {
  const n = times.length;
  if (n === 0 || time < times[0]) return null;
  let lo = 0;
  let hi = n - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (times[mid] <= time) lo = mid;
    else hi = mid - 1;
  }
  // Without an interval (a single candle) only a time equal to the candle's
  // own open time can be said to belong to it.
  const end = interval != null && interval > 0 ? times[lo] + interval : times[lo];
  if (time !== times[lo] && time >= end) return null;
  return times[lo];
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
  if (times.length === 0) return [];
  const out: SnappedFill[] = [];
  const seen = new Map<string, number>();
  for (const fill of fills) {
    if (!fill || (fill.side !== "buy" && fill.side !== "sell")) continue;
    if (!Number.isFinite(fill.time) || !Number.isFinite(fill.price) || !Number.isFinite(fill.size)) continue;
    const barTime = barOpenFor(fill.time, times, interval);
    if (barTime == null) continue;
    const base = `${fill.time}:${fill.side}:${fill.price}:${fill.size}`;
    const dup = seen.get(base) ?? 0;
    seen.set(base, dup + 1);
    out.push({ key: dup ? `${base}:${dup}` : base, fill, barTime });
  }
  // Stable, so two fills in the same second keep the order they came in.
  out.sort((a, b) => a.fill.time - b.fill.time);
  return max > 0 && out.length > max ? out.slice(out.length - max) : out;
}

export interface SnappedOrder {
  /** By order id, so a dot follows its order and goes when the id goes. */
  key: string;
  order: ChartOrder;
  /** Open time of the candle the order was placed in; null when that candle
   *  is not loaded (placed before the loaded range, or in a candle not yet
   *  delivered) — the dot then waits at the plot's right edge. */
  barTime: number | null;
}

/** The open orders to draw, oldest first, capped at the `max` most recent.
 *  Unlike a fill, an order no candle covers is KEPT: it is still open, so it
 *  still has to be seen. A repeated id is drawn once. */
export function snapOrdersToBars(
  orders: readonly ChartOrder[],
  times: readonly number[],
  interval: number | null,
  max = MAX_ORDER_DOTS
): SnappedOrder[] {
  const out: SnappedOrder[] = [];
  const seen = new Set<number>();
  for (const order of orders) {
    if (!order || (order.side !== "buy" && order.side !== "sell")) continue;
    if (!Number.isFinite(order.id) || !Number.isFinite(order.time)) continue;
    if (!Number.isFinite(order.price) || !Number.isFinite(order.size)) continue;
    if (seen.has(order.id)) continue;
    seen.add(order.id);
    out.push({ key: `order:${order.id}`, order, barTime: barOpenFor(order.time, times, interval) });
  }
  out.sort((a, b) => a.order.time - b.order.time);
  return max > 0 && out.length > max ? out.slice(out.length - max) : out;
}

/** What the previous account snapshot held, as far as the hand-over needs. */
export interface HandOverMemo {
  /** Side, limit price and open size by order id. */
  orders: ReadonlyMap<number, { side: ChartOrder["side"]; price: number; size: number }>;
  /** How many fills there were of each time / side / price / size. */
  fillCounts: ReadonlyMap<string, number>;
}

const fillIdentity = (f: ChartFill) => `${f.time}:${f.side}:${f.price}:${f.size}`;

export function handOverMemo(orders: readonly SnappedOrder[], fills: readonly ChartFill[]): HandOverMemo {
  const sizes = new Map<number, { side: ChartOrder["side"]; price: number; size: number }>();
  for (const o of orders) sizes.set(o.order.id, { side: o.order.side, price: o.order.price, size: o.order.size });
  const fillCounts = new Map<string, number>();
  for (const f of fills) {
    if (!f) continue;
    const k = fillIdentity(f);
    fillCounts.set(k, (fillCounts.get(k) ?? 0) + 1);
  }
  return { orders: sizes, fillCounts };
}

/** Ids of open orders whose dot is withheld for THIS snapshot because their
 *  fill has just arrived and the order list has not caught up.
 *
 *  The fills and the open orders are two lists, and one can be a moment ahead
 *  of the other: a fill is reported while the order it closed is still listed.
 *  Drawn as given, that is a blue dot and a green one for the same trade. So
 *  an order is held back when a fill of its side at its exact price, dated in
 *  the order's candle or later, is NEW since the previous snapshot while the
 *  order's open size has not moved.
 *
 *  A plain "same side and price, so hide it" would be wrong for a PARTIAL
 *  fill, which leaves the order open: there the open size shrinks in the same
 *  snapshot the fill arrives in, so the order is not held and both are drawn.
 *
 *  Nor may a fill that belongs to ANOTHER order hide this one, or a live order
 *  would blink out for a whole poll. So the new fills are treated as a
 *  quantity to be accounted for, per side and price: first by the orders that
 *  LEFT the list in this snapshot (a sibling resting at the same price that
 *  filled explains its own fill), then by the listed orders, oldest first,
 *  and an order is held only when what is left covers its whole open size. A
 *  smaller new fill against an unchanged order is a partial fill whose order
 *  row is late — both are drawn, which is what a partial fill looks like.
 *
 *  And it is held for one snapshot only — an order still listed in the next
 *  one really is open, and an open order must never stay hidden. With no
 *  previous snapshot (first load) the order list is taken at its word. */
export function heldOrderIds(
  prev: HandOverMemo | null,
  orders: readonly SnappedOrder[],
  fills: readonly ChartFill[]
): Set<number> {
  const held = new Set<number>();
  if (!prev || orders.length === 0 || fills.length === 0) return held;
  const seen = new Map<string, number>();
  const fresh: ChartFill[] = [];
  for (const f of fills) {
    if (!f) continue;
    const k = fillIdentity(f);
    const n = (seen.get(k) ?? 0) + 1;
    seen.set(k, n);
    if (n > (prev.fillCounts.get(k) ?? 0)) fresh.push(f);
  }
  if (fresh.length === 0) return held;
  const at = (side: string, price: number) => `${side}:${price}`;
  // Fill quantity already explained, per side and price: by orders that left
  // the list, then by each order held below.
  const spent = new Map<string, number>();
  const listed = new Set(orders.map((o) => o.order.id));
  for (const [id, o] of prev.orders) {
    if (listed.has(id)) continue;
    const k = at(o.side, o.price);
    spent.set(k, (spent.get(k) ?? 0) + o.size);
  }
  for (const { order, barTime } of orders) {
    if (prev.orders.get(order.id)?.size !== order.size) continue;
    const since = barTime ?? order.time;
    let arrived = 0;
    for (const f of fresh) if (f.side === order.side && f.price === order.price && f.time >= since) arrived += f.size;
    const k = at(order.side, order.price);
    const left = arrived - (spent.get(k) ?? 0);
    // Sizes are sums of decimal fractions; a part in a billion is rounding.
    if (order.size > 0 && left >= order.size * (1 - 1e-9)) {
      held.add(order.id);
      spent.set(k, (spent.get(k) ?? 0) + order.size);
    }
  }
  return held;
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
const sizeText = (fill: { size: number }, unit?: string) => `${exactDigits(fill.size)}${unit ? ` ${unit}` : ""}`;

/** "Bought 0.00034 BTC at $57,247.00, 21 Nov 14:02". */
export function fillLabel(fill: ChartFill, unit?: string): string {
  return `${sideWord(fill.side)} ${sizeText(fill, unit)} at ${exactPrice(fill.price)}, ${fillTimeLabel(fill.time)}`;
}

const orderSideWord = (side: ChartOrder["side"]) => (side === "buy" ? "Buy limit" : "Sell limit");

/** "Open order · Buy limit 0.00041 BTC at $48,300.00 · placed 21 Nov 14:02". */
export function orderLabel(order: ChartOrder, unit?: string): string {
  return `Open order · ${orderSideWord(order.side)} ${sizeText(order, unit)} at ${exactPrice(order.price)} · placed ${fillTimeLabel(order.time)}`;
}

/** How much waiting line every open order keeps to the right of its dot. A
 *  new order is placed in the newest candle, which a fitted chart draws at the
 *  plot's very edge: without this the usual order would be a bare ring beside
 *  the newest fills, with no line to say it is still waiting. */
export const ORDER_LINE_STUB = 20;

/** Where an open order's dot goes along the time axis: on the candle it was
 *  placed in while that candle is on screen and leaves room for the line, else
 *  near the plot's right edge — an order placed long ago, scrolled out of
 *  view, or placed in the newest candles is still open and still has to be
 *  seen at its price, with its line. `barX` is the candle's x, null when
 *  unknown. */
export function orderDotX(barX: number | null, width: number, radius = DOT_R): number {
  // The whole ring on the plot and clear of the price axis, then the stub.
  const edge = Math.max(0, width - radius - 1 - ORDER_LINE_STUB);
  return barX == null || !Number.isFinite(barX) || barX < 0 || barX > edge ? edge : barX;
}

/** orderDotX, kept off the obstacles. A fill under the attribution logo or the
 *  tools button is left out, but an order there is still open and must still
 *  be seen: its dot goes to the right-edge place instead, at the same price. */
export function orderSpotX(
  barX: number | null,
  y: number,
  width: number,
  obstacles: readonly Rect[],
  radius = DOT_R
): number {
  const x = orderDotX(barX, width, radius);
  return obstacles.some((o) => inRect(x, y, o, radius)) ? orderDotX(null, width, radius) : x;
}

/** Where an order's waiting line starts: at the dot's rim, or past any
 *  obstacle lying on the line to the dot's right (the line must not be drawn
 *  across the attribution logo or the tools button). */
export function orderLineStart(x: number, y: number, obstacles: readonly Rect[], radius = DOT_R): number {
  let from = x + radius;
  for (const o of obstacles) {
    if (y < o.y - 1 || y > o.y + o.h + 1) continue;
    const right = o.x + o.w + 2;
    if (right > from && o.x + o.w > x) from = right;
  }
  return from;
}

/** A dot as drawn. An open order's also carries its waiting line: from
 *  `lineX` to the plot's right edge at `lineY`, the order's true price — the
 *  dot itself may have been moved aside from it. */
interface PlacedDot extends DotPoint {
  lineX?: number;
  lineY?: number;
}

const sameDot = (a: PlacedDot, b: PlacedDot) =>
  a.key === b.key && a.x === b.x && a.y === b.y && a.lineX === b.lineX && a.lineY === b.lineY;

const NO_HELD: ReadonlySet<number> = new Set<number>();
const NO_ORDERS: readonly ChartOrder[] = [];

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
  orders = NO_ORDERS,
  unit,
  avoid,
  avoidRight,
}: {
  adapter: ChartAdapter | null;
  /** The candles on the chart: a fill is placed on the one that contains it. */
  bars: Bar[];
  fills: readonly ChartFill[];
  /** The reader's open limit orders on this market. Absent = fills only. */
  orders?: readonly ChartOrder[];
  /** What the size counts ("BTC"). Left out of the readout when not given. */
  unit?: string;
  /** Rectangles in the pane's pixels a dot must not cover. */
  avoid?: readonly Rect[];
  /** A box at the plot's top-right corner a dot must not cover (`w` wide,
   *  `h` tall, measured from the plot's right edge). */
  avoidRight?: { w: number; h: number } | null;
}) {
  const layerRef = useRef<HTMLDivElement | null>(null);
  const tipId = useId();
  const [dots, setDots] = useState<PlacedDot[]>([]);
  // `h` is the plot (where a dot may be); `layerH` is this layer, which also
  // covers the chart's time axis when the price pane carries it — and CSS
  // `bottom` is measured from the layer's edge, not the plot's.
  // `plotW` is the plot without the price axis: where a waiting line ends.
  const [box, setBox] = useState({ w: 0, h: 0, layerH: 0, plotW: 0 });
  const [open, setOpen] = useState<string | null>(null);

  const [snapped, snappedOrders] = useMemo(() => {
    const clean = cleanBars(bars);
    const times = clean.map((b) => b.time);
    const interval = barInterval(clean);
    return [snapFillsToBars(fills, times, interval), snapOrdersToBars(orders, times, interval)] as const;
  }, [bars, fills, orders]);
  const byKey = useMemo(() => new Map(snapped.map((s) => [s.key, s])), [snapped]);

  // The hand-over from open order to fill (see heldOrderIds). A layout effect,
  // so the held set is in place before the browser paints the snapshot that
  // brought the fill: the blue dot is gone in the same frame, never shown
  // beside its own fill.
  const [held, setHeld] = useState<ReadonlySet<number>>(NO_HELD);
  const last = useRef<{ orders: readonly ChartOrder[]; fills: readonly ChartFill[]; memo: HandOverMemo } | null>(null);
  useLayoutEffect(() => {
    const prev = last.current;
    // Same lists as last time (a re-run, or new candles only): not a new
    // snapshot, and comparing it with itself would release every held order.
    if (prev && prev.orders === orders && prev.fills === fills) return;
    const next = heldOrderIds(prev?.memo ?? null, snappedOrders, fills);
    last.current = { orders, fills, memo: handOverMemo(snappedOrders, fills) };
    setHeld((cur) => (next.size === 0 ? (cur.size === 0 ? cur : NO_HELD) : next));
  }, [orders, fills, snappedOrders]);
  // Keyed by order id: an order that has left the prop has no entry here, and
  // its dot is not rendered from this very render on, whatever `dots` holds.
  const drawnOrders = useMemo(
    () => (held.size ? snappedOrders.filter((s) => !held.has(s.order.id)) : snappedOrders),
    [snappedOrders, held]
  );
  const orderByKey = useMemo(() => new Map(drawnOrders.map((s) => [s.key, s])), [drawnOrders]);
  const avoidKey = (avoid ?? []).map((r) => `${r.x},${r.y},${r.w},${r.h}`).join(";");
  const rightW = avoidRight?.w ?? 0;
  const rightH = avoidRight?.h ?? 0;

  const measure = useCallback(() => {
    const layer = layerRef.current;
    if (!layer || !adapter || (snapped.length === 0 && drawnOrders.length === 0)) {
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
    // After the fills, so adding orders never moves a fill's dot: an order
    // that lands on a fill is the one moved aside.
    const logo = logoRect(layer);
    const obstacles = avoidKey
      ? avoidKey.split(";").map((t) => {
          const [x, y, w, h] = t.split(",").map(Number);
          return { x, y, w, h };
        })
      : [];
    if (logo) obstacles.push(logo);
    if (rightW > 0 && rightH > 0) obstacles.push({ x: width - rightW, y: 0, w: rightW, h: rightH });
    const linePrice = new Map<string, number>();
    for (const s of drawnOrders) {
      const y = adapter.priceToY(s.order.price);
      // No price mapping, or a price outside what the chart shows (spreadDots
      // leaves those out): not drawn, and never pinned to the top or bottom.
      if (y == null) continue;
      const barX = s.barTime == null ? null : adapter.timeToX(s.barTime);
      const py = Math.round(y * 2) / 2;
      points.push({ key: s.key, x: Math.round(orderSpotX(barX, py, width, obstacles) * 2) / 2, y: py });
      linePrice.set(s.key, py);
    }
    const next: PlacedDot[] = spreadDots(points, width, height, obstacles).map((d) => {
      const lineY = linePrice.get(d.key);
      return lineY == null ? d : { ...d, lineY, lineX: orderLineStart(d.x, lineY, obstacles) };
    });
    // The chart reports every crosshair move; state changes only when a dot
    // actually moved.
    setDots((prev) => (prev.length === next.length && prev.every((p, i) => sameDot(p, next[i])) ? prev : next));
    setBox((prev) =>
      prev.w === layer.clientWidth && prev.h === height && prev.layerH === layer.clientHeight && prev.plotW === width
        ? prev
        : { w: layer.clientWidth, h: height, layerH: layer.clientHeight, plotW: width }
    );
  }, [adapter, snapped, drawnOrders, avoidKey, rightW, rightH]);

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
  const shownOrder = shown ? orderByKey.get(shown.key)?.order : undefined;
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
      {/* The waiting lines first, so every dot is drawn over them. */}
      {dots.map((d) => {
        if (d.lineX == null || d.lineY == null || !orderByKey.has(d.key)) return null;
        const w = box.plotW - d.lineX;
        if (!(w > 2)) return null;
        return (
          <span
            key={`${d.key}:line`}
            aria-hidden
            data-order-line=""
            className="absolute border-t border-dashed"
            style={{ left: d.lineX, top: d.lineY, width: w, borderColor: OPEN_LINE }}
          />
        );
      })}
      {dots.map((d) => {
        const order = orderByKey.get(d.key)?.order;
        if (order)
          return (
            <button
              key={d.key}
              type="button"
              tabIndex={0}
              data-fill-dot=""
              data-order-dot=""
              aria-label={orderLabel(order, unit)}
              aria-describedby={open === d.key ? tipId : undefined}
              className={`pointer-events-auto absolute flex h-[14px] w-[14px] -translate-x-1/2 -translate-y-1/2 cursor-default items-center justify-center rounded-full ${FOCUS}`}
              style={{ left: d.x, top: d.y }}
              onPointerEnter={() => setOpen(d.key)}
              onPointerLeave={(e) => {
                if (document.activeElement !== e.currentTarget) setOpen((cur) => (cur === d.key ? null : cur));
              }}
              onFocus={() => setOpen(d.key)}
              onBlur={() => setOpen((cur) => (cur === d.key ? null : cur))}
              onClick={() => setOpen(d.key)}
            >
              {/* A ring: the fills' size and dark outline, but hollow — 2px of
                  blue round a dark centre wider than the band itself, where
                  a fill is a solid disc with an arrow. The shape, not the
                  blue, says "not filled". */}
              <span
                aria-hidden
                className="flex h-[14px] w-[14px] items-center justify-center rounded-full border-2 border-[#0e100e]"
                style={{ backgroundColor: OPEN }}
              >
                <span className="h-[6px] w-[6px] rounded-full bg-[#0e100e]" />
              </span>
            </button>
          );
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
      {shown && shownOrder && (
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
          <p className="flex items-center gap-1 font-bold" style={{ color: OPEN }}>
            <Clock size={11} aria-hidden />
            Open order · {orderSideWord(shownOrder.side)}
          </p>
          <dl className="mt-0.5 grid grid-cols-[auto_auto] gap-x-3 tabular-nums">
            <dt className="text-[#8b938b]">Limit price</dt>
            <dd className="break-all text-right font-bold text-white">{exactPrice(shownOrder.price)}</dd>
            <dt className="text-[#8b938b]">Size</dt>
            <dd className="break-all text-right text-white">{sizeText(shownOrder, unit)}</dd>
            <dt className="text-[#8b938b]">Placed</dt>
            <dd className="text-right text-white">{fillTimeLabel(shownOrder.time)}</dd>
          </dl>
        </div>
      )}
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
