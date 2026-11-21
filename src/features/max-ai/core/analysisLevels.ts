// Analysis levels — an entry, a stop and a target worked out by fixed rules
// for the side the USER has already selected on their ticket. Pure function
// over closed candles: no chart, no React, no data source, no clock.
//
// It must NEVER choose a direction (the side is an input, never an output),
// never size anything, never send anything and never invent a second entry
// rule: a pullback or breakout entry would be a trade idea, and this module
// only describes the ticket the user is already writing. Every level carries
// the sentence that says how it was worked out. When the rules do not give a
// sane answer the result is null — no levels are better than silly ones.
import type { Bar } from "../types";
import type { AnalysisLevels } from "./analysisTypes";
import { atr, barsAreUsable, zigzagPivots, type Pivot } from "./patterns";

/** Closed candles needed before anything is worked out. */
export const LEVELS_MIN_BARS = 60;
/** ATR length. The same 14 the pattern detector's zigzag runs on. */
export const LEVELS_ATR_LEN = 14;
/** How far back, in candles, a swing may sit and still be used for the stop. */
export const LEVELS_SWING_LOOKBACK_BARS = 120;
/** The stop sits this many ATRs beyond the swing, so a wick that merely tags
 *  the swing does not reach it. */
export const LEVELS_STOP_BUFFER_ATR = 0.25;
/** With no usable swing the stop is this many ATRs from the entry. */
export const LEVELS_FALLBACK_STOP_ATR = 1.5;
/** A stop closer than this many ATRs is inside ordinary candle noise. */
export const LEVELS_MIN_STOP_ATR = 0.5;
/** A stop further than this share of the entry is too wide to be useful. */
export const LEVELS_MAX_STOP_PCT = 8;
/** Target distance as a multiple of the stop distance: exactly the 2:1 the
 *  pre-trade check asks for, and no more. */
export const LEVELS_TARGET_MULTIPLE = 2;
/** The last price may sit at most this many ATRs outside the last closed
 *  candle's range. Further than that, the price and the candles do not belong
 *  together (a market switch where the price arrived before the candles, or
 *  stale candles), and an ATR or swing from one says nothing about the other. */
export const LEVELS_MAX_PRICE_GAP_ATR = 3;
/** Venue rounding may move the stop distance by at most this share, and the
 *  reward-to-risk by at most this share above the multiple. Past that the tick
 *  is too coarse for the rounded numbers to still be the levels the rules gave. */
export const LEVELS_SNAP_TOLERANCE = 0.05;

export const ANALYSIS_LEVELS_DEFINITION =
  "This box works out an entry, a stop and a target by fixed rules from this market's own candles, for the side already selected on the ticket. It is analysis, not advice: it never picks a direction, and it sends nothing.";

/** What "still standing" in the stop's rule means. Shown in the box beside
 *  the definition, because both filters decide which swing is used (or that
 *  none is) and a rule that is applied but not stated is not a stated rule. */
export const ANALYSIS_LEVELS_SWING_RULE =
  "A swing is still standing when price has not traded through it since it formed. The first swing in the candle window is never used, because it has no earlier confirmed swing to be measured from.";

export const ENTRY_BASIS = "The last traded price.";
export const TARGET_BASIS =
  "Twice the distance to the stop, the minimum the 2:1 check asks for.";
/** The target's rule once venue rounding has moved it off the exact multiple. */
export const TARGET_BASIS_SNAPPED =
  "The first price the venue accepts at or beyond twice the distance to the stop, the minimum the 2:1 check asks for.";
/** Added to the stop's rule when venue rounding moved the stop. */
export const STOP_BASIS_SNAPPED_SUFFIX = " Rounded away from the entry to a price the venue accepts.";

/** A price for a basis sentence: five significant figures, the precision the
 *  venue itself quotes in. Fixed locale so the sentence is the same on every
 *  machine (server and browser must render identical text). */
function priceText(p: number): string {
  return p >= 10_000
    ? p.toLocaleString("en-US", { maximumFractionDigits: 0 })
    : p.toLocaleString("en-US", { maximumSignificantDigits: 5 });
}

const candlesAgo = (n: number) => (n === 1 ? "1 candle ago" : `${n} candles ago`);

