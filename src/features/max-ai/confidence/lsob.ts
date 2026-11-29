// LSOB — LIQUIDITY SWEEP ORDER BLOCK (founder, 2026-11-28).
// Stops rest beyond swing highs and lows: that is the liquidity. When price
// taps it with a wick and leaves it behind without going through (the candle
// closes back on its own side, the body never crossing the level), that
// candle — body plus wick — defines the LSOB rectangle. Of the candles that
// sweep the same level, the one with the LONGEST wick into the liquidity is
// the signal candle. Price leaving the zone and then returning into it is the
// entry trigger; the stop sits just beyond the wick's extreme.
//
// Pure, on CLOSED candles, never repaints: a zone appears once its signal
// candle has closed and its swing level was confirmed before it.
import type { Bar } from "../types";
import { atr } from "../core/patterns";
import { fractalPivots } from "./swings";
import type { LsobZone } from "./types";

export const LSOB_RULES = {
  /** Candles each side of a swing point (where liquidity rests). */
  pivotK: 3,
  /** A swing level stays liquidity for at most this many candles. */
  levelLife: 120,
  /** Consecutive candles sweeping the same level are one sweep. */
  sweepRun: 3,
  /** The stop sits this many ATRs beyond the wick's extreme. */
  stopAtr: 0.1,
  /** Zones whose signal candle is older than this are not returned. */
  maxAge: 150,
  /** A triggered zone is returned for this many candles after the trigger. */
  triggeredLife: 12,
  /** At most this many zones per side, newest first. */
  perSide: 2,
} as const;

const L = LSOB_RULES;

export function findLsobs(bars: Bar[]): LsobZone[] {
  if (bars.length < L.pivotK * 2 + 10) return [];
  const a = atr(bars);
  const pivots = fractalPivots(bars, L.pivotK);
  const lastIdx = bars.length - 1;
  const zones: LsobZone[] = [];
  // One pass per swing level: walk forward from where it became known until
  // a candle takes its liquidity (a sweep, kept) or goes through it (a break,
  // dropped), or it ages out.
  for (const p of pivots) {
    const bullish = p.type === "L";
    let start = -1;
    for (let i = p.ci + 1; i <= Math.min(lastIdx, p.ci + L.levelLife); i++) {
      const b = bars[i];
      const bodyLo = Math.min(b.open, b.close);
      const bodyHi = Math.max(b.open, b.close);
      const tapped = bullish ? b.low < p.price : b.high > p.price;
      if (!tapped) continue;
      const wickOnly = bullish ? bodyLo > p.price : bodyHi < p.price;
      if (!wickOnly) break; // went through: no sweep, the level is spent
      start = i;
      break;
    }
    if (start < 0) continue;
    // The sweep: this candle and the next few that tap the same level with a
    // wick only. The longest wick into the liquidity is the signal candle.
    let signal = start;
    const wick = (i: number) => {
      const b = bars[i];
      return bullish ? Math.min(b.open, b.close) - b.low : b.high - Math.max(b.open, b.close);
    };
    for (let i = start + 1; i <= Math.min(lastIdx, start + L.sweepRun - 1); i++) {
      const b = bars[i];
      const tapped = bullish ? b.low < p.price : b.high > p.price;
      const wickOnly = bullish ? Math.min(b.open, b.close) > p.price : Math.max(b.open, b.close) < p.price;
      if (!tapped || !wickOnly) break;
      if (wick(i) > wick(signal)) signal = i;
    }
    if (lastIdx - signal > L.maxAge) continue;
    const s = bars[signal];
    const low = s.low;
    const high = s.high;
    const pad = L.stopAtr * (a[signal] > 0 ? a[signal] : (high - low) * 0.5);
    const stop = bullish ? low - pad : high + pad;
    // After the signal candle: leave the zone (a close beyond its far edge),
    // then return into it (the trigger). A close through the stop side kills it.
    let left = false;
    let triggeredAt: number | null = null;
    let triggerIdx = -1;
    let dead = false;
    for (let i = signal + 1; i <= lastIdx; i++) {
      const b = bars[i];
      if (bullish ? b.close < low : b.close > high) {
        dead = true;
        break;
      }
      if (!left) {
        if (bullish ? b.close > high : b.close < low) left = true;
        continue;
      }
      if (triggeredAt == null && (bullish ? b.low <= high : b.high >= low)) {
        triggeredAt = b.time;
        triggerIdx = i;
      }
    }
    if (dead) continue;
    // Not left yet: price has not left the liquidity behind, so by the
    // founder's definition there is no block yet.
    if (!left) continue;
    if (triggeredAt != null && lastIdx - triggerIdx > L.triggeredLife) continue;
    zones.push({
      id: `lsob-${bullish ? "bull" : "bear"}-${s.time}`,
      bias: bullish ? "bullish" : "bearish",
      time: s.time,
      low,
      high,
      swept: p.price,
      stop,
      state: triggeredAt != null ? "triggered" : "waiting",
      triggeredAt,
    });
  }
  // Newest first, at most `perSide` per side, one zone per signal candle.
  const seen = new Set<string>();
  const out: LsobZone[] = [];
  const count = { bullish: 0, bearish: 0 };
  for (const z of zones.sort((x, y) => y.time - x.time)) {
    if (seen.has(z.id) || count[z.bias] >= L.perSide) continue;
    seen.add(z.id);
    count[z.bias] += 1;
    out.push(z);
  }
  return out;
}

/** The zone an entry price sits in, or null. Bullish zones first when an
 *  entry somehow sits in both. */
export function lsobAt(zones: LsobZone[], price: number): LsobZone | null {
  const inside = zones.filter((z) => price >= z.low && price <= z.high);
  return inside.find((z) => z.bias === "bullish") ?? inside[0] ?? null;
}
