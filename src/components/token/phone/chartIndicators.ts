// The phone token chart's indicators, as arithmetic. Pure: arrays in, arrays
// out, one value for each candle and null where an indicator does not have
// enough candles behind it yet. chartIndicators.check.ts runs every one
// against hand-worked numbers.
//
// The seven are the ones on the founder's reference "Indicators" sheet
// (2026-12-23): RSI 14, MACD, EMA 20, EMA 50, EMA 200, BB 20, VWAP. Each is
// the textbook definition, so a reader who knows the indicator from any other
// chart sees the same line here:
//   EMA n    seeded with the simple mean of the first n closes, then
//            k = 2 / (n + 1). Nothing is drawn before candle n.
//   BB 20    the 20-candle simple mean, and two population standard
//            deviations either side of it.
//   VWAP     running sum of (typical price x volume) over running volume,
//            typical price = (high + low + close) / 3, from the first candle
//            of the window.
//   RSI 14   Wilder's smoothing of average gain and average loss.
//   MACD     EMA 12 minus EMA 26; signal = EMA 9 of that; histogram = the
//            difference.
//
// NEVER PAD AN INDICATOR TO MAKE IT APPEAR. An EMA 200 over sixty candles is
// not an EMA 200, and a line drawn anyway is a number a trader may act on.
// Where there are too few candles the answer is null and the chart draws
// nothing; the market feed sends extra candles before the window exactly so
// the long ones have their run-up (lib/marketTokens/priceHistory.ts).

export type Series = (number | null)[];

/** Simple mean of the `n` values ending at each index. */
export function sma(values: readonly number[], n: number): Series {
  const out: Series = new Array(values.length).fill(null);
  if (n <= 0) return out;
  let sum = 0;
  for (let i = 0; i < values.length; i += 1) {
    sum += values[i];
    if (i >= n) sum -= values[i - n];
    if (i >= n - 1) out[i] = sum / n;
  }
  return out;
}

/** Exponential moving average, seeded with the mean of the first `n`. */
export function ema(values: readonly number[], n: number): Series {
  const out: Series = new Array(values.length).fill(null);
  if (n <= 0 || values.length < n) return out;
  const k = 2 / (n + 1);
  let prev = 0;
  for (let i = 0; i < n; i += 1) prev += values[i];
  prev /= n;
  out[n - 1] = prev;
  for (let i = n; i < values.length; i += 1) {
    prev = values[i] * k + prev * (1 - k);
    out[i] = prev;
  }
  return out;
}

/** An EMA of a series that starts late (nulls first), as MACD's signal is. */
function emaOfSeries(series: Series, n: number): Series {
  const out: Series = new Array(series.length).fill(null);
  const start = series.findIndex((v) => v != null);
  if (start < 0) return out;
  const tail = series.slice(start) as number[];
  if (tail.some((v) => v == null)) return out;
  const part = ema(tail, n);
  for (let i = 0; i < part.length; i += 1) out[start + i] = part[i];
  return out;
}

export interface Bands {
  mid: Series;
  upper: Series;
  lower: Series;
}

/** Bollinger Bands: the `n`-candle mean and `k` standard deviations around it. */
export function bollinger(values: readonly number[], n = 20, k = 2): Bands {
  const mid = sma(values, n);
  const upper: Series = new Array(values.length).fill(null);
  const lower: Series = new Array(values.length).fill(null);
  for (let i = n - 1; i < values.length; i += 1) {
    const m = mid[i];
    if (m == null) continue;
    let sq = 0;
    for (let j = i - n + 1; j <= i; j += 1) sq += (values[j] - m) ** 2;
    const sd = Math.sqrt(sq / n);
    upper[i] = m + k * sd;
    lower[i] = m - k * sd;
  }
  return { mid, upper, lower };
}

/** Volume weighted average price from the first candle given. Null until some
 *  volume has traded (a window with no volume has no VWAP). */
export function vwap(bars: readonly { h: number; l: number; c: number; v: number }[]): Series {
  const out: Series = new Array(bars.length).fill(null);
  let pv = 0;
  let vol = 0;
  for (let i = 0; i < bars.length; i += 1) {
    const v = bars[i].v > 0 ? bars[i].v : 0;
    pv += ((bars[i].h + bars[i].l + bars[i].c) / 3) * v;
    vol += v;
    if (vol > 0) out[i] = pv / vol;
  }
  return out;
}

