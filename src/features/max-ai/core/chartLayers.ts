// Pure geometry and bookkeeping for the analysis chart: cleaning candles,
// the easing step of the live head, where liquidation bars and pattern labels
// sit, and the layer switches. No React, no chart library, no network — every
// function takes plain numbers and returns plain numbers, so it can be checked
// without a browser. It must never produce a price: it only places what the
// caller already holds.
import type { Bar } from "../types";
import type { LiquidationCluster } from "./analysisTypes";

// ── Layers ─────────────────────────────────────────────────────────────────

// The three ticket levels are layers like the rest, so the reader can clear
// the chart down to the candles. New keys are only ever APPENDED: the stored
// object is a partial keyed by name, so an entry written before a key existed
// simply lacks it and the default applies.
export const LAYER_KEYS = [
  "ema9",
  "ema21",
  "ema50",
  "rsi",
  "macd",
  "patterns",
  "liquidations",
  "entry",
  "stop",
  "target",
] as const;
export type LayerKey = (typeof LAYER_KEYS)[number];
export type LayerState = Record<LayerKey, boolean>;

export const LAYERS_STORAGE_KEY = "maxai:chart-layers";

/** Everything on, except the two panels at the compact size (no room). */
export function defaultLayers(compact: boolean): LayerState {
  return {
    ema9: true,
    ema21: true,
    ema50: true,
    rsi: !compact,
    macd: !compact,
    patterns: true,
    liquidations: true,
    entry: true,
    stop: true,
    target: true,
  };
}

/** Which of the ticket's drawings a set of switches leaves on the chart. The
 *  bands hang off the entry: a risk band needs the entry AND the stop, a
 *  reward band the entry AND the target — a band measured from a line that is
 *  not drawn would be a shape with no stated edge. */
export function levelVisibility(layers: Pick<LayerState, "entry" | "stop" | "target">): {
  entry: boolean;
  stop: boolean;
  target: boolean;
  riskBand: boolean;
  rewardBand: boolean;
} {
  return {
    entry: layers.entry,
    stop: layers.stop,
    target: layers.target,
    riskBand: layers.entry && layers.stop,
    rewardBand: layers.entry && layers.target,
  };
}

/** Stored switches, as the subset the reader actually flipped. Anything that
 *  is not a known key with a boolean is dropped, so a stale or hand-edited
 *  entry can never break the chart. */
export function parseStoredLayers(raw: string | null): Partial<LayerState> {
  if (!raw) return {};
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object") return {};
    const out: Partial<LayerState> = {};
    for (const k of LAYER_KEYS) {
      const v = (parsed as Record<string, unknown>)[k];
      if (typeof v === "boolean") out[k] = v;
    }
    return out;
  } catch {
    return {};
  }
}

// ── Candles ────────────────────────────────────────────────────────────────

/** Candles the chart library will accept: finite numbers, strictly increasing
 *  times. A repeated time keeps the LATER entry (a feed re-sends the forming
 *  candle); an out-of-order entry is dropped rather than re-sorted, because a
 *  candle that arrives behind its neighbours is not one to trust. */
export function cleanBars(bars: Bar[]): Bar[] {
  const out: Bar[] = [];
  for (const b of bars) {
    if (
      !Number.isFinite(b.time) ||
      !Number.isFinite(b.open) ||
      !Number.isFinite(b.high) ||
      !Number.isFinite(b.low) ||
      !Number.isFinite(b.close)
    )
      continue;
    const prev = out[out.length - 1];
    if (prev && b.time === prev.time) out[out.length - 1] = b;
    else if (!prev || b.time > prev.time) out.push(b);
  }
  return out;
}

/** Seconds between candles, read off the last few gaps (the smallest one, so
 *  a hole in the feed does not stretch it). null with fewer than two candles. */
export function barInterval(bars: { time: number }[]): number | null {
  let best: number | null = null;
  for (let i = Math.max(1, bars.length - 5); i < bars.length; i++) {
    const d = bars[i].time - bars[i - 1].time;
    if (d > 0 && (best == null || d < best)) best = d;
  }
  return best;
}

/** One {time, value} per defined entry. The chart library throws on a null
 *  value, and the indicators are null until they have enough history. Only
 *  for series that share the candles' chart (the EMAs) — see alignedPoints. */
export function definedPoints<T extends number>(
  times: T[],
  values: (number | null)[]
): { time: T; value: number }[] {
  const out: { time: T; value: number }[] = [];
  for (let i = 0; i < times.length; i++) {
    const v = values[i];
    if (v != null && Number.isFinite(v)) out.push({ time: times[i], value: v });
  }
  return out;
}

/** One entry per candle, whatever the indicator knows there: {time, value}
 *  where it is defined and a bare {time} — the chart library's "whitespace" —
 *  where it is not. For a series on its OWN chart (the RSI and MACD panels):
 *  each chart numbers its points from zero, and the panels follow the price
 *  pane by that number, so a panel that dropped its leading nulls would draw
 *  every value that many candles to the left of the candle it belongs to. */
