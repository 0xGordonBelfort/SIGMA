// Self-check for the chart's trader clusters (traderClusters.ts: the tags'
// words and figures, which ones are drawn, where a tag sits), the gap rules
// beside the price axis (chartGap.ts) and the demo switch's sample
// (perps/traderClustersDemo.ts). Pure.
//   npx tsx src/features/max-ai/standalone/traderClusters.check.ts
import {
  drawnTraderClusters,
  spacedTraderClusters,
  TRADER_CLUSTER_RGB,
  traderClusterInView,
  traderClusterLabel,
  traderClusterUsd,
  traderTagRise,
  type TraderCluster,
} from "./traderClusters";
import {
  CHART_RIGHT_GAP_PX,
  halfCandleSlot,
  RAIL_BAR_MAX,
  RAIL_CANDLE_GAP,
  RAIL_ROWS,
  RAIL_STRIP_W,
  railBarWidth,
  railCumulative,
  railPriceRange,
  railRoom,
  railRowAt,
  railRowPrices,
  railRows,
  railRowSide,
  railRowUsd,
  rightGapBars,
} from "./chartGap";
import { demoTraderClusters } from "../../perps/traderClustersDemo";

let failed = 0;
const eq = (name: string, got: unknown, want: unknown) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) failed++;
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${ok ? "" : ` — got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`}`);
};
const c = (kind: TraderCluster["kind"], price: number, traders: number, usd: number): TraderCluster => ({ kind, price, traders, usd });

// ── The tag's words and figures ─────────────────────────────────────────────
eq("an entry cluster", traderClusterLabel(c("entry", 44_800, 13, 1_100_000)), "Entry · 13 traders · $1.1M");
eq("a stop cluster", traderClusterLabel(c("sl", 42_600, 3, 370_000)), "SL · 3 traders · $370K");
eq("a liquidation cluster", traderClusterLabel(c("liq", 40_800, 6, 420_000)), "Liq · 6 traders · $420K");
eq("one trader is singular", traderClusterLabel(c("entry", 100, 1, 2_000)), "Entry · 1 trader · $2K");
eq("a round million drops its decimal", traderClusterUsd(1_000_000), "$1M");
eq("millions keep one decimal", [1_700_000, 4_420_000, 4_700_000].map(traderClusterUsd), ["$1.7M", "$4.4M", "$4.7M"]);
eq("thousands are whole", [120_000, 750_000, 1_499].map(traderClusterUsd), ["$120K", "$750K", "$1K"]);
eq("just under a million rounds up to it, never $1000K", traderClusterUsd(999_600), "$1M");
eq("billions", traderClusterUsd(2_340_000_000), "$2.3B");
eq("under a thousand", traderClusterUsd(950), "$950");
eq("nothing sensible is $0", [0, -5, Number.NaN].map(traderClusterUsd), ["$0", "$0", "$0"]);
eq("the three colours are Pump.fun's", TRADER_CLUSTER_RGB, { entry: "44,182,247", sl: "255,41,73", liq: "252,134,54" });

// ── Which are drawn, and in what order ─────────────────────────────────────
eq(
  "highest price first; a cluster with no price, no trader or no size is left out",
  drawnTraderClusters([c("liq", 40_800, 6, 420_000), c("entry", 0, 5, 1), c("entry", 44_800, 13, 1_100_000), c("sl", 42_600, 0, 9), c("sl", 42_600, 3, 0)]).map((x) => x.price),
  [44_800, 40_800]
);
eq("nothing handed over: nothing drawn", [drawnTraderClusters(null), drawnTraderClusters(undefined), drawnTraderClusters([])], [[], [], []]);

// ── Where a tag sits ──────────────────────────────────────────────────────
eq("a tag sits 9px above its line", traderTagRise(200), 9);
eq("less near the plot's top, never above it", [traderTagRise(4), traderTagRise(0)], [4, 0]);
eq("a line on the plot is drawn", [traderClusterInView(0, 500), traderClusterInView(500, 500), traderClusterInView(250, null)], [true, true, true]);
eq("a line off it is not", [traderClusterInView(-1, 500), traderClusterInView(501, 500), traderClusterInView(null, 500), traderClusterInView(Number.NaN, 500)], [false, false, false, false]);

// ── Tags that would lie on one another ────────────────────────────────────
const at = (y: number, traders: number, usd: number) => ({ y, traders, usd });
eq(
  "a tag is 17px and keeps 2px of air: of two closer than 19px the cluster with more traders stays, top to bottom",
  spacedTraderClusters([at(100, 5, 4_800_000), at(112, 9, 8_900_000), at(150, 5, 16_700_000), at(168, 2, 99_000_000), at(169, 2, 1)]).map((c) => c.y),
  [112, 150, 169]
);
eq("with as many traders, the larger", spacedTraderClusters([at(100, 3, 1), at(110, 3, 2)]).map((c) => c.usd), [2]);
eq("19px apart: both", spacedTraderClusters([at(100, 1, 1), at(119, 1, 1)]).length, 2);

// ── The gap between the candles and the price axis ────────────────────────
const fittedGap = (bars: number, plot: number) => {
  const gap = rightGapBars(bars, plot);
  return Math.round((plot / (bars + gap)) * gap * 10) / 10;
};
eq("fitted, the newest candle stops 33px short of the axis", [CHART_RIGHT_GAP_PX, fittedGap(230, 702), fittedGap(720, 702), fittedGap(60, 400)], [33, 33, 33, 33]);
eq("no width yet: eleven bars", [rightGapBars(230, null), rightGapBars(230, 0), rightGapBars(0, 702)], [11, 11, 11]);

// ── A side band stops short of the candles ────────────────────────────────
// Five candles 10px apart, the newest at x = 660 on a 700px plot.
const candles = [
  { time: 1, low: 100, high: 104 },
  { time: 2, low: 103, high: 108 },
  { time: 3, low: 107, high: 112 },
  { time: 4, low: 110, high: 111 },
  { time: 5, low: 109, high: 110 },
];
const x = (t: number) => 620 + (t - 1) * 10;
eq("half a candle's slot", halfCandleSlot(candles, x), 5);
eq("a band at the newest candle's price: the room right of it, less half a slot and the gap", railRoom(candles, 109.5, 109.8, x, 700, 5), 700 - 660 - 5 - RAIL_CANDLE_GAP);
eq("a band only an older candle traded through: the room right of that one", railRoom(candles, 111.5, 112, x, 700, 5), 700 - 640 - 5 - RAIL_CANDLE_GAP);
eq("a band no candle traded through keeps its own length", railRoom(candles, 120, 121, x, 700, 5), null);
// 25px apart from 610: the newest candle is off the plot (710) and the one
// before it never traded there: the third (660) is the newest that did.
const panned = (t: number) => 610 + (t - 1) * 25;
eq("a candle right of the plot (the reader panned back) is not the one", railRoom(candles, 109.5, 109.8, panned, 700, 5), 700 - 660 - 5 - RAIL_CANDLE_GAP);
eq("a candle left of the plot does not shorten a band", railRoom(candles, 100, 101, (t) => x(t) - 700, 700, 5), null);
eq("never negative", railRoom(candles, 109.5, 109.8, (t) => x(t) + 38, 700, 5), 0);
eq("no candles: its own length", [railRoom(null, 1, 2, x, 700), railRoom([], 1, 2, x, 700)], [null, null]);

// ── The side bands' strip ────────────────────────────────────────────────
// A 550px plot: a row every 5px. Prices 1000 at the top, 1 less per px.
const yOf = (price: number) => 1000 - price;
eq("the mockup's strip: 150px wide, bars to 140px, 110 rows", [RAIL_STRIP_W, RAIL_BAR_MAX, RAIL_ROWS], [150, 140, 110]);
eq(
  "levels are gathered by the row the chart draws them in, top row first; what is off the plot, or has no size, is left out",
  railRows(
    [
      { price: 997.6, usd: 10 },
      { price: 995.1, usd: 5 },
      { price: 995, usd: 7 },
      { price: 700, usd: 3 },
      { price: 1001, usd: 99 },
      { price: 449, usd: 99 },
      { price: 800, usd: 0 },
    ],
    yOf,
    550
  ),
  [
    { index: 0, usd: 15, low: 995.1, high: 997.6, longUsd: 0, shortUsd: 0 },
    { index: 1, usd: 7, low: 995, high: 995, longUsd: 0, shortUsd: 0 },
    { index: 60, usd: 3, low: 700, high: 700, longUsd: 0, shortUsd: 0 },
  ]
);
eq("no levels, no height, or a chart with no scale yet: no rows", [railRows(null, yOf, 550), railRows([{ price: 990, usd: 1 }], yOf, 0), railRows([{ price: 990, usd: 1 }], () => null, 550)], [[], [], []]);
eq("a bar is as long as its row is large beside the largest, in whole pixels", [railBarWidth(100, 100), railBarWidth(50, 100), railBarWidth(33, 100), railBarWidth(0.5, 100), railBarWidth(0, 100), railBarWidth(5, 0)], [140, 70, 46, 0, 0, 0]);

// ── Pointing at a side band ──────────────────────────────────────────────
// The same plot, 700px wide: the strip is its last 150px. The price is at
// 900 (row 20): shorts' levels above it, longs' below, one row with both and
// one level that says no side.
const sided = railRows(
  [
    { price: 990, usd: 40, side: "short" },
    { price: 950, usd: 30, side: "short" },
    { price: 948, usd: 5, side: "short" },
    { price: 898, usd: 3, side: "long" },
    { price: 897, usd: 9, side: "short" },
    { price: 850, usd: 20, side: "long" },
    { price: 800, usd: 60, side: "long" },
    { price: 700, usd: 10, side: "long" },
    { price: 600, usd: 8 },
  ],
  yOf,
  550
);
const rowAt = (index: number) => sided.find((r) => r.index === index)!;
eq("each row keeps how much of it is each side's", sided.map((r) => [r.index, r.usd, r.longUsd, r.shortUsd]), [
  [2, 40, 0, 40],
  [10, 35, 0, 35],
  [20, 12, 3, 9],
  [30, 20, 20, 0],
  [40, 60, 60, 0],
  [60, 10, 10, 0],
  [80, 8, 0, 0],
]);
const over = (px: number, py: number, reach?: number) => railRowAt(sided, px, py, 700, 550, 150, RAIL_ROWS, reach)?.index ?? null;
eq("the band's row is the target across the whole strip, not the bar alone", [over(550, 52), over(625, 50), over(699, 54.9)], [10, 10, 10]);
eq("left of the strip, on the price axis, above or below the plot: nothing", [over(549, 52), over(700, 52), over(600, -1), over(600, 550)], [null, null, null, null]);
eq("a row with no level takes the band next to it", [over(600, 47), over(600, 57)], [10, 10]);
eq("but not one two rows away", [over(600, 44), over(600, 61)], [null, null]);
eq("with no reach, only the row the pointer is in", [over(600, 52, 0), over(600, 57, 0)], [10, null]);
const pair = railRows([{ price: 948, usd: 1 }, { price: 938, usd: 1 }], yOf, 550);
eq("between two bands, the nearer one; the upper one when as near", [railRowAt(pair, 600, 56, 700, 550, 150)?.index, railRowAt(pair, 600, 59, 700, 550, 150)?.index, railRowAt(pair, 600, 57.5, 700, 550, 150)?.index], [10, 12, 10]);
eq("no strip, no plot: nothing", [railRowAt(sided, 600, 52, 700, 0, 150), railRowAt(sided, 600, 52, 700, 550, 0), railRowAt([], 600, 52, 700, 550, 150)], [null, null, null]);

// What the card says of a band.
eq("whose levels a row holds: the side with more; none when no level says", [2, 20, 30, 80].map((i) => railRowSide(rowAt(i))), ["short", "short", "long", null]);
eq("its figure is its side's own; the whole row's when no level says a side", [10, 20, 30, 80].map((i) => railRowUsd(rowAt(i))), [35, 9, 20, 8]);
eq("cumulative longs: from the price down to the band, the band included", [30, 40, 60].map((i) => railCumulative(sided, rowAt(i), "long")), [23, 83, 93]);
eq("cumulative shorts: from the price up to the band, the band included", [20, 10, 2].map((i) => railCumulative(sided, rowAt(i), "short")), [9, 44, 84]);
// An inverted scale draws the prices the other way up: the same totals.
const inverted = railRows(
  [
    { price: 990, usd: 40, side: "short" },
    { price: 950, usd: 30, side: "short" },
    { price: 850, usd: 20, side: "long" },
    { price: 800, usd: 60, side: "long" },
  ],
  (price) => price - 500,
  550
);
eq("by price, not by row number: an inverted scale gives the same totals", [railCumulative(inverted, inverted.find((r) => r.low === 800)!, "long"), railCumulative(inverted, inverted.find((r) => r.low === 990)!, "short")], [80, 70]);
eq("the prices a row covers: what the chart puts at its two edges, low first", railRowPrices(rowAt(10), 550, (py) => 1000 - py), { low: 945, high: 950 });
eq("the same on an inverted scale", railRowPrices({ index: 10, low: 1, high: 2 }, 550, (py) => 500 + py), { low: 550, high: 555 });
eq("a chart that cannot say: the prices of the levels the row holds", [railRowPrices(rowAt(10), 550, null), railRowPrices(rowAt(10), 550, () => null), railRowPrices(rowAt(10), 0, (py) => 1000 - py)], [{ low: 948, high: 950 }, { low: 948, high: 950 }, { low: 948, high: 950 }]);

eq("the range as the card prints it: whole dollars from 1,000 up, cents below, four figures under a dollar", [railPriceRange(42_645.2, 42_688.4), railPriceRange(62.381, 62.462), railPriceRange(0.012341, 0.012352)], ["$42,645 – $42,688", "$62.38 – $62.46", "$0.01234 – $0.01235"]);
eq("a row so thin that both ends would read the same gets two more places", [railPriceRange(48_114.1, 48_114.4), railPriceRange(62.381, 62.384), railPriceRange(0.0123411, 0.0123419)], ["$48,114.10 – $48,114.40", "$62.3810 – $62.3840", "$0.0123411 – $0.0123419"]);
eq("one price is printed as it is, twice", railPriceRange(950, 950), "$950.00 – $950.00");

// ── The demo switch's sample ──────────────────────────────────────────────
eq("switch off: nothing", demoTraderClusters(false, 47_000), []);
eq("no price: nothing", [demoTraderClusters(true, null), demoTraderClusters(true, 0)], [[], []]);
const sample = demoTraderClusters(true, 47_000);
eq("switch on: two entries, a stop and a liquidation cluster", sample.map((s) => s.kind), ["entry", "entry", "sl", "liq"]);
eq("laid out round the price it was given, to five figures", sample.map((s) => s.price), [47_790, 46_610, 45_924, 45_144]);
eq("every one is drawn", drawnTraderClusters(sample).length, 4);
eq("its tags", drawnTraderClusters(sample).map(traderClusterLabel), ["Entry · 12 traders · $1.3M", "Entry · 58 traders · $940K", "SL · 4 traders · $310K", "Liq · 7 traders · $460K"]);
eq("a small-priced market keeps five figures too", demoTraderClusters(true, 0.012345).map((s) => s.price), [0.012552, 0.012243, 0.012062, 0.011857]);

console.log(failed ? `\n${failed} FAILED` : "\nall pass");
process.exitCode = failed ? 1 : 0;
