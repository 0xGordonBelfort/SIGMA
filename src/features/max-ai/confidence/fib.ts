// FIBONACCI RETRACEMENTS from the active trend's swing points (founder,
// 2026-11-28), used as entry zones INTO the trend. Which retracement is the
// zone depends on how the market is moving:
//   • a strong trend moving fast on high volume pulls back to 0.382;
//   • a strong trend on a lot of volume, to 0.5;
//   • a medium-volume market, to 0.5 – 0.618 – 0.786;
//   • a low-volume market's pullbacks and relief rallies run deep, to 0.882
//     or 0.941.
// The impulse is the trend's last leg: in an uptrend, from the last confirmed
// swing low to the highest high since; in a downtrend, from the last
// confirmed swing high to the lowest low since. Pure, on closed candles.
//
// The zone's qualifiers — how strong and fast the trend was and how much
// volume it moved on — are measured ON THE IMPULSE, not on the pullback:
// healthy pullbacks trade light, so judging the zone by the last few candles
// would push a strong trend's 0.382 entry deeper exactly when price reaches
// it. The volume regime is the leg's own volume against the candles before
// it; "fast", the minimum height and the zone's padding use the ATR as the
// leg ended (a wide-ranging pullback lifts the current ATR); and "strong" is
// the strongest the trend has read, in the leg's direction, at any close
// from the leg's end to now (the leg's top is confirmed as a swing only once
// the pullback has run, and a deepening pullback must not weaken the reading
// of the trend it is a pullback in). So a pullback can never move the zone
// deeper while price retraces into it. The one change it can make is
// shallower, once: a high-volume 0.5 – 0.786 zone (no strong trend yet)
// lifts to 0.5, or to 0.382 when the leg was fast, at the first close where
// the trend reads strong (usually when the top is confirmed).
import type { Bar } from "../types";
import { atr } from "../core/patterns";
import { swingPivots } from "./swings";
import { STRUCTURE_SWING_ATR, readTrend } from "./trend";
import type { ConfidenceTf } from "./timeframes";
import { FIB_RATIOS, type FibRead } from "./types";

export const FIB_RULES = {
  /** An impulse shorter than this many ATRs is not a leg worth measuring. */
  minHeightAtr: 3,
  /** "Fast": the leg covered at least this many ATRs per candle. */
  fastAtrPerBar: 0.7,
  /** "Strong": the trend's combined strength is at least this. */
  strong: 0.75,
  /** The zone is padded by this many ATRs each side, so a one-ratio zone has
   *  a width an order can sit in. */
  padAtr: 0.15,
  /** The impulse's volume is compared with up to this many candles before it… */
  volumeBaseline: 50,
  /** …and needs at least this many of them to be compared at all. */
  volumeBaselineMin: 10,
  /** Impulse volume at this multiple of the baseline or more is high… */
  regimeHigh: 1.3,
  /** …under this one, low; between them, medium. */
  regimeLow: 0.8,
} as const;

const F = FIB_RULES;

const mean = (xs: number[]) => (xs.length ? xs.reduce((s, x) => s + x, 0) / xs.length : 0);

/** The impulse's volume against the candles before it: high, medium or low.
 *  Without enough candles before it, medium. */
export function impulseRegime(bars: Bar[], startIdx: number, endIdx: number): "high" | "medium" | "low" {
  const leg = bars.slice(startIdx, endIdx + 1).map((b) => b.volume);
  const before = bars.slice(Math.max(0, startIdx - F.volumeBaseline), startIdx).map((b) => b.volume);
  if (before.length < F.volumeBaselineMin || !leg.every(Number.isFinite) || !before.every(Number.isFinite)) return "medium";
  const base = mean(before);
  if (!(base > 0)) return "medium";
  const r = mean(leg) / base;
  return r >= F.regimeHigh ? "high" : r < F.regimeLow ? "low" : "medium";
}

export function readFib(
  bars: Bar[],
  trend: { direction: "up" | "down" | "flat" | null; strength: number | null },
  tf: ConfidenceTf
): FibRead | null {
  if (trend.direction !== "up" && trend.direction !== "down") return null;
  if (bars.length < 30) return null;
  const a = atr(bars);
  const pivots = swingPivots(bars, STRUCTURE_SWING_ATR, 0.002, a);
  const up = trend.direction === "up";
  const start = [...pivots].reverse().find((p) => p.type === (up ? "L" : "H"));
  if (!start) return null;
  // The leg's end: the extreme since the start.
  let end = start.i;
  for (let i = start.i + 1; i < bars.length; i++) {
    if (up ? bars[i].high > bars[end].high : bars[i].low < bars[end].low) end = i;
  }
  if (end === start.i) return null;
  // Every size is measured in the ATR as the leg ended, not the current one.
  const legAtr = a[end];
  if (!(legAtr > 0)) return null;
  const from = { time: bars[start.i].time, price: start.price };
  const to = { time: bars[end].time, price: up ? bars[end].high : bars[end].low };
  const height = Math.abs(to.price - from.price);
  if (height < F.minHeightAtr * legAtr) return null;
  const at = (r: number) => (up ? to.price - r * height : to.price + r * height);
  const levels = [0, ...FIB_RATIOS, 1].map((ratio) => ({ ratio, price: at(ratio) }));

  // Strong: the strongest the trend has read in the leg's direction at any
  // close from the leg's end to now (see the header).
  const along = (s: number | null) => (up ? 1 : -1) * (s ?? 0);
  let strength = along(trend.strength);
  for (let k = end; k < bars.length - 1 && strength < F.strong; k++) strength = Math.max(strength, along(readTrend(bars.slice(0, k + 1), tf).strength));
  const strong = strength >= F.strong;
  const fast = height / (Math.max(1, end - start.i) * legAtr) >= F.fastAtrPerBar;
  const regime = impulseRegime(bars, start.i, end);
  let ratios: number[];
  let why: string;
  if (regime === "high" && strong && fast) {
    ratios = [0.382];
    why = "A strong trend moving fast on high volume: the 0.382 retracement.";
  } else if (regime === "high" && strong) {
    ratios = [0.5];
    why = "A strong trend on heavy volume: the 0.5 retracement.";
  } else if (regime === "low") {
    ratios = [0.882, 0.941];
    why = "Low volume: pullbacks run deep, to the 0.882 – 0.941 retracements.";
  } else {
    ratios = [0.5, 0.618, 0.786];
    why = `${regime === "high" ? "High volume without a strong trend" : "Medium volume"}: the 0.5 – 0.618 – 0.786 retracements.`;
  }
  const prices = ratios.map(at);
  const pad = F.padAtr * legAtr;
  return {
    direction: up ? "up" : "down",
    from,
    to,
    levels,
    regime,
    zone: { ratios, low: Math.min(...prices) - pad, high: Math.max(...prices) + pad, why },
  };
}
