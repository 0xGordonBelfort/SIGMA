// The target chart's arithmetic: the range the chart is drawn over while a
// thumb sets a target on it, the values the line may rest on, and how the
// range stretches when the thumb is pushed into the top or the foot of the
// plot. Pure: no React, no fetch, no clock. targetPick.check.ts runs every
// rule.
//
// Founder, 2026-12-23: "When you create a thesis and pick your market cap or
// price exit / expectations. We should have it where you click on the target
// bubble and a modal with a chart pops up and you slide your thumb to
// determine where on the chart you want your target exit and it will auto
// populate because if someone misspells the market cap and puts 3$ instead of
// 3 billion that is a problem."
//
// So on the chart a target is a height, and the figure is read off the chart's
// scale. Three rules follow from that. (Since 2026-12-24 it may be typed too, in
// the box the chart opens from: typedTarget, at the foot of this file, has what
// keeps a 3 from standing for three dollars.)
//   1. THE RANGE opens on the candles with room to slide into on the side the
//      thesis points (above them for a bullish one, under them for a bearish
//      one): as much room as the candles are tall. Today's value is always
//      inside it.
//   2. THE LINE RESTS ON ROUND FIGURES: steps of 1, 2, 2.5 or 5 of a power of
//      ten, as fine as the plot's height can tell apart ($3.20B, $3.25B),
//      never the odd figure a finger's exact pixel would give.
//   3. A THUMB HELD AT THE TOP OR THE FOOT stretches the range that way, so a
//      target far outside the candles (a meme's ten times) is still a slide.
//      When the thumb lets go the range is the opening one again, widened
//      only as far as the target needs: a stretch is never a trap, and a
//      target brought back near the candles is read as finely as before.

import { MAX_TARGET_USD, fmtUsd } from "@/lib/thesis/math";
import { usdCompact } from "./phoneTokenMath";
import { priceTargetToCap } from "./phoneTradeMath";

/** The chart's vertical range, in the unit the chart is drawn in. */
export interface Domain {
  min: number;
  max: number;
}

/** How near the plot's top or its foot the thumb starts stretching the range. */
export const EDGE_PX = 36;
/** At the very edge the range grows by this share of itself each second (it
 *  doubles in about three quarters of a second). */
export const PUSH_PER_SEC = 0.9;
/** Two values the line can rest on are at least this far apart on the plot. */
export const STEP_PX = 6;
/** The furthest a target may be from today's value: a thousand times it. */
export const MAX_MULTIPLE = 1000;
/** A target stands at least this share of the plot inside its top and its
 *  foot once the thumb has let go, so it can still be nudged either way. */
export const SETTLE = 0.14;
/** How far apart the scale's labels stand, at the least (the token chart's
 *  own gap, phoneTokenMath.SCALE_LABEL_GAP). */
const LABEL_GAP = 50;

/** The smallest round step (1, 2, 2.5 or 5 of a power of ten) that is at
 *  least `need`. */
export function roundStep(need: number): number {
  if (!Number.isFinite(need) || !(need > 0)) return 1;
  const mag = Math.pow(10, Math.floor(Math.log10(need)));
  const norm = need / mag;
  const round = norm <= 1 + 1e-9 ? 1 : norm <= 2 + 1e-9 ? 2 : norm <= 2.5 + 1e-9 ? 2.5 : norm <= 5 + 1e-9 ? 5 : 10;
  return Number((round * mag).toPrecision(12));
}

/** The range the chart opens on, and comes to rest on each time the thumb
 *  lets go. `low` and `high` are the candles' own (null with no candles: a
 *  stock, a perp, a feed that did not answer); `now` is today's value;
 *  `target` is the one set so far; `up` says the thesis points up. */
export function openDomain(o: { low: number | null; high: number | null; now: number; target: number | null; up: boolean }): Domain {
  const now = o.now;
  let lo: number;
  let hi: number;
  if (o.low != null && o.high != null && o.low > 0 && o.high > 0) {
    lo = Math.min(o.low, now);
    hi = Math.max(o.high, now);
    if (!(hi - lo > now * 0.002)) {
      // A flat line: a band for it to sit in.
      lo = Math.min(lo, now * 0.99);
      hi = Math.max(hi, now * 1.01);
    }
  } else {
    // No candles: a quarter either side of today's value.
    lo = now * 0.75;
    hi = now * 1.25;
  }
  // The candles keep the look they have on the token page (a little air
  // round them), and the side the thesis points gets as much room again as
  // the candles are tall. So whatever window is on screen, the chart still
  // reads as that window's chart, and a target near it is one short slide.
  const span = hi - lo;
  const air = span * 0.1;
  let min = o.up ? Math.max(0, lo - air) : Math.max(0, Math.min(lo - air, now - span));
  let max = o.up ? Math.max(hi + air, now + span) : hi + air;
  const target = o.target;
  if (target != null && target > 0) {
    // A target already set stands inside the range, clear of its edges.
    if (target > max - (max - min) * SETTLE) max = (target - SETTLE * min) / (1 - SETTLE);
    if (target < min + (max - min) * SETTLE) min = Math.max(0, (target - SETTLE * max) / (1 - SETTLE));
  }
  return { min, max };
}