export function alignedPoints<T extends number>(
  times: T[],
  values: (number | null)[]
): ({ time: T; value: number } | { time: T })[] {
  return times.map((time, i) => {
    const v = values[i];
    return v != null && Number.isFinite(v) ? { time, value: v } : { time };
  });
}

/** True while the last candle is still the one being formed: the clock has
 *  not passed its end. Without an interval (a single candle) there is nothing
 *  to measure against and the candle is taken as forming. A closed candle is
 *  never repainted with a later price — it did not trade there. */
export function isForming(lastTime: number, interval: number | null, nowSec: number): boolean {
  return interval == null || interval <= 0 || nowSec < lastTime + interval;
}

/** How long to hold a new header price so the text changes at most once per
 *  `everyMs`. 0 means show it now. */
export function throttleWait(lastShownMs: number, nowMs: number, everyMs = 100): number {
  return Math.max(0, Math.min(everyMs, everyMs - (nowMs - lastShownMs)));
}

/** Fractional candle index of a time: exact on a candle, interpolated between
 *  two, extended past either end at the candle interval (zones project beyond
 *  the last candle). null when there are no candles to measure against. */
export function timeToLogical(times: number[], time: number, interval: number | null): number | null {
  const n = times.length;
  if (n === 0) return null;
  if (time <= times[0]) return interval ? (time - times[0]) / interval : time === times[0] ? 0 : null;
  if (time >= times[n - 1])
    return interval ? n - 1 + (time - times[n - 1]) / interval : time === times[n - 1] ? n - 1 : null;
  let lo = 0;
  let hi = n - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (times[mid] <= time) lo = mid;
    else hi = mid;
  }
  return lo + (time - times[lo]) / (times[hi] - times[lo]);
}

// ── The live head ──────────────────────────────────────────────────────────

/** Time constant of the ease. 1 − e^(−t/110) passes 95% at ~330 ms, so the
 *  head settles on a new tick in roughly a third of a second. */
export const EASE_TAU_MS = 110;

/** One frame of an exponential ease toward `target`. Frame-rate independent:
 *  two 8 ms steps land where one 16 ms step does. Snaps when the gap is too
 *  small to see, so a settled head stops asking for redraws. */
export function easeStep(current: number, target: number, dtMs: number, tauMs = EASE_TAU_MS): number {
  if (!Number.isFinite(current)) return target;
  const gap = target - current;
  if (Math.abs(gap) <= Math.abs(target) * 1e-7) return target;
  if (dtMs <= 0) return current;
  return current + gap * (1 - Math.exp(-dtMs / tauMs));
}

/** The time slot the head of the line sits in. Normally the forming candle's
 *  own slot. When the clock has passed that candle's end and the host has not
 *  delivered the next one yet, the head moves ONE slot on so the line keeps
 *  extending — never further: more than one interval late means the feed is
 *  not current, and the chart does not draw time it has no candles for. */
export function headSlot(lastTime: number, interval: number | null, nowSec: number): number {
  if (interval == null || interval <= 0) return lastTime;
  const late = nowSec - (lastTime + interval);
  return late >= 0 && late < interval ? lastTime + interval : lastTime;
}

// ── Liquidation bars ───────────────────────────────────────────────────────

export interface LiqBar {
  key: string;
  side: "long" | "short";
  /** Top edge in px. */
  top: number;
  height: number;
  /** Length in px, measured from the right edge of the plot. */
  width: number;
  usd: number;
  /** True for the single largest drawn cluster on its side. */
  labelled: boolean;
}

export const LIQ_MAX_BARS = 24;
/** The largest drawn cluster spans this share of the plot width. */
export const LIQ_MAX_SHARE = 0.35;

/** Bars for the clusters inside the visible price range: the 24 largest, the
 *  largest spanning ~35% of the plot, the rest in proportion. Clusters the
 *  view does not reach are left out — the price axis is never stretched to
 *  show them. */
