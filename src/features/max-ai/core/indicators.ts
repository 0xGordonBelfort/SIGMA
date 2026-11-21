// Technical indicators as pure functions over closing prices. No chart, no
// React, no data source — the same numbers feed the trend check and the chart,
// so what is drawn is what was graded.
//
// Every function returns one entry per input value. An entry is null until the
// indicator has enough history to be defined; nothing is back-filled.

/** Exponential moving average, seeded with the simple average of the first
 *  `period` values (the standard seeding). */
export function ema(values: number[], period: number): (number | null)[] {
  const out: (number | null)[] = new Array(values.length).fill(null);
  if (period <= 0 || values.length < period) return out;
  const k = 2 / (period + 1);
  let v = 0;
  for (let i = 0; i < period; i++) v += values[i];
  v /= period;
  out[period - 1] = v;
  for (let i = period; i < values.length; i++) {
    v = values[i] * k + v * (1 - k);
    out[i] = v;
  }
  return out;
}

/** Relative Strength Index, Wilder's smoothing. 0–100. */
export function rsi(values: number[], period = 14): (number | null)[] {
  const out: (number | null)[] = new Array(values.length).fill(null);
  if (period <= 0 || values.length <= period) return out;
  let gain = 0;
  let loss = 0;
  for (let i = 1; i <= period; i++) {
    const d = values[i] - values[i - 1];
    if (d >= 0) gain += d;
    else loss -= d;
  }
  gain /= period;
  loss /= period;
  const at = (g: number, l: number) => (l === 0 ? (g === 0 ? 50 : 100) : 100 - 100 / (1 + g / l));
  out[period] = at(gain, loss);
  for (let i = period + 1; i < values.length; i++) {
    const d = values[i] - values[i - 1];
    gain = (gain * (period - 1) + Math.max(d, 0)) / period;
    loss = (loss * (period - 1) + Math.max(-d, 0)) / period;
    out[i] = at(gain, loss);
  }
  return out;
}

export interface MacdPoint {
  macd: number | null;
  signal: number | null;
  hist: number | null;
}

/** MACD: fast EMA − slow EMA, its signal EMA, and the histogram between. */
export function macd(values: number[], fast = 12, slow = 26, signalPeriod = 9): MacdPoint[] {
  const f = ema(values, fast);
  const s = ema(values, slow);
  const line = values.map((_, i) => (f[i] != null && s[i] != null ? f[i]! - s[i]! : null));
  const start = line.findIndex((v) => v != null);
  const sig: (number | null)[] = new Array(values.length).fill(null);
  if (start >= 0) {
    const tail = ema(line.slice(start) as number[], signalPeriod);
    tail.forEach((v, i) => (sig[start + i] = v));
  }
  return values.map((_, i) => ({
    macd: line[i],
    signal: sig[i],
    hist: line[i] != null && sig[i] != null ? line[i]! - sig[i]! : null,
  }));
}

export const last = <T,>(xs: (T | null)[]): T | null => {
  for (let i = xs.length - 1; i >= 0; i--) if (xs[i] != null) return xs[i];
  return null;
};