/** The most recent swing on the losing side that is still standing.
 *
 *  WHY each filter:
 *  - `zigzagPivots` returns CONFIRMED pivots only (each is pushed at the bar
 *    `ci` where price had already reversed from it), so none of them can move
 *    as new candles arrive. The extreme it is still tracking after the last
 *    pivot is never returned, so it is never used here.
 *  - The FIRST pivot is skipped: it is only an extreme relative to wherever
 *    the candle window happens to begin, so it would shift as the window
 *    slides. Every later pivot is measured from a confirmed one.
 *  - A swing price has since traded through is skipped: it is no longer a
 *    level the market is holding, and a stop "beyond" it would sit inside
 *    newer price action. */
function standingSwing(bars: Bar[], pivots: Pivot[], side: "buy" | "sell", entry: number): Pivot | null {
  const n = bars.length;
  const want = side === "buy" ? "L" : "H";
  // Running extreme of everything AFTER the pivot under test, built as the
  // loop walks backwards, so the whole search is one pass.
  let lowAfter = Infinity;
  let highAfter = -Infinity;
  let from = n; // bars[from..n-1] are already folded into the running extreme
  for (let k = pivots.length - 1; k >= 1; k--) {
    const p = pivots[k];
    if (n - 1 - p.i > LEVELS_SWING_LOOKBACK_BARS) break;
    for (let i = from - 1; i > p.i; i--) {
      if (bars[i].low < lowAfter) lowAfter = bars[i].low;
      if (bars[i].high > highAfter) highAfter = bars[i].high;
    }
    from = p.i + 1;
    if (p.type === want) {
      const losingSide = side === "buy" ? p.price < entry : p.price > entry;
      const standing = side === "buy" ? lowAfter >= p.price : highAfter <= p.price;
      if (losingSide && standing) return p;
    }
    // The pivot's own candle counts as "after" for every older pivot.
    if (bars[p.i].low < lowAfter) lowAfter = bars[p.i].low;
    if (bars[p.i].high > highAfter) highAfter = bars[p.i].high;
    from = p.i;
  }
  return null;
}

export function computeAnalysisLevels(input: {
  side: "buy" | "sell";
  /** CLOSED candles, time in seconds, ascending. */
  bars: Bar[];
  lastPrice: number | null;
}): AnalysisLevels | null {
  const { side, bars, lastPrice } = input;
  if (side !== "buy" && side !== "sell") return null;
  if (!Array.isArray(bars) || bars.length < LEVELS_MIN_BARS || !barsAreUsable(bars)) return null;
  if (lastPrice == null || !Number.isFinite(lastPrice) || lastPrice <= 0) return null;

  const a = atr(bars, LEVELS_ATR_LEN);
  const atrNow = a[a.length - 1];
  // A flat series has no range to measure a stop against.
  if (!Number.isFinite(atrNow) || atrNow <= 0) return null;
  // The price must belong to these candles. Any finite price used to be
  // accepted, so a price from one market over another market's candles gave
  // confident levels sized by the wrong ATR.
  const lastBar = bars[bars.length - 1];
  const gap = LEVELS_MAX_PRICE_GAP_ATR * atrNow;
  if (lastPrice < lastBar.low - gap || lastPrice > lastBar.high + gap) return null;

  const long = side === "buy";
  const sign = long ? 1 : -1;
  const entry = lastPrice;
  const buffer = LEVELS_STOP_BUFFER_ATR * atrNow;
  const swing = standingSwing(bars, zigzagPivots(bars, a), side, entry);

  let stop: number;
  let stopBasis: string;
  if (swing) {
    stop = swing.price - sign * buffer;
    stopBasis =
      `${LEVELS_STOP_BUFFER_ATR} × ATR(${LEVELS_ATR_LEN}) ${long ? "below" : "above"} the most recent confirmed swing ` +
      `${long ? "low" : "high"} still standing at ${priceText(swing.price)}, ${candlesAgo(bars.length - 1 - swing.i)}.`;
  } else {
    stop = entry - sign * LEVELS_FALLBACK_STOP_ATR * atrNow;
    stopBasis =
      `No confirmed swing ${long ? "low still standing below" : "high still standing above"} the entry in the last ${LEVELS_SWING_LOOKBACK_BARS} candles, ` +
      `so ${LEVELS_FALLBACK_STOP_ATR} × ATR(${LEVELS_ATR_LEN}) ${long ? "below" : "above"} the entry instead.`;
  }

  const risk = (entry - stop) * sign;
  if (!Number.isFinite(risk) || stop <= 0) return null;
  if (risk < LEVELS_MIN_STOP_ATR * atrNow) return null;
  if (risk > (LEVELS_MAX_STOP_PCT / 100) * entry) return null;

  let target = entry + sign * LEVELS_TARGET_MULTIPLE * risk;
  // Floating point can land a hair under the multiple (1.9999999999999998),
  // which the 2:1 check would fail. Step the target outward by the smallest
  // representable amounts until the computed ratio holds.
  for (let k = 0; k < 16 && ((target - entry) * sign) / risk < LEVELS_TARGET_MULTIPLE; k++) {
    target += sign * Math.abs(target) * Number.EPSILON * 2 ** k;
  }
  const ratio = ((target - entry) * sign) / risk;
  if (!Number.isFinite(target) || target <= 0 || !(ratio >= LEVELS_TARGET_MULTIPLE)) return null;

  return {
    side,
    entry,
    stop,
    target,
    ratio,
    basis: { entry: ENTRY_BASIS, stop: stopBasis, target: TARGET_BASIS },
  };
}