export function layoutLiquidation(
  clusters: LiquidationCluster[],
  yOf: (price: number) => number | null,
  plotWidth: number,
  plotHeight: number
): LiqBar[] {
  if (plotWidth <= 0 || plotHeight <= 0) return [];
  const all: { c: LiquidationCluster; y: number }[] = [];
  for (const c of clusters) {
    // A non-finite size would turn every bar length into NaN or a sliver.
    if (!Number.isFinite(c.usd) || !(c.usd > 0) || !Number.isFinite(c.price)) continue;
    const y = yOf(c.price);
    if (y == null || !Number.isFinite(y)) continue;
    all.push({ c, y });
  }
  // Bar thickness from the bin spacing on screen, so neighbours never merge.
  let gap = Infinity;
  const ys = all.map((v) => v.y).sort((a, b) => a - b);
  for (let i = 1; i < ys.length; i++) {
    const d = ys[i] - ys[i - 1];
    if (d > 0.01 && d < gap) gap = d;
  }
  const height = Math.max(2, Math.min(7, Number.isFinite(gap) ? Math.floor(gap) - 1 : 4));
  const visible = all
    .filter((v) => v.y >= 0 && v.y <= plotHeight)
    .sort((a, b) => b.c.usd - a.c.usd)
    .slice(0, LIQ_MAX_BARS);
  if (visible.length === 0) return [];
  const max = visible[0].c.usd;
  const top = { long: -1, short: -1 };
  visible.forEach((v, i) => {
    if (top[v.c.side] < 0) top[v.c.side] = i; // already sorted, first is largest
  });
  return visible.map((v, i) => ({
    key: `${v.c.side}:${v.c.price}`,
    side: v.c.side,
    top: Math.max(0, Math.min(plotHeight - height, v.y - height / 2)),
    height,
    width: Math.max(2, (v.c.usd / max) * plotWidth * LIQ_MAX_SHARE),
    usd: v.c.usd,
    labelled: top[v.c.side] === i,
  }));
}

// ── Labels ─────────────────────────────────────────────────────────────────

export interface LabelBox {
  id: string;
  x: number;
  y: number;
  w: number;
  h: number;
}

const overlaps = (a: LabelBox, b: LabelBox, pad: number) =>
  a.x < b.x + b.w + pad && b.x < a.x + a.w + pad && a.y < b.y + b.h + pad && b.y < a.y + a.h + pad;

/** Keeps each label inside the plot and clear of the ones placed before it:
 *  nudged down past whatever it hits, or up when there is no room below. A
 *  label that still cannot be placed is dropped rather than drawn on top of
 *  another.
 *
 *  `obstacles` are rectangles no label may touch at all — things on the plot
 *  that are not ours to move, such as the chart library's attribution logo
 *  (already padded by the caller). A label that lands on one is tried just
 *  above it, then just to its right, and is dropped when neither is free: a
 *  missing name is better than an unreadable one. With no obstacles the
 *  result is exactly what it was before they existed. */
export function placeLabels(
  wanted: LabelBox[],
  width: number,
  height: number,
  pad = 2,
  obstacles: readonly LabelBox[] = []
): LabelBox[] {
  const placed: LabelBox[] = [];
  /** The first free spot at or vertically past `from`, or null. */
  const settle = (from: LabelBox): LabelBox | null => {
    for (const dir of [1, -1]) {
      let y = from.y;
      for (let guard = 0; guard < 12; guard++) {
        const probe = { ...from, y };
        const hit = placed.find((p) => overlaps(probe, p, pad));
        if (!hit) return probe;
        y = dir > 0 ? hit.y + hit.h + pad : hit.y - from.h - pad;
        if (y < 0 || y + from.h > height) break;
      }
    }
    return null;
  };
  const blocker = (box: LabelBox) => obstacles.find((o) => overlaps(box, o, 0));
  const inside = (box: LabelBox) => box.x >= 0 && box.y >= 0 && box.x + box.w <= width && box.y + box.h <= height;
  for (const want of wanted) {
    if (want.w > width || want.h > height) continue;
    const box = {
      ...want,
      x: Math.max(0, Math.min(want.x, width - want.w)),
      y: Math.max(0, Math.min(want.y, height - want.h)),
    };
    let spot = settle(box);
    const hit = spot && blocker(spot);
    if (spot && hit) {
      // Above first: a name reads best over its pattern. The nudge past
      // other labels can walk a candidate back onto an obstacle, so each
      // one is re-checked after it settles.
      const tries = [
        { ...spot, y: hit.y - spot.h },
        { ...spot, x: hit.x + hit.w },
      ];
      spot = null;
      for (const t of tries) {
        if (!inside(t)) continue;
        const s = settle(t);
        if (s && !blocker(s)) {
          spot = s;
          break;
        }
      }
    }
    if (spot) placed.push(spot);
  }
  return placed;
}

/** For a label tied to a price level, which may therefore not move up or
 *  down: left where it is when clear of every obstacle, else slid just right
 *  of the one it hits, else null (dropped) when that leaves the plot or lands
 *  on another obstacle. */
export function slideClear(box: LabelBox, width: number, obstacles: readonly LabelBox[]): LabelBox | null {
  const hit = obstacles.find((o) => overlaps(box, o, 0));
  if (!hit) return box;
  const moved = { ...box, x: hit.x + hit.w };
  if (moved.x + moved.w > width || obstacles.some((o) => overlaps(moved, o, 0))) return null;
  return moved;
}

/** Approximate width of a short uppercase label, for placement only. */
export const labelWidth = (text: string, fontSize: number) => Math.ceil(text.length * fontSize * 0.66) + 6;