const clamp = (n: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, n));

/** The value at a height of the plot (`top` and `bottom` are the plot's own
 *  edges; a height outside them reads as the edge). */
export function valueAt(y: number, top: number, bottom: number, d: Domain): number {
  if (!(bottom > top)) return d.max;
  return d.max - ((clamp(y, top, bottom) - top) / (bottom - top)) * (d.max - d.min);
}

/** The height a value is drawn at. */
export function yAt(v: number, top: number, bottom: number, d: Domain): number {
  if (!(d.max > d.min)) return bottom;
  return top + ((d.max - v) / (d.max - d.min)) * (bottom - top);
}

/** The step the line snaps to on this range, for a plot `plotPx` tall. */
export function snapStep(d: Domain, plotPx: number): number {
  return roundStep(((d.max - d.min) * STEP_PX) / Math.max(STEP_PX, plotPx));
}

/** The value the line rests on: the nearest whole step, and never under one
 *  step (a target is more than nothing) or over `ceiling`. */
export function snap(v: number, step: number, ceiling = Infinity): number {
  if (!(step > 0) || !Number.isFinite(v)) return step > 0 ? step : 0;
  const top = Number.isFinite(ceiling) ? Math.max(step, Math.floor(ceiling / step + 1e-9) * step) : Infinity;
  const at = clamp(Math.round(v / step) * step, step, top);
  return Number(at.toPrecision(12));
}

/** Whether a height is inside one of the plot's two stretching edges, and how
 *  deep: 0 where the edge begins, 1 at the plot's own edge and beyond it. */
export function edgeOf(y: number, top: number, bottom: number): { edge: "top" | "bottom"; depth: number } | null {
  if (!(bottom - top > EDGE_PX * 2)) return null;
  if (y < top + EDGE_PX) return { edge: "top", depth: clamp((top + EDGE_PX - y) / EDGE_PX, 0, 1) };
  if (y > bottom - EDGE_PX) return { edge: "bottom", depth: clamp((y - (bottom - EDGE_PX)) / EDGE_PX, 0, 1) };
  return null;
}

/** The range after the thumb has pressed `depth` deep into an edge for
 *  `dtSec` seconds: the top rises (never past `ceiling`), or the foot falls
 *  (never under zero). */
export function pushDomain(d: Domain, edge: "top" | "bottom", depth: number, dtSec: number, ceiling: number): Domain {
  const grow = (d.max - d.min) * PUSH_PER_SEC * clamp(depth, 0, 1) * Math.max(0, dtSec);
  if (!(grow > 0)) return d;
  if (edge === "top") {
    const max = Math.min(Math.max(ceiling, d.max), d.max + grow);
    return max === d.max ? d : { min: d.min, max };
  }
  const min = Math.max(0, d.min - grow);
  return min === d.min ? d : { min, max: d.max };
}

/** The scale's labels: every round value inside the range, far enough apart
 *  to read on a plot `plotPx` tall. */
export function domainTicks(d: Domain, plotPx: number): { ticks: number[]; step: number } {
  const span = d.max - d.min;
  if (!(span > 0)) return { ticks: [], step: 1 };
  const step = roundStep((span * LABEL_GAP) / Math.max(LABEL_GAP, plotPx));
  const ticks: number[] = [];
  for (let v = Math.ceil(d.min / step - 1e-9) * step; v <= d.max + step * 1e-9; v += step) {
    ticks.push(Number((Math.round(v / step) * step).toPrecision(12)));
  }
  return { ticks, step };
}

/** The move from today's value to a target, in percent. */
export function moveTo(now: number, v: number): number | null {
  if (!(now > 0) || !Number.isFinite(v)) return null;
  return ((v - now) / now) * 100;
}

/** A dollar figure in full with the decimals its step needs: "$66,500" on a
 *  step of 500, "$272.5" on 2.5, "$0.000415" on 0.000005. */
export function stepText(v: number, step: number): string {
  if (!Number.isFinite(v)) return "—";
  let places = step > 0 && Number.isFinite(step) ? Math.min(12, Math.max(0, Math.ceil(-Math.log10(step) - 1e-9))) : 2;
  const scaled = step * Math.pow(10, places);
  if (places < 12 && Math.abs(scaled - Math.round(scaled)) > 1e-6) places += 1;
  return `$${v.toLocaleString("en-US", { minimumFractionDigits: places, maximumFractionDigits: places })}`;
}