const DAY_MS = 86_400_000;

/** VWAP as a chart draws it: anchored to the session, which for a market
 *  that never closes is the UTC day. The running average starts over at each
 *  midnight; with candles that begin part-way through a day it starts at the
 *  first candle there is. On candles a day long or longer a session is one
 *  candle and the line would only repeat the price, so, as charts do there,
 *  it draws nothing. */
export function sessionVwap(bars: readonly { t: number; h: number; l: number; c: number; v: number }[]): Series {
  const out: Series = new Array(bars.length).fill(null);
  if (bars.length < 2) return out;
  let step = Infinity;
  for (let i = 1; i < bars.length; i += 1) {
    const gap = bars[i].t - bars[i - 1].t;
    if (gap > 0 && gap < step) step = gap;
  }
  if (!(step < DAY_MS)) return out;
  let day = Number.NaN;
  let pv = 0;
  let vol = 0;
  for (let i = 0; i < bars.length; i += 1) {
    const today = Math.floor(bars[i].t / DAY_MS);
    if (today !== day) {
      day = today;
      pv = 0;
      vol = 0;
    }
    const v = bars[i].v > 0 ? bars[i].v : 0;
    pv += ((bars[i].h + bars[i].l + bars[i].c) / 3) * v;
    vol += v;
    if (vol > 0) out[i] = pv / vol;
  }
  return out;
}

/** Relative Strength Index, Wilder's. 0 to 100; null for the first `n`. */
export function rsi(values: readonly number[], n = 14): Series {
  const out: Series = new Array(values.length).fill(null);
  if (values.length <= n) return out;
  let gain = 0;
  let loss = 0;
  for (let i = 1; i <= n; i += 1) {
    const d = values[i] - values[i - 1];
    if (d >= 0) gain += d;
    else loss -= d;
  }
  gain /= n;
  loss /= n;
  const at = () => (loss === 0 ? (gain === 0 ? 50 : 100) : 100 - 100 / (1 + gain / loss));
  out[n] = at();
  for (let i = n + 1; i < values.length; i += 1) {
    const d = values[i] - values[i - 1];
    gain = (gain * (n - 1) + (d > 0 ? d : 0)) / n;
    loss = (loss * (n - 1) + (d < 0 ? -d : 0)) / n;
    out[i] = at();
  }
  return out;
}

export interface Macd {
  line: Series;
  signal: Series;
  hist: Series;
}

/** MACD 12 / 26 / 9. */
export function macd(values: readonly number[], fast = 12, slow = 26, sig = 9): Macd {
  const f = ema(values, fast);
  const s = ema(values, slow);
  const line: Series = values.map((_, i) => (f[i] != null && s[i] != null ? (f[i] as number) - (s[i] as number) : null));
  const signal = emaOfSeries(line, sig);
  const hist: Series = line.map((v, i) => (v != null && signal[i] != null ? v - (signal[i] as number) : null));
  return { line, signal, hist };
}

/** The reference sheet's seven, in its order, with its names and its dots. */
export const INDICATORS = [
  // The colours are the sheet's own dots, read off the founder's reference
  // (2026-12-23): two pairs share one (RSI with EMA 50, MACD with BB).
  { key: "rsi", name: "RSI 14", detail: "Relative Strength Index", color: "#ff6ee9", pane: true },
  { key: "macd", name: "MACD", detail: "Moving Average Convergence Divergence", color: "#73cbff", pane: true },
  { key: "ema20", name: "EMA 20", detail: "Exponential Moving Average", color: "#f9e35b", pane: false },
  { key: "ema50", name: "EMA 50", detail: "Exponential Moving Average", color: "#ff6ee9", pane: false },
  { key: "ema200", name: "EMA 200", detail: "Exponential Moving Average", color: "#ff8649", pane: false },
  { key: "bb", name: "BB 20", detail: "Bollinger Bands", color: "#73cbff", pane: false },
  { key: "vwap", name: "VWAP", detail: "Volume Weighted Average Price", color: "#fe4e51", pane: false },
] as const;
export type IndicatorKey = (typeof INDICATORS)[number]["key"];
