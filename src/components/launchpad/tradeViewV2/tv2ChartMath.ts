// Shared chart types + scale math for the expanded trade view.
//
// Lives in its own module so both TradeViewV2.tsx (which renders the series)
// and useTv2Series.ts (which builds one from real trades) can import it without
// a runtime circular dependency.

import type { ChartCallout } from "@/lib/launchpad/chartCallouts";

export interface Candle {
  open: number;
  close: number;
  high: number;
  low: number;
  up: boolean;
  vol: number; // normalized 0..1 for the histogram
}

export interface Series {
  candles: Candle[];
  min: number; // y-domain bottom
  max: number; // y-domain top
  levels: number[]; // price-scale gridline values
  close: number; // last close → dotted line + price tag
  ohlc: { o: number; h: number; l: number; c: number };
  peak: number; // index of the highest high (creator avatar perch)
  callouts: { i: number; co: ChartCallout; stack: number }[];
  /** Real bucket timestamps (unix seconds), when the series came from actual
   *  trades. Absent on the procedural demo series, which has no real clock —
   *  Tv2Chart then falls back to its synthetic evenly-spaced axis. */
  times?: number[];
  /** True when this series is derived from real TokenTrade rows. */
  isReal?: boolean;
}

/** "Nice" gridline values across [min,max] — 1/2/5×10ⁿ steps. */
export function tv2Levels(min: number, max: number, target = 8) {
  const raw = (max - min) / target;
  if (!Number.isFinite(raw) || raw <= 0) return [];
  const mag = Math.pow(10, Math.floor(Math.log10(raw)));
  const norm = raw / mag;
  const step = (norm <= 1 ? 1 : norm <= 2 ? 2 : norm <= 5 ? 5 : 10) * mag;
  const out: number[] = [];
  for (let v = Math.ceil(min / step) * step; v <= max; v += step) out.push(v);
  return out;
}

/** Wrap candles in the y-domain / gridline / OHLC envelope the chart renders. */
export function tv2SeriesFrom(
  candles: Candle[],
  callouts: Series["callouts"],
  times?: number[],
  isReal = false
): Series {
  let dataMin = Infinity;
  let dataMax = -Infinity;
  for (const c of candles) {
    if (c.low < dataMin) dataMin = c.low;
    if (c.high > dataMax) dataMax = c.high;
  }
  const pad = (dataMax - dataMin) * 0.06;
  const min = Math.max(0, dataMin - pad);
  const max = dataMax + pad;
  const peak = candles.reduce((m, c, i, a) => (c.high > a[m].high ? i : m), 0);
  const last = candles[candles.length - 1];
  return {
    candles,
    min,
    max,
    levels: tv2Levels(min, max),
    close: last.close,
    ohlc: { o: candles[0].open, h: dataMax, l: dataMin, c: last.close },
    peak,
    callouts,
    times,
    isReal,
  };
}
