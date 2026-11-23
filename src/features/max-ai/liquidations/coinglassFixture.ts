// The ONE liquidation-heatmap fixture, written from CoinGlass's DOCUMENTED
// response shape (research §3) — no Hobbyist key can be served a real one.
// Two users, and only two:
//  - coinglass.check.ts, with the defaults (fixed time, prices near 80,000);
//  - the SAMPLE heatmap (heatmapSample.ts), rebuilt around the current time
//    and a coin's current price so it lands on the chart.
// It is not CoinGlass data and not market data. It reaches a reply only when
// the request asks for the sample (the Liquidations menu's Data switch), and
// is then named "Sample" wherever it is shown, never CoinGlass.
//
// Shape: y_axis numbers; candles [open time SECONDS, o, h, l, c, volume] with
// 1–5 as strings; points [x index, y index, intensity]; update_time in
// MILLISECONDS. 96 five-minute candles, 41 levels 100 apart (× scale): a long
// level at 79,000 and a short one at 81,000 standing the whole way, and a
// short one at 80,500 that leaves the map after candle 40.

export const FIXTURE_T0 = 1_792_400_000;
export const FIXTURE_LAST_CLOSE = 80_012.5;
export const FIXTURE_CANDLES = 96;
export const FIXTURE_CANDLE_SEC = 300;

export interface HeatmapFixture {
  y_axis: number[];
  liquidation_leverage_data: [number, number, number][];
  price_candlesticks: (string | number)[][];
  update_time: number;
}

/** `t0`: the first candle's open time, unix seconds. `scale`: every price is
 *  multiplied by it (the newest close becomes FIXTURE_LAST_CLOSE × scale);
 *  intensities are not touched. The defaults are the self-check's fixture,
 *  byte for byte. */
export function documentedHeatmapFixture(opts: { t0?: number; scale?: number } = {}): HeatmapFixture {
  const t0 = opts.t0 ?? FIXTURE_T0;
  const scale = opts.scale ?? 1;
  const px = (v: number) => (scale === 1 ? v.toFixed(1) : String(v * scale));
  const y_axis = Array.from({ length: 41 }, (_, j) => (78_000 + j * 100) * scale);
  const last = FIXTURE_CANDLES - 1;
  const price_candlesticks = Array.from({ length: FIXTURE_CANDLES }, (_, i) => {
    const close = i === last ? FIXTURE_LAST_CLOSE : 80_000 + (i % 7) * 3;
    return [t0 + i * FIXTURE_CANDLE_SEC, px(80_000), px(80_050), px(79_950), String(close * scale), "15226815.9394"];
  });
  const liquidation_leverage_data: [number, number, number][] = [];
  for (let i = 0; i < FIXTURE_CANDLES; i += 1) {
    liquidation_leverage_data.push([i, 10, 3_000_000]); // 79,000: below price all the way
    liquidation_leverage_data.push([i, 30, 1_000_000]); // 81,000: above price all the way
    if (i <= 40) liquidation_leverage_data.push([i, 25, 2_000_000]); // 80,500: gone after candle 40
  }
  return { y_axis, liquidation_leverage_data, price_candlesticks, update_time: (t0 + FIXTURE_CANDLES * FIXTURE_CANDLE_SEC) * 1000 };
}
