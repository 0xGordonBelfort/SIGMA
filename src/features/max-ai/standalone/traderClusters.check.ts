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
  railRoom,
  railRows,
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
    { index: 0, usd: 15, low: 995.1, high: 997.6 },
    { index: 1, usd: 7, low: 995, high: 995 },
    { index: 60, usd: 3, low: 700, high: 700 },
  ]
);
eq("no levels, no height, or a chart with no scale yet: no rows", [railRows(null, yOf, 550), railRows([{ price: 990, usd: 1 }], yOf, 0), railRows([{ price: 990, usd: 1 }], () => null, 550)], [[], [], []]);
eq("a bar is as long as its row is large beside the largest, in whole pixels", [railBarWidth(100, 100), railBarWidth(50, 100), railBarWidth(33, 100), railBarWidth(0.5, 100), railBarWidth(0, 100), railBarWidth(5, 0)], [140, 70, 46, 0, 0, 0]);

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
