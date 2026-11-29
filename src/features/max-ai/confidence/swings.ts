// Swing points for the Confidence score: an ATR-scaled zigzag like the
// pattern detector's (patterns.ts zigzagPivots), with the reversal size as a
// parameter. The pattern detector keeps its own 3 ATR (its rules are
// calibrated on it); trend structure and Fibonacci impulses want the smaller
// swings a trader marks by eye, and support / resistance the larger ones.
//
// Pivots use wicks; a pivot is CONFIRMED (and returned) only once price has
// reversed from it by the threshold, at bar `ci`. Nothing is back-dated, so a
// pivot never moves once returned. Strictly alternating H / L.
import type { Bar } from "../types";
import { atr, type Pivot } from "../core/patterns";

export type { Pivot };

export function swingPivots(bars: Bar[], atrMult: number, minPct = 0.002, a: number[] = atr(bars)): Pivot[] {
  const out: Pivot[] = [];
  if (bars.length < 2) return out;
  let dir = 0; // 1 = tracking a high, −1 = tracking a low, 0 = both
  let hi = 0;
  let lo = 0;
  for (let i = 1; i < bars.length; i++) {
    const thr = Math.max(atrMult * a[i], minPct * bars[i].close);
    if (dir >= 0 && bars[i].high > bars[hi].high) hi = i;
    if (dir <= 0 && bars[i].low < bars[lo].low) lo = i;
    if (dir >= 0 && i > hi && bars[hi].high - bars[i].low >= thr) {
      out.push({ i: hi, price: bars[hi].high, type: "H", ci: i });
      dir = -1;
      lo = i;
      for (let k = hi + 1; k <= i; k++) if (bars[k].low < bars[lo].low) lo = k;
    } else if (dir <= 0 && i > lo && bars[i].high - bars[lo].low >= thr) {
      out.push({ i: lo, price: bars[lo].low, type: "L", ci: i });
      dir = 1;
      hi = i;
      for (let k = lo + 1; k <= i; k++) if (bars[k].high > bars[hi].high) hi = k;
    }
  }
  return out.filter((p, k) => k === 0 || p.type !== out[k - 1].type);
}

/** Fractal pivots: a bar whose high (low) is the extreme of `k` bars on each
 *  side — strictly beyond the bars before it, and at least level with the
 *  bars after it, so of two equal extremes in a row the FIRST is the pivot
 *  (adjacent candles often share a low where one closes and the next opens).
 *  Confirmed `k` bars after the extreme. Used where every local swing counts
 *  (liquidity resting at swing highs and lows, RSI divergence). */
export function fractalPivots(bars: Bar[], k = 3): Pivot[] {
  const out: Pivot[] = [];
  for (let i = k; i < bars.length - k; i++) {
    let isHigh = true;
    let isLow = true;
    for (let j = i - k; j <= i + k; j++) {
      if (j === i) continue;
      const before = j < i;
      if (before ? bars[j].high >= bars[i].high : bars[j].high > bars[i].high) isHigh = false;
      if (before ? bars[j].low <= bars[i].low : bars[j].low < bars[i].low) isLow = false;
      if (!isHigh && !isLow) break;
    }
    if (isHigh) out.push({ i, price: bars[i].high, type: "H", ci: i + k });
    if (isLow) out.push({ i, price: bars[i].low, type: "L", ci: i + k });
  }
  return out;
}
