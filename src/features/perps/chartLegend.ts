// THE TOKEN METRICS STRIP's words and figures (ChartLegendStrip.tsx draws
// it): the line under the chart's toolbar row that names the pair and its
// timeframe and reads out one candle, "BTC/USD · 5 · Sigma  O$47,199.0
// H$47,244.0 L$47,182.0 C$47,218.0 $19.0 (+0.04%)". Pure, so the formats can
// be checked on their own. They are the perps mockup's own (its `legend()`):
// the founder, 2026-12-07: "restore the per-token metrics strip from the
// mockup ... It's missing entirely in beta and needs to match the mockup
// exactly."

/** The timeframe as the strip gives it: minutes as a number, days and weeks
 *  by letter. LIVE is one-minute candles. */
const FRAME_TAG: Record<string, string> = {
  "1m": "1",
  "3m": "3",
  "5m": "5",
  "15m": "15",
  "30m": "30",
  "1h": "60",
  "2h": "120",
  "4h": "240",
  "8h": "480",
  "12h": "720",
  "1d": "1D",
  "1w": "1W",
  "1M": "1M",
  LIVE: "1",
};
export function legendFrameTag(timeframe: string): string {
  return FRAME_TAG[timeframe] ?? timeframe;
}

/** "BTC/USD": the market's ticker over the dollar it is quoted in. */
export function legendPair(ticker: string): string {
  return ticker + "/USD";
}

/** The decimals the strip's prices carry: the venue's own for the market
 *  (five significant figures, and no more than six less the size's
 *  decimals), and never fewer than one. BTC at 47,199 reads "$47,199.0". */
export function legendDecimals(price: number, szDecimals: number): number {
  if (!(price > 0)) return 1;
  const venue = Math.min(Math.max(0, 4 - Math.floor(Math.log10(price))), Math.max(0, 6 - szDecimals));
  return Math.max(1, venue);
}

/** A price as the strip prints it: "$47,199.0". */
export function legendPrice(price: number, decimals: number): string {
  return "$" + price.toLocaleString("en-US", { minimumFractionDigits: decimals, maximumFractionDigits: decimals });
}

/** The candle's move, close less open: "$19.0 (+0.04%)", "\u2212$22.0 (\u22120.05%)". */
export function legendMove(open: number, close: number, decimals: number): string {
  const move = close - open;
  const down = move < 0;
  const pct = open > 0 ? Math.abs((move / open) * 100).toFixed(2) : "0.00";
  return (down ? "\u2212" : "") + legendPrice(Math.abs(move), decimals) + " (" + (down ? "\u2212" : "+") + pct + "%)";
}

export interface LegendCandle {
  time: number;
  open: number;
  high: number;
  low: number;
  close: number;
}

/** The candle the strip reads out: the one under the pointer, or the latest
 *  when the pointer is on none. Null with no candles. */
export function legendCandle<T extends LegendCandle>(bars: readonly T[], hoverTime: number | null): T | null {
  if (bars.length === 0) return null;
  if (hoverTime != null) {
    // Newest first: the pointer is usually near the right edge.
    for (let i = bars.length - 1; i >= 0; i -= 1) if (bars[i].time === hoverTime) return bars[i];
  }
  return bars[bars.length - 1];
}
