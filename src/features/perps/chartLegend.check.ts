// Self-check for the token metrics strip's words and figures
// (chartLegend.ts), against the perps mockup's own formats. Pure.
//   npx tsx src/features/perps/chartLegend.check.ts
import { legendCandle, legendDecimals, legendFrameTag, legendMove, legendPair, legendPrice } from "./chartLegend";

let failed = 0;
const eq = (name: string, got: unknown, want: unknown) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) failed++;
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${ok ? "" : ` — got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`}`);
};

eq("the pair", legendPair("BTC"), "BTC/USD");
eq("minutes as a number, days and weeks by letter, LIVE as its one-minute candles", ["1m", "5m", "15m", "1h", "4h", "1d", "1w", "LIVE"].map(legendFrameTag), ["1", "5", "15", "60", "240", "1D", "1W", "1"]);
eq("the funding view's three", ["1h", "8h", "1d"].map(legendFrameTag), ["60", "480", "1D"]);
eq("a timeframe it has no tag for reads as itself", legendFrameTag("7m"), "7m");

// The venue's decimals for the market, never fewer than one.
eq("BTC near 47,000 (sizes to 5 places): one decimal", legendDecimals(47_199, 5), 1);
eq("ETH near 1,468 (4): one", legendDecimals(1_468.6, 4), 1);
eq("HYPE near 61.7 (2): three", legendDecimals(61.705, 2), 3);
eq("a coin near a cent (whole sizes): its five significant figures are six decimals", legendDecimals(0.0123, 0), 6);
eq("held to six less the size's decimals", legendDecimals(0.0123, 2), 4);
eq("no price: one", [legendDecimals(0, 5), legendDecimals(Number.NaN, 5)], [1, 1]);

eq("a price as the strip prints it", [legendPrice(47_199, 1), legendPrice(1_468.6, 1), legendPrice(61.705, 3)], ["$47,199.0", "$1,468.6", "$61.705"]);
eq("a candle that closed over its open", legendMove(47_199, 47_218, 1), "$19.0 (+0.04%)");
eq("one that closed under it: a true minus on both", legendMove(46_383, 46_361, 1), "−$22.0 (−0.05%)");
eq("a flat candle", legendMove(100, 100, 1), "$0.0 (+0.00%)");

const bars = [
  { time: 10, open: 1, high: 2, low: 0.5, close: 1.5 },
  { time: 20, open: 1.5, high: 3, low: 1, close: 2.5 },
  { time: 30, open: 2.5, high: 2.6, low: 2, close: 2.1 },
];
eq("the candle under the pointer", legendCandle(bars, 20)?.close, 2.5);
eq("the pointer on none, or on a time that is no candle's: the latest", [legendCandle(bars, null)?.time, legendCandle(bars, 25)?.time], [30, 30]);
eq("no candles: nothing", legendCandle([], 20), null);

console.log(failed ? `\n${failed} FAILED` : "\nall pass");
process.exitCode = failed ? 1 : 0;
