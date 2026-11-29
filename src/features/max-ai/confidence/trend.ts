// THE TREND HALF of the Confidence score: swing structure and the 21 / 50
// EMAs, combined by the timeframe's split (TF_WEIGHTS). Half the score on
// every timeframe: trend is your friend until it ends.
//
// Read on CLOSED candles only, so the trend cannot flicker with the forming
// candle's ticks.
import type { Bar } from "../types";
import { ema, last } from "../core/indicators";
import { atr } from "../core/patterns";
import { swingPivots } from "./swings";
import { TF_WEIGHTS, type ConfidenceTf } from "./timeframes";
import type { EmaRead, StructureRead, TrendRead } from "./types";

/** Swing size for structure: two ATR, at least 0.2% of price. Smaller than
 *  the pattern detector's three, so the swings a trader marks by eye count. */
export const STRUCTURE_SWING_ATR = 2;
/** The two EMAs within this share of price of each other are "level". */
export const EMA_LEVEL_PCT = 0.0005;
/** The combined strength beyond which the trend has a direction. */
export const TREND_DIRECTION_MIN = 0.25;

const fmt = (n: number) => (Math.abs(n) >= 100 ? n.toFixed(0) : Math.abs(n) >= 1 ? n.toFixed(2) : n.toPrecision(3));

/** Higher highs and higher lows (or the reverse) from the last two confirmed
 *  swing highs and lows. A close through the last swing of the trend ends it
 *  (turning), and a close beyond both swings of a range starts one. */
export function readStructure(bars: Bar[]): StructureRead {
  const none = (detail: string): StructureRead => ({ strength: null, state: null, detail, highs: [], lows: [] });
  if (bars.length < 20) return none("Needs 20 closed candles for swing structure.");
  const pivots = swingPivots(bars, STRUCTURE_SWING_ATR);
  const highs = pivots.filter((p) => p.type === "H").slice(-2);
  const lows = pivots.filter((p) => p.type === "L").slice(-2);
  if (highs.length < 2 || lows.length < 2) return none("Not enough swings on this timeframe yet to call the structure.");
  const [h1, h2] = highs;
  const [l1, l2] = lows;
  const close = bars[bars.length - 1].close;
  const pts = {
    highs: highs.map((p) => ({ time: bars[p.i].time, price: p.price })),
    lows: lows.map((p) => ({ time: bars[p.i].time, price: p.price })),
  };
  const up = h2.price > h1.price && l2.price > l1.price;
  const down = h2.price < h1.price && l2.price < l1.price;
  if (up) {
    if (close < l2.price)
      return { ...pts, strength: -0.4, state: "turning-down", detail: `Higher highs and higher lows, but price closed below the last higher low (${fmt(l2.price)}): the uptrend has broken.` };
    const breaking = close > h2.price;
    return {
      ...pts,
      strength: breaking ? 1 : 0.8,
      state: "up",
      detail: `Higher highs and higher lows${breaking ? ", and price is above the last swing high" : ""}: an uptrend.`,
    };
  }
  if (down) {
    if (close > h2.price)
      return { ...pts, strength: 0.4, state: "turning-up", detail: `Lower highs and lower lows, but price closed above the last lower high (${fmt(h2.price)}): the downtrend has broken.` };
    const breaking = close < l2.price;
    return {
      ...pts,
      strength: breaking ? -1 : -0.8,
      state: "down",
      detail: `Lower highs and lower lows${breaking ? ", and price is below the last swing low" : ""}: a downtrend.`,
    };
  }
  const top = Math.max(h1.price, h2.price);
  const bottom = Math.min(l1.price, l2.price);
  if (close > top) return { ...pts, strength: 0.4, state: "turning-up", detail: `Price closed above the range's swing highs (${fmt(top)}).` };
  if (close < bottom) return { ...pts, strength: -0.4, state: "turning-down", detail: `Price closed below the range's swing lows (${fmt(bottom)}).` };
  return { ...pts, strength: 0, state: "range", detail: "The swings make no higher highs and lows, and no lower ones: a range." };
}

/** Price against the 21 and 50 EMAs. Stacked up (21 over 50) with price
 *  above both is +1; price back between them, a pullback inside the trend,
 *  +0.5; price under both while they are still stacked up, 0 (the trend is
 *  being tested). The reverse for a downtrend. Under 50 candles the 21 alone
 *  is read at half strength. */
export function readEmas(bars: Bar[]): EmaRead {
  const closes = bars.map((b) => b.close);
  const e21 = last(ema(closes, 21));
  const e50 = last(ema(closes, 50));
  const close = closes[closes.length - 1];
  if (e21 == null || close == null) return { strength: null, e21: null, e50: null, detail: "Needs 21 closed candles for the 21 EMA." };
  if (e50 == null) {
    const where = close > e21 ? "above" : close < e21 ? "below" : "on";
    return {
      strength: close > e21 ? 0.5 : close < e21 ? -0.5 : 0,
      e21,
      e50: null,
      detail: `Price is ${where} the 21 EMA; the 50 EMA needs 50 candles, so the 21 is read alone.`,
    };
  }
  if (Math.abs(e21 - e50) <= Math.abs(e50) * EMA_LEVEL_PCT) return { strength: 0, e21, e50, detail: "The 21 and 50 EMAs are level." };
  const stackedUp = e21 > e50;
  const hi = Math.max(e21, e50);
  const lo = Math.min(e21, e50);
  const where = close > hi ? "above both" : close < lo ? "below both" : "between them";
  const stack = `The 21 EMA is ${stackedUp ? "above" : "below"} the 50`;
  if (stackedUp) {
    const s = close > hi ? 1 : close >= lo ? 0.5 : 0;
    return { strength: s, e21, e50, detail: `${stack} and price is ${where}${s === 0.5 ? " (a pullback into the EMAs)" : s === 0 ? " (the uptrend is being tested)" : ""}.` };
  }
  const s = close < lo ? -1 : close <= hi ? -0.5 : 0;
  return { strength: s, e21, e50, detail: `${stack} and price is ${where}${s === -0.5 ? " (a relief rally into the EMAs)" : s === 0 ? " (the downtrend is being tested)" : ""}.` };
}

/** The two combined by the timeframe's split. */
export function readTrend(bars: Bar[], tf: ConfidenceTf): TrendRead {
  const structure = readStructure(bars);
  const emas = readEmas(bars);
  const w = TF_WEIGHTS[tf];
  let num = 0;
  let den = 0;
  if (structure.strength != null) {
    num += w.structure * structure.strength;
    den += w.structure;
  }
  if (emas.strength != null) {
    num += w.ema * emas.strength;
    den += w.ema;
  }
  const strength = den > 0 ? num / den : null;
  const direction =
    strength == null ? null : strength > TREND_DIRECTION_MIN ? "up" : strength < -TREND_DIRECTION_MIN ? "down" : "flat";
  return { structure, ema: emas, strength, direction };
}

/** The ATR of the closed candles' last bar, or null. Shared by the readers
 *  that size their bands in ATRs. */
export function lastAtr(bars: Bar[]): number | null {
  if (bars.length < 15) return null;
  const a = atr(bars);
  const v = a[a.length - 1];
  return Number.isFinite(v) && v > 0 ? v : null;
}
