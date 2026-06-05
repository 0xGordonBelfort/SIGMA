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

// ─── RSI — 14-period, Wilder's smoothing, full-width ──────────────
//
// Returns one 0–100 value per candle starting at candle 0 — the
// caller wants the line to span the entire chart width, not start
// halfway. We achieve that with a "growing-window" warmup: for the
// first `window` candles we average over whatever we have so far,
// then once we hit the target window we lock into Wilder's
// smoothing for the remainder. The line is continuous from the
// left edge and matches a textbook RSI value from candle `window`
// onward. Candle 0 has no prior change to measure, so it's seeded
// at neutral 50.
//
// Use `scaleRSIToPriceRange` to map the resulting line into the
// chart's visible price band so the oscillator shape reads on the
// price y-axis without getting clipped to the edges.

export function computeRSI(
  candles: TimedCandle[],
  window = 14
): LineData[] {
  const out: LineData[] = [];
  if (candles.length === 0) return out;
  // Candle 0 — no prior change → neutral.
  out.push({ time: candles[0].time, value: 50 });
  let avgGain = 0;
  let avgLoss = 0;
  for (let i = 1; i < candles.length; i++) {
    const diff = candles[i].close - candles[i - 1].close;
    const gain = diff >= 0 ? diff : 0;
    const loss = diff < 0 ? -diff : 0;
    if (i <= window) {
      // Warmup — running average over the (growing) window so far.
      avgGain = (avgGain * (i - 1) + gain) / i;
      avgLoss = (avgLoss * (i - 1) + loss) / i;
    } else {
      // Locked in — Wilder's smoothing.
      avgGain = (avgGain * (window - 1) + gain) / window;
      avgLoss = (avgLoss * (window - 1) + loss) / window;
    }
    const rsi = avgLoss === 0 ? 100 : 100 - 100 / (1 + avgGain / avgLoss);
    out.push({ time: candles[i].time, value: rsi });
  }
  return out;
}

// ─── EMA — exponential moving average of close, full-width ────────
//
// Returns one LineData point per candle starting at candle 0 so the
// line spans the full chart width. We use a growing effective
// period for the warmup: for the first `period` candles, k is
// adapted so the EMA converges from the candle-0 close; after that
// we lock into the target-period EMA constant. Candle 0 is seeded
// at close[0] (no prior data to average).
//
// Side effect of the growing-k warmup: indicators with periods
// longer than the candle count (e.g. 200 EMA on a 30-candle range)
// still render as a continuous, smooth line — the line just stays
// closer to a long-term average across the available history.

export function computeEMA(
  candles: TimedCandle[],
  period: number
): LineData[] {
  if (candles.length === 0) return [];
  const out: LineData[] = [];
  let ema = candles[0].close;
  out.push({ time: candles[0].time, value: ema });
  for (let i = 1; i < candles.length; i++) {
    // Effective period grows until it reaches the target, then
    // locks. This keeps the line continuous from candle 0 instead
    // of leaving the first (period - 1) candles blank.
    const effPeriod = Math.min(i + 1, period);
    const k = 2 / (effPeriod + 1);
    ema = (candles[i].close - ema) * k + ema;
    out.push({ time: candles[i].time, value: ema });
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
