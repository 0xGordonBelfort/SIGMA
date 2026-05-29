// Technical-indicator math for the live Trading View chart's Chart
// Tools dropdown (RSI + EMAs at 9 / 21 / 50 / 200; volume is handled
// by the chart engine's existing histogram series, not here).
//
// Inputs are the synthetic OHLC the chart already draws — we compute
// each indicator from `close` prices and emit lightweight-charts
// LineData arrays so the consumer can pipe them straight into
// addLineSeries.setData.
//
// RSI is an oscillator that doesn't share a y-axis with price.
// Rather than carve out a sub-panel (which would shrink the candle
// area), we *visually scale* its output onto the visible price range
// so it reads as an on-chart line moving against the candles. Not
// technically rigorous — the line still has the correct shape
// (peaks / troughs / divergences) — but it keeps the chart compact
// and matches the on-overlay UX where there's no room for a stacked
// pane.
//
// EMAs sit naturally on the price axis (they're moving averages of
// close), so they're emitted as raw price values with no scaling.

import type { LineData, UTCTimestamp } from "lightweight-charts";
import type { OhlcCandle } from "./generateCandles";

export interface TimedCandle extends OhlcCandle {
  time: UTCTimestamp;
}

// ─── RSI — 14-period, Wilder's smoothing ──────────────────────────
//
// Returns raw 0–100 values per candle. Use `scaleRSIToPriceRange` to
// map them into the chart's visible price band so the line reads as
// an on-chart trace rather than getting clipped to the top or
// bottom edge.

export function computeRSI(
  candles: TimedCandle[],
  window = 14
): LineData[] {
  const out: LineData[] = [];
  if (candles.length <= window) return out;
  let gainSum = 0;
  let lossSum = 0;
  for (let i = 1; i <= window; i++) {
    const diff = candles[i].close - candles[i - 1].close;
    if (diff >= 0) gainSum += diff;
    else lossSum += -diff;
  }
  let avgGain = gainSum / window;
  let avgLoss = lossSum / window;
  const firstRsi =
    avgLoss === 0 ? 100 : 100 - 100 / (1 + avgGain / avgLoss);
  out.push({ time: candles[window].time, value: firstRsi });
  for (let i = window + 1; i < candles.length; i++) {
    const diff = candles[i].close - candles[i - 1].close;
    const gain = diff >= 0 ? diff : 0;
    const loss = diff < 0 ? -diff : 0;
    avgGain = (avgGain * (window - 1) + gain) / window;
    avgLoss = (avgLoss * (window - 1) + loss) / window;
    const rsi = avgLoss === 0 ? 100 : 100 - 100 / (1 + avgGain / avgLoss);
    out.push({ time: candles[i].time, value: rsi });
  }
  return out;
}

// ─── EMA — exponential moving average of close, parametric period ─
//
// Standard EMA with SMA seed. Returns one LineData point per candle
// starting at index `period - 1`. When the candle set is shorter
// than `period` (e.g. 200 EMA on a 30-candle timeframe), returns an
// empty array — the chart will just have no line, no crash.

export function computeEMA(
  candles: TimedCandle[],
  period: number
): LineData[] {
  if (candles.length < period) return [];
  const closes = candles.map((c) => c.close);
  const k = 2 / (period + 1);
  // Seed with SMA of the first `period` closes.
  let seed = 0;
  for (let i = 0; i < period; i++) seed += closes[i];
  seed /= period;
  const out: LineData[] = [];
  out.push({ time: candles[period - 1].time, value: seed });
  let prev = seed;
  for (let i = period; i < candles.length; i++) {
    const next = (closes[i] - prev) * k + prev;
    out.push({ time: candles[i].time, value: next });
    prev = next;
  }
  return out;
}

// ─── Visual scaling for RSI ────────────────────────────────────────
//
// RSI is 0–100, which doesn't sit naturally on the candle price
// axis. This helper remaps its values into a chosen vertical band of
// the chart so the line reads as an on-chart trace whose shape
// preserves RSI's peaks / troughs.

export function scaleRSIToPriceRange(
  rsi: LineData[],
  priceMin: number,
  priceMax: number,
  // Reserve the band's range — 0..1 of the price span. 0.45 means the
  // line breathes through ~45% of the chart's vertical band.
  bandFraction = 0.45,
  // Where the band sits, 0..1 (0 = bottom, 1 = top). 0.5 centers it.
  bandCenter = 0.5
): LineData[] {
  const span = (priceMax - priceMin) * bandFraction;
  const center = priceMin + (priceMax - priceMin) * bandCenter;
  // Map RSI 0→center-span/2, 50→center, 100→center+span/2
  return rsi.map((d) => ({
    time: d.time,
    value: center + ((d.value - 50) / 50) * (span / 2),
  }));
}