/** The first price `round` gives, walking from `start` in direction `dir`,
 *  that satisfies `ok`. `round` is monotone, so a doubling search for any
 *  accepted offset followed by a bisection finds the nearest one without
 *  knowing the tick — a fixed step either skips ticks or never arrives on
 *  markets whose tick is a large share of the price. */
function firstAccepted(
  round: (price: number) => number,
  start: number,
  dir: 1 | -1,
  ok: (price: number) => boolean
): number | null {
  const at = (offset: number) => {
    const p = round(start + dir * offset);
    return Number.isFinite(p) && p > 0 && ok(p) ? p : null;
  };
  const first = at(0);
  if (first != null) return first;
  let lo = 0;
  let hi = Math.abs(start) * 1e-9;
  while (at(hi) == null) {
    lo = hi;
    hi *= 2;
    if (hi > Math.abs(start)) return null;
  }
  for (let k = 0; k < 60; k++) {
    const mid = (lo + hi) / 2;
    if (at(mid) != null) hi = mid;
    else lo = mid;
  }
  return at(hi);
}

/** The same levels at prices the venue accepts. `round` is the ticket's own
 *  price rounding (e.g. `(p) => roundPrice(p, szDecimals)`).
 *
 *  WHY this exists: rounding the three numbers independently can pull the
 *  target a tick toward the entry and leave the ticket at 1.99:1, which the
 *  2:1 check fails, or pull the stop back inside the swing it is meant to sit
 *  beyond. So the stop only ever rounds AWAY from the entry, and the target
 *  is the first accepted price at or beyond twice the ROUNDED stop distance.
 *
 *  A basis sentence is rewritten whenever its number moved, so the rule shown
 *  is still the rule applied. Returns null when rounding collapses the levels
 *  or moves them further than LEVELS_SNAP_TOLERANCE: on a coarse-tick market
 *  the rounded numbers would be a different stop and a richer target under
 *  sentences that no longer describe them. */
export function snapAnalysisLevels(
  levels: AnalysisLevels,
  round: (price: number) => number
): AnalysisLevels | null {
  const sign = levels.side === "buy" ? 1 : -1;
  const rawRisk = (levels.entry - levels.stop) * sign;
  if (!(rawRisk > 0)) return null;
  const entry = round(levels.entry);
  if (!Number.isFinite(entry) || entry <= 0) return null;
  const stop = firstAccepted(round, levels.stop, -sign as 1 | -1, (p) => (levels.stop - p) * sign >= 0);
  if (stop == null) return null;
  const risk = (entry - stop) * sign;
  if (!(risk > 0)) return null;
  if (Math.abs(risk - rawRisk) > LEVELS_SNAP_TOLERANCE * rawRisk) return null;
  const target = firstAccepted(
    round,
    entry + sign * LEVELS_TARGET_MULTIPLE * risk,
    sign,
    (p) => ((p - entry) * sign) / risk >= LEVELS_TARGET_MULTIPLE
  );
  if (target == null) return null;
  const ratio = ((target - entry) * sign) / risk;
  if (ratio > LEVELS_TARGET_MULTIPLE * (1 + LEVELS_SNAP_TOLERANCE)) return null;
  return {
    ...levels,
    entry,
    stop,
    target,
    ratio,
    basis: {
      entry: levels.basis.entry,
      stop: stop === levels.stop ? levels.basis.stop : levels.basis.stop + STOP_BASIS_SNAPPED_SUFFIX,
      target: target === levels.target ? levels.basis.target : TARGET_BASIS_SNAPPED,
    },
  };
}
