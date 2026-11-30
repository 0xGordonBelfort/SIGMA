// RSI DIVERGENCE: an EVENT, not a weighted signal (founder, 2026-11-28).
// Bullish: price makes a lower low while RSI makes a higher low. Bearish:
// price makes a higher high while RSI makes a lower high. When one is present
// and on the trade's side it adds a flat bonus to the score
// (DIVERGENCE_BONUS); absent, or against the trade, it adds nothing — it is
// never a deduction. Raw RSI is not scored any more.
//
// Read on CLOSED candles. Swing points are fractal pivots (three candles each
// side), so a divergence is known three candles after its second low or high
// — never earlier, and it never repaints.
import type { Bar } from "../types";
import { rsi } from "../core/indicators";
import { fractalPivots } from "./swings";
import type { Divergence } from "./types";

export const DIVERGENCE_RULES = {
  rsiLen: 14,
  /** Candles each side of a swing point. */
  pivotK: 3,
  /** The two swings are at least this many candles apart… */
  minSep: 5,
  /** …and at most this many. */
  maxSep: 60,
  /** The second swing is at most this many candles before the newest closed
   *  candle: an old divergence is not an event any more. */
  maxAge: 12,
  /** RSI must differ by at least this many points between the two swings. */
  minRsiGap: 2,
  /** A bullish divergence's first low has RSI under 50 (a bearish one's
   *  first high over 50): divergence means something at a stretched end, not
   *  in the middle. */
  midline: 50,
} as const;

const R = DIVERGENCE_RULES;

const fmt = (n: number) => (Math.abs(n) >= 100 ? n.toFixed(0) : Math.abs(n) >= 1 ? n.toFixed(2) : n.toPrecision(3));

/** The most recent divergence on these closed candles, or null. When both a
 *  bullish and a bearish one qualify, the more recent second swing wins. */
export function findDivergence(bars: Bar[]): Divergence | null {
  if (bars.length < R.rsiLen + R.pivotK * 2 + R.minSep) return null;
  const values = rsi(
    bars.map((b) => b.close),
    R.rsiLen
  );
  const pivots = fractalPivots(bars, R.pivotK);
  const lastIdx = bars.length - 1;
  const candidates: (Divergence & { at: number })[] = [];

  const pair = (type: "H" | "L") => {
    const ps = pivots.filter((p) => p.type === type && values[p.i] != null);
    if (ps.length < 2) return;
    const b = ps[ps.length - 1];
    if (lastIdx - b.i > R.maxAge) return;
    // The nearest earlier swing that is far enough away.
    for (let k = ps.length - 2; k >= 0; k--) {
      const a = ps[k];
      const sep = b.i - a.i;
      if (sep < R.minSep) continue;
      if (sep > R.maxSep) break;
      const ra = values[a.i]!;
      const rb = values[b.i]!;
      if (type === "L") {
        const ok = b.price < a.price && rb - ra >= R.minRsiGap && ra < R.midline;
        // A lower low since the second swing (a close under it) means the low
        // did not hold: no divergence.
        const held = bars.slice(b.i + 1).every((x) => x.close >= b.price);
        if (ok && held)
          candidates.push({
            kind: "bullish",
            at: b.i,
            from: { time: bars[a.i].time, price: a.price, rsi: ra },
            to: { time: bars[b.i].time, price: b.price, rsi: rb },
            detail: `Bullish RSI divergence: price made a lower low (${fmt(b.price)} under ${fmt(a.price)}) while RSI made a higher low (${rb.toFixed(0)} over ${ra.toFixed(0)}).`,
          });
      } else {
        const ok = b.price > a.price && ra - rb >= R.minRsiGap && ra > R.midline;
        const held = bars.slice(b.i + 1).every((x) => x.close <= b.price);
        if (ok && held)
          candidates.push({
            kind: "bearish",
            at: b.i,
            from: { time: bars[a.i].time, price: a.price, rsi: ra },
            to: { time: bars[b.i].time, price: b.price, rsi: rb },
            detail: `Bearish RSI divergence: price made a higher high (${fmt(b.price)} over ${fmt(a.price)}) while RSI made a lower high (${rb.toFixed(0)} under ${ra.toFixed(0)}).`,
          });
      }
      return;
    }
  };
  pair("L");
  pair("H");
  if (candidates.length === 0) return null;
  const best = candidates.sort((x, y) => y.at - x.at)[0];
  return { kind: best.kind, from: best.from, to: best.to, detail: best.detail };
}

/** The bonus a divergence adds for a side: the flat bonus when it is on the
 *  side's side, else 0 (never negative). */
export function divergenceBonus(div: Divergence | null, side: "buy" | "sell", bonus: number): number {
  if (!div) return 0;
  return (div.kind === "bullish") === (side === "buy") ? bonus : 0;
}