/** A target in dollars, as the chart's headline, the drawer's field and the
 *  market's question all write it: the thesis row's own format, less the
 *  cents of a whole-dollar figure ("$75,000", "$272.50", "$0.00041"). */
export function targetUsdText(priceUsd: number): string {
  return fmtUsd(priceUsd).replace(/\.00$/, "");
}

/** A perps price in small print: whole dollars from $10,000 up, the most its
 *  exchange takes there ("$49,563"), and as every price is under it. */
export function perpUsdText(priceUsd: number): string {
  return targetUsdText(priceUsd >= 10_000 ? Math.round(priceUsd) : Number(priceUsd.toPrecision(5)));
}

/** A target as a market cap, written the same way everywhere: four figures
 *  of its letter at the most, with no trailing zeros ("$3.9B", "$3.275B",
 *  "$791.6M", "$807M"). The line's steps never need more (a step is at least
 *  a hundredth of the range it is slid over). */
export function targetCapText(capUsd: number): string {
  if (!Number.isFinite(capUsd) || capUsd <= 0) return "—";
  const size = capUsd >= 1e12 ? 1e12 : capUsd >= 1e9 ? 1e9 : capUsd >= 1e6 ? 1e6 : capUsd >= 1e3 ? 1e3 : 1;
  const lead = capUsd / size;
  return usdCompact(capUsd, lead >= 100 ? 1 : lead >= 10 ? 2 : 3);
}

/** What a level kept for a token is called on the token's chart. Founder,
 *  2026-12-23, of the "Re-entry" first written there: "Re entry should read
 *  as a target buy and exit should read as target sell." So a level a
 *  position is sold at (a buy's target, a perp's exit) is a "Target sell",
 *  and where a seller would buy back is a "Target buy". (A SHORT's exit is a
 *  buy: it will need its side here when the phone has perps.) */
export function chartLevelName(kind: "target" | "exit" | "re-entry"): string {
  return kind === "re-entry" ? "Target buy" : "Target sell";
}

// ── A target as a drawer holds it (TargetField draws it) ──

export type TargetUnit = "usd" | "mc";

export interface TargetRead {
  /** The target, a price; null while there is none. */
  priceUsd: number | null;
  /** The market cap it stands for, where the asset has one. */
  capUsd: number | null;
  /** It can be read as a market cap, and it is. */
  canCap: boolean;
  inCap: boolean;
  /** As the drawer writes it; "" while there is none. */
  text: string;
}

/** What a target is read against: today's price and market cap. The target and
 *  the market cap it stands for are in those two's ratio. */
export interface TargetNow {
  priceNow: number | null;
  capNow: number | null;
}

export function readTarget(o: TargetNow & { set: number | null; unit: TargetUnit }): TargetRead {
  const canCap = o.priceNow != null && o.priceNow > 0 && o.capNow != null && o.capNow > 0;
  const inCap = canCap && o.unit === "mc";
  const capUsd = o.set != null ? priceTargetToCap(o.set, o.priceNow, o.capNow) : null;
  const text = o.set == null ? "" : inCap && capUsd != null ? targetCapText(capUsd) : targetUsdText(o.set);
  return { priceUsd: o.set, capUsd, canCap, inCap, text };
}

const SIZES: Record<string, number> = { K: 1e3, M: 1e6, B: 1e9, T: 1e12 };

/** What has been typed as a target, as the price it comes to; null while it
 *  comes to none.
 *
 *  A MARKET CAP IS COUNTED IN THE LETTER TODAY'S IS WRITTEN WITH: on a token at
 *  $740M, "850" is $850M and "1200" is $1.2B. `letter` is that letter, for the
 *  box to show beside the digits. A letter typed with them counts in its
 *  place, and so does a figure written out (a million or more is the dollars
 *  themselves). */
export function typedTarget(words: string, o: TargetNow & { inCap: boolean }): { priceUsd: number | null; letter: string } {
  const said = /^(\d*\.?\d*)([kmbt]?)$/i.exec(words.replace(/[$,\s]/g, ""));
  const n = said?.[1] ? Number(said[1]) : NaN;
  if (!said || !Number.isFinite(n)) return { priceUsd: null, letter: "" };
  const own = said[2].toUpperCase();
  const letter = o.inCap && own === "" && n < 1e6 ? (/[KMBT]$/.exec(targetCapText(o.capNow ?? 0))?.[0] ?? "") : "";
  const usd = n * (SIZES[own || letter] ?? 1);
  const price = o.inCap ? usd * ((o.priceNow ?? 0) / (o.capNow ?? 1)) : usd;
  return { priceUsd: price > 0 && price <= MAX_TARGET_USD ? price : null, letter };
}

/** What a drawer that cannot go on without a target still wants; null once
 *  there is one. */
export const targetWanted = (read: Pick<TargetRead, "priceUsd">): string | null => (read.priceUsd === null ? "Set a target" : null);
