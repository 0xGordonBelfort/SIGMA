// Runnable self-check for the chart's Liquidations helpers:
//   npx tsx src/features/max-ai/standalone/liquidationChart.check.ts
//
// Every figure is made up for the check; nothing here touches the network and
// none of its numbers reach the UI.
import assert from "node:assert/strict";
import { LIQ_EXCHANGES, type HeatCluster, type LiqExchange } from "../core/analysisTypes";
import { clusterHeatLevels, type HeatLevel } from "../core/liquidationHeat";
import {
  chooseChartClusters,
  compactSize,
  compactUsd,
  cycleExchange,
  exactSize,
  exactUsd,
  holdChartMark,
  CHART_MARK_DRIFT,
  liquidationLabelText,
  rescaleClustersToChart,
  heatColor,
  HEAT_STOPS,
  HEAT_GRADIENT,
  hoveredLiquidationBand,
  heatGridFits,
  heatGridRects,
  MIN_GRID_PX,
  placeHeatGrid,
  CELL_MAX_OPACITY,
  CELL_MIN_OPACITY,
  type LiqHoverBox,
  type LiqHoverRow,
} from "./liquidationChart";
import { parseStoredLabelsPinned, LIQ_LABELS_PINNED_STORAGE_KEY } from "./liquidationLabelPin";
import { liquidationBands, liquidationQuotedRange } from "./LiquidationUnderlay";
import { timeSpanFromBars } from "../adapters/timeSpan";

let passed = 0;
function check(name: string, fn: () => void) {
  fn();
  passed += 1;
  console.log(`ok  ${name}`);
}

const cluster = (over: Partial<HeatCluster> & Pick<HeatCluster, "side" | "price" | "low" | "high">): HeatCluster => ({
  id: `${over.side}:0`,
  usd: 1_000,
  startCol: 0,
  endCol: 47,
  standing: true,
  distancePct: 0,
  ...over,
});

/** A CoinGlass-like map on real-market prices around an 80,000 mark. */
const REAL_MARK = 80_000;
function realClusters() {
  const levels: HeatLevel[] = [];
  // Separate groups each side (a run of touching bands is ONE cluster), the
  // first hugging the mark so its band is clipped AT the mark.
  [0.00001, 0.02, 0.045, 0.08].forEach((d, i) => {
    levels.push({ side: "long", price: REAL_MARK * (1 - d), usd: 5_000 - i * 700, startCol: 0, endCol: 47, standing: true, row: i });
    levels.push({ side: "short", price: REAL_MARK * (1 + d), usd: 4_800 - i * 650, startCol: 0, endCol: 47, standing: true, row: 10 + i });
  });
  // One swept group, drawn as nothing by the chart but kept by the rescale.
  levels.push({ side: "short", price: REAL_MARK * 0.97, usd: 3_000, startCol: 3, endCol: 9, standing: false, row: 50 });
  return clusterHeatLevels(levels, REAL_MARK);
}

check("rescale: same percent distance from the mark; sizes untouched", () => {
  const src = realClusters();
  assert.ok(src.length >= 8, `fixture has ${src.length} clusters`);
  assert.ok(src.some((c) => c.standing && c.side === "long" && c.high === REAL_MARK), "one band is clipped at the mark");
  assert.ok(src.some((c) => !c.standing));
  for (const chartMark of [40_000, 35.123, 0.000812, 80_000, 123_456.7]) {
    const out = rescaleClustersToChart(src, REAL_MARK, chartMark);
    assert.ok(out);
    assert.equal(out.length, src.length);
    const k = chartMark / REAL_MARK;
    out.forEach((c, i) => {
      const s = src[i];
      assert.equal(c.id, s.id);
      assert.equal(c.side, s.side);
      assert.equal(c.usd, s.usd, "the size is never rescaled");
      assert.equal(c.longUsd, s.longUsd);
      assert.equal(c.shortUsd, s.shortUsd);
      const near = (a: number, b: number) => Math.abs(a - b) <= Math.abs(b) * 1e-9;
      assert.ok(near(c.price, s.price * k) || c.standing, "a price is scaled by the marks");
      assert.ok(near(c.distancePct, ((c.price - chartMark) / chartMark) * 100));
      assert.ok(Math.abs(c.distancePct - s.distancePct) < 1e-6, "percent distance from the mark is kept");
    });
  }
});

check("rescale: sides are preserved — a long band never above the chart mark, a short never below", () => {
  const src = realClusters();
  // Marks whose ratio leaves floating-point dust on the clipped edges.
  for (const [real, chart] of [
    [REAL_MARK, 3],
    [REAL_MARK, 7],
    [REAL_MARK, 0.1 + 0.2],
    [REAL_MARK, 31_337.31337],
  ] as const) {
    const out = rescaleClustersToChart(src, real, chart)!;
    for (const c of out.filter((x) => x.standing)) {
      if (c.side === "long") {
        assert.ok(c.high <= chart, `long high ${c.high} above mark ${chart}`);
        assert.ok(c.price <= chart && c.low <= c.price);
      } else {
        assert.ok(c.low >= chart, `short low ${c.low} below mark ${chart}`);
        assert.ok(c.price >= chart && c.high >= c.price);
      }
    }
  }
  // A standing cluster that arrives on the wrong side is dropped, never drawn.
  const wrong = [
    cluster({ side: "long", price: 81_000, low: 80_500, high: 81_500 }),
    cluster({ side: "short", price: 79_000, low: 78_500, high: 79_500 }),
    cluster({ side: "long", price: 79_000, low: 78_500, high: 79_500 }),
  ];
  const kept = rescaleClustersToChart(wrong, REAL_MARK, 40_000)!;
  assert.equal(kept.length, 1);
  assert.equal(kept[0].side, "long");
  assert.equal(kept[0].high, 39_750);
  // A long band straddling the mark is cut back to it.
  const straddle = rescaleClustersToChart([cluster({ side: "long", price: 79_900, low: 79_500, high: 80_300 })], REAL_MARK, 40_000)!;
  assert.equal(straddle[0].high, 40_000);
  // A swept cluster is moved, not clipped.
  const swept = rescaleClustersToChart([cluster({ side: "short", price: 79_000, low: 78_500, high: 79_500, standing: false })], REAL_MARK, 40_000)!;
  assert.deepEqual([swept[0].low, swept[0].high], [39_250, 39_750]);
});

check("rescale: no mark, no guess — null; a bad row is skipped", () => {
  const src = realClusters();
  for (const [real, chart] of [
    [0, 40_000],
    [REAL_MARK, 0],
    [-1, 40_000],
    [NaN, 40_000],
    [REAL_MARK, Infinity],
  ]) {
    assert.equal(rescaleClustersToChart(src, real, chart), null);
  }
  assert.equal(rescaleClustersToChart(null, REAL_MARK, 40_000), null);
  const bad = [cluster({ side: "long", price: NaN, low: 1, high: 2 }), cluster({ side: "long", price: 79_000, low: 78_500, high: 79_500 })];
  assert.equal(rescaleClustersToChart(bad, REAL_MARK, 40_000)!.length, 1);
});

check("choice: CoinGlass's clusters on the chart's axis when it answers, intensity, not estimated", () => {
  const estimate = [cluster({ side: "long", price: 39_000, low: 38_900, high: 39_100, usd: 5e6 })];
  const outside = { clusters: realClusters(), markPx: REAL_MARK, network: "mainnet" as const };
  const r = chooseChartClusters({ outside, chartNetwork: "testnet", chartMark: 40_000, estimate });
  assert.equal(r.outside, true);
  assert.equal(r.unit, "intensity");
  assert.ok(r.clusters && r.clusters !== estimate);
  assert.ok(r.clusters.every((c) => !c.standing || (c.side === "long" ? c.high <= 40_000 : c.low >= 40_000)));
  assert.ok(r.clusters.every((c) => c.price < 50_000), "on the chart's prices, not the real market's");
  // Same network: drawn as they are.
  const same = chooseChartClusters({ outside: { ...outside, network: "testnet" }, chartNetwork: "testnet", chartMark: 40_000, estimate });
  assert.equal(same.clusters, outside.clusters);
});

check("choice: falls back to the estimate — no outside map, no mark, nothing standing", () => {
  const estimate = [cluster({ side: "long", price: 39_000, low: 38_900, high: 39_100, usd: 5e6 })];
  const outside = { clusters: realClusters(), markPx: REAL_MARK, network: "mainnet" as const };
  const fellBack = (r: ReturnType<typeof chooseChartClusters>) => {
    assert.equal(r.outside, false);
    assert.equal(r.unit, "usd");
    assert.equal(r.clusters, estimate);
  };
  fellBack(chooseChartClusters({ outside: null, chartNetwork: "testnet", chartMark: 40_000, estimate }));
  fellBack(chooseChartClusters({ outside, chartNetwork: "testnet", chartMark: NaN, estimate }));
  fellBack(chooseChartClusters({ outside: { ...outside, markPx: 0 }, chartNetwork: "testnet", chartMark: 40_000, estimate }));
  fellBack(
    chooseChartClusters({
      outside: { ...outside, clusters: outside.clusters.map((c) => ({ ...c, standing: false })) },
      chartNetwork: "testnet",
      chartMark: 40_000,
      estimate,
    })
  );
  const none = chooseChartClusters({ outside: null, chartNetwork: "testnet", chartMark: 40_000, estimate: undefined });
  assert.equal(none.clusters, null);
});

check("labels: '$' for dollars only, never 'est.'; intensity has no currency sign", () => {
  assert.equal(liquidationLabelText(774_000, "long"), "$774K longs");
  assert.equal(liquidationLabelText(774_000, "long", "usd"), "$774K longs");
  assert.equal(liquidationLabelText(774_000, "long", "intensity"), "774K longs");
  assert.equal(liquidationLabelText(1_234_567, "short", "intensity"), "1.2M shorts");
  assert.equal(liquidationLabelText(12.4, "short", "intensity"), "12 shorts");
  assert.equal(compactSize(999_500, "intensity"), "1.0M");
  assert.equal(compactSize(-1, "intensity"), "—");
  assert.equal(exactSize(1_234_567.4, "intensity"), "1,234,567");
  assert.equal(exactSize(1_234_567.4, "usd"), "$1,234,567");
  assert.equal(exactSize(null, "intensity"), "—");
  for (const v of [0, 1, 999, 999.5, 12_345, 999_499, 1e9, 3.4e12]) {
    assert.ok(!compactSize(v, "intensity").includes("$"));
    assert.ok(!exactSize(v, "intensity").includes("$"));
    assert.equal(compactSize(v, "usd"), compactUsd(v));
    assert.equal(exactSize(v, "usd"), exactUsd(v));
  }
});

check("a placed band is QUOTED at its source's own edges, never the rescaled ones", () => {
  // CoinGlass: a long cluster at $94,000–$95,000 against a real mark of
  // $96,000, drawn on a test-network chart whose mark is $60,000.
  const src = [cluster({ side: "long", price: 94_500, low: 94_000, high: 95_000 })];
  const placed = rescaleClustersToChart(src, 96_000, 60_000);
  assert.ok(placed && placed.length === 1);
  assert.equal(placed[0].low, 58_750, "drawn on the chart's axis");
  assert.equal(placed[0].quoteLow, 94_000);
  assert.equal(placed[0].quoteHigh, 95_000);
  const [band] = liquidationBands(placed);
  assert.equal(band.low, 58_750);
  assert.equal(band.quoteLow, 94_000);
  assert.equal(liquidationQuotedRange(band), "$94,000 – $95,000", "the figure printed beside CoinGlass's name is CoinGlass's");
  // The estimate (no quoted edges) is quoted where it is drawn.
  const [est] = liquidationBands([cluster({ side: "long", price: 59_000, low: 58_800, high: 59_200 })]);
  assert.equal(liquidationQuotedRange(est), "$58,800 – $59,200");
  // A moved chart mark re-places the band but keeps its id (an open popover stays).
  const moved = liquidationBands(rescaleClustersToChart(src, 96_000, 60_123));
  assert.notEqual(moved[0].low, band.low);
  assert.equal(moved[0].id, band.id);
});

check("the fallback chart mark is held until it drifts past the estimate's own threshold", () => {
  assert.equal(CHART_MARK_DRIFT, 0.0005);
  assert.equal(holdChartMark(60_000, 60_020), 60_000, "a poll's wobble keeps the held mark");
  assert.equal(holdChartMark(60_000, 60_040), 60_040, "past 0.05% it follows");
  assert.equal(holdChartMark(60_000, 59_960), 59_960);
  assert.equal(holdChartMark(0, 60_000), 60_000, "nothing held yet");
  assert.equal(holdChartMark(Number.NaN, 60_000), 60_000);
  assert.equal(holdChartMark(60_000, 0), 60_000, "a live mark that is not a price keeps the held one");
  assert.equal(holdChartMark(60_000, Number.NaN), 60_000);
});

check("heat ramp: blue to yellow-green, brighter for more leverage, never the candles' green or red", () => {
  assert.equal(heatColor(0), "rgb(30, 42, 120)");
  assert.equal(heatColor(1), "rgb(206, 222, 90)");
  assert.equal(heatColor(-3), heatColor(0));
  assert.equal(heatColor(7), heatColor(1));
  assert.equal(heatColor(Number.NaN), heatColor(0));
  const lum = (c: string) => {
    const [r, g, b] = c.match(/\d+/g)!.map(Number);
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  for (let i = 0; i < 100; i += 1) assert.ok(lum(heatColor((i + 1) / 100)) >= lum(heatColor(i / 100)), `brighter at ${i + 1}%`);
  for (let i = 0; i <= 100; i += 1) {
    const [r, g, b] = heatColor(i / 100).match(/\d+/g)!.map(Number);
    assert.ok(!(r > 200 && g < 140 && b < 160), "never the candles' red");
    assert.ok(!(g > 180 && r < 120 && b < 150), "never the candles' green");
  }
  assert.ok(HEAT_GRADIENT.startsWith("linear-gradient(90deg, rgb(30, 42, 120)"));
  assert.equal(HEAT_STOPS.length, 4);
});

check("bands: heat 0..1 by size, the largest brightest; one cluster is full heat", () => {
  const mk = (usd: number, low: number): HeatCluster =>
    ({ side: "long", low, high: low + 10, usd, standing: true }) as unknown as HeatCluster;
  const bands = liquidationBands([mk(100, 1_000), mk(300, 2_000), mk(200, 3_000)]);
  assert.deepEqual(bands.map((b) => b.heat), [0, 1, 0.5]);
  assert.ok(bands[1].opacity > bands[2].opacity && bands[2].opacity > bands[0].opacity);
  assert.equal(liquidationBands([mk(5, 1_000)])[0].heat, 1);
});

check("exchange cycler: every exchange once, in the picker's order, wrapping both ways", () => {
  const ids = LIQ_EXCHANGES.map((e) => e.id);
  assert.deepEqual(ids, ["all", "binance", "okx", "bybit", "kraken", "hyperliquid"]);
  let at: LiqExchange = "all";
  const seen: LiqExchange[] = [];
  for (let i = 0; i < ids.length; i += 1) {
    seen.push(at);
    at = cycleExchange(at, 1);
  }
  assert.deepEqual(seen, ids, "forward from All visits each once");
  assert.equal(at, "all", "and wraps back to All");
  for (const id of ids) assert.equal(cycleExchange(cycleExchange(id, 1), -1), id, `back undoes forward from ${id}`);
  assert.equal(cycleExchange("all", -1), "hyperliquid");
  assert.equal(cycleExchange("bogus" as LiqExchange, 1), "binance", "an unknown choice starts from All");
});

// ── Hover-only labels ──────────────────────────────────────────────────────
const plot = { width: 600, height: 400 };
const hoverRows: LiqHoverRow[] = [
  { id: "a", top: 100, bottom: 120, size: 50 },
  { id: "b", top: 110, bottom: 160, size: 80 }, // overlaps a, larger
  { id: "c", top: 200, bottom: 203, size: 10 }, // thin
  { id: "d", top: 300, bottom: 340, size: 80 }, // same size as e, wider
  { id: "e", top: 320, bottom: 330, size: 80 },
];
const hoverBoxes: LiqHoverBox[] = [
  { id: "a", x: 8, y: 99, w: 70, h: 14 }, // nudged a px above its band
  { id: "c", x: 0, y: 197, w: 6, h: 8 }, // a strip taller than its band
];
const hov = (x: number, y: number, current: string | null = null) =>
  hoveredLiquidationBand({ rows: hoverRows, boxes: hoverBoxes, x, y, current, ...plot });

check("hover: a band's rows show that band; the gap between bands shows none", () => {
  assert.equal(hov(300, 105), "a");
  assert.equal(hov(300, 150), "b");
  assert.equal(hov(300, 180), null, "gap");
  assert.equal(hov(300, 201), "c");
  assert.equal(hov(300, 250), null, "gap");
});

check("hover: overlapping bands show the larger, then the tighter on a tie", () => {
  assert.equal(hov(300, 115), "b", "a and b overlap: b is larger");
  assert.equal(hov(300, 325), "e", "d and e the same size: e is tighter");
  assert.equal(hov(300, 305), "d");
});

check("hover: edges are top-inclusive, bottom-exclusive; off the plot is none", () => {
  assert.equal(hov(300, 100), "a");
  assert.equal(hov(300, 99.9), null);
  assert.equal(hov(300, 160), null, "b's bottom row is not b");
  assert.equal(hov(300, 159.5), "b");
  assert.equal(hov(-1, 105), null, "left of the plot");
  assert.equal(hov(600, 105), null, "on the price scale");
  assert.equal(hov(300, 400), null, "under the plot");
  assert.equal(hov(Number.NaN, 105), null);
  assert.equal(
    hoveredLiquidationBand({ rows: [], boxes: [], x: 10, y: 10, ...plot }),
    null,
    "no bands: none"
  );
});

check("hover: the shown label's own box keeps it, even over another band's rows", () => {
  // y 112 is a's row and b's (b wins on rows), but the pointer is on a's
  // label while a is the one shown: a stays, so it can be pressed.
  assert.equal(hov(20, 112), "b", "not yet shown: rows decide");
  assert.equal(hov(20, 112, "a"), "a", "shown: its box keeps it");
  assert.equal(hov(200, 112, "a"), "b", "outside its box: rows decide again");
});

check("hover: a label or strip box outside every band's rows still reaches its band", () => {
  assert.equal(hov(20, 99.5), "a", "a's nudged label, above a's rows");
  assert.equal(hov(3, 198), "c", "c's strip, above c's 3px rows");
  assert.equal(hov(20, 198), null, "beside the strip, in no band");
});

check("pinned flag: only the stored \"1\" is pinned; the default is hover-only", () => {
  assert.equal(LIQ_LABELS_PINNED_STORAGE_KEY, "sigma:chart:liq-labels-pinned:v1");
  assert.equal(parseStoredLabelsPinned("1"), true);
  for (const raw of [null, undefined, "", "0", "true", "{}", " 1"]) assert.equal(parseStoredLabelsPinned(raw), false, String(raw));
});


// ── The outside map across time ──────────────────────────────────────────
/** Bars every 3600 s from T, centres 10 px apart starting at x = 5 (so bar i
 *  covers x ∈ [10i, 10i + 10)). */
const T = 1_800_000_000;
const barTimes = Array.from({ length: 10 }, (_, i) => T + i * 3_600);
const centre = (t: number) => {
  const i = barTimes.indexOf(t);
  return i < 0 ? null : 5 + i * 10;
};

check("time span: instants between bar times are interpolated; nothing outside the chart's own time", () => {
  const span = timeSpanFromBars(barTimes, centre)!;
  assert.ok(span);
  assert.equal(span.from, T);
  assert.equal(span.to, T + 10 * 3_600, "the last bar ends one bar after it opens");
  assert.equal(span.toX(T), 0, "a bar's open is its left edge");
  assert.equal(span.toX(T + 1_800), 5, "half a bar in is its centre");
  assert.equal(span.toX(T + 3 * 3_600 + 900), 32.5);
  assert.equal(span.toX(T + 10 * 3_600), 100, "the end of the last bar");
  assert.equal(span.toX(T - 1), null, "before the first bar: no time invented");
  assert.equal(span.toX(T + 10 * 3_600 + 1), null, "after the last bar's end: none");
  assert.equal(timeSpanFromBars([T], centre), null, "one bar has no spacing");
  assert.equal(timeSpanFromBars([], centre), null);
  // A bar the chart cannot place gives no x, never a guess.
  const holes = timeSpanFromBars(barTimes, (t) => (t === barTimes[4] ? null : centre(t)))!;
  assert.equal(holes.toX(T + 4 * 3_600 + 10), null);
});

/** A 3-column × 2-row grid on real-market prices around 80,000, columns of
 *  two hours from T + 2 h, the newest ending at T + 8 h. */
const gridSrc = () => ({
  times: [T + 2 * 3_600, T + 4 * 3_600, T + 6 * 3_600],
  timeEnd: T + 8 * 3_600,
  prices: [79_000, 81_000],
  rowStep: 2_000,
  // row 0: 0, 5, 10 ; row 1: 20, 0, 0
  cells: [0, 5, 10, 20, 0, 0],
  maxUsd: 20,
});

check("grid: placed on the chart's axis by the marks, refused when it is not a grid", () => {
  const g = placeHeatGrid(gridSrc(), 80_000, 40_000, false)!;
  assert.ok(g);
  assert.deepEqual(g.prices, [39_500, 40_500], "the same percent from the mark, on the chart's prices");
  assert.equal(g.rowStep, 1_000);
  assert.equal(g.max, 20);
  assert.deepEqual(g.times, gridSrc().times, "times are real time on both networks: untouched");
  const same = placeHeatGrid(gridSrc(), 80_000, NaN, true)!;
  assert.deepEqual(same.prices, [79_000, 81_000], "same network: as sent");
  const bad: Record<string, unknown>[] = [
    { timeEnd: undefined },
    { timeEnd: T + 6 * 3_600 },
    { times: [T + 4 * 3_600, T + 2 * 3_600, T + 6 * 3_600] },
    { cells: [1, 2, 3] },
    { cells: [0, 5, 10, 20, -1, 0] },
    { maxUsd: 0 },
    { rowStep: 0 },
    { prices: [79_000, NaN] },
  ];
  for (const over of bad) assert.equal(placeHeatGrid({ ...gridSrc(), ...over }, 80_000, 40_000, false), null, JSON.stringify(over));
  assert.equal(placeHeatGrid(gridSrc(), 0, 40_000, false), null, "no mark, no placement");
  assert.equal(placeHeatGrid(null, 80_000, 40_000, false), null);
});

check("grid: chooseChartClusters carries it with CoinGlass's clusters only; the estimate keeps bands", () => {
  const estimate = [cluster({ side: "long", price: 39_000, low: 38_900, high: 39_100, usd: 5e6 })];
  const outside = { clusters: realClusters(), markPx: REAL_MARK, network: "mainnet" as const, grid: { ...gridSrc() } };
  const r = chooseChartClusters({ outside, chartNetwork: "testnet", chartMark: 40_000, estimate });
  assert.equal(r.outside, true);
  assert.ok(r.grid, "the outside map's grid");
  const noGrid = chooseChartClusters({ outside: { ...outside, grid: undefined }, chartNetwork: "testnet", chartMark: 40_000, estimate });
  assert.equal(noGrid.outside, true);
  assert.equal(noGrid.grid, null, "an outside map without a grid is drawn as bands");
  const est = chooseChartClusters({ outside: null, chartNetwork: "testnet", chartMark: 40_000, estimate });
  assert.equal(est.grid, null, "Sigma's estimate: bands, exactly as before");
});

check("grid cells: each cell spans its column's time × its row's price, on the ramp, clipped to the chart", () => {
  const g = placeHeatGrid(gridSrc(), 80_000, 80_000, true)!;
  const span = timeSpanFromBars(barTimes, centre)!;
  // y: 1 px per 10 price units, 82,000 at y = 0.
  const priceToY = (p: number) => (82_000 - p) / 10;
  const rects = heatGridRects(g, span, priceToY, 100, 400);
  assert.equal(rects.length, 3, "zero cells are not painted");
  const at = (x: number, y: number) => rects.find((r) => r.x === x && r.y === y);
  // Row 0 (78,000–80,000) is y 200–400; row 1 (80,000–82,000) y 0–200.
  const a = at(40, 200)!; // row 0, col 1: T+4h..T+6h → x 40..60
  assert.ok(a && a.w === 20 && a.h === 200 && Math.abs(a.heat - 0.25) < 1e-9);
  const b = at(60, 200)!; // row 0, col 2: the newest, to T+8h → x 60..80
  assert.ok(b && b.w === 20 && Math.abs(b.heat - 0.5) < 1e-9);
  const c = at(20, 0)!; // row 1, col 0
  assert.ok(c && c.heat === 1 && c.opacity === CELL_MAX_OPACITY);
  assert.ok(rects.every((r) => r.opacity >= CELL_MIN_OPACITY && r.opacity <= CELL_MAX_OPACITY));
  // Brighter = more: the larger cell is further along the ramp.
  assert.ok(b.heat > a.heat && b.opacity > a.opacity);
  // Panned: the plot shows x 50..150 of the same chart (shifted by −50).
  const panned = timeSpanFromBars(barTimes, (t) => (centre(t) ?? NaN) - 50)!;
  const p = heatGridRects(g, panned, priceToY, 100, 400);
  assert.ok(p.every((r) => r.x >= 0 && r.x + r.w <= 100));
  assert.equal(p.find((r) => r.y === 0)?.x, undefined, "a column wholly left of the plot is not drawn");
  assert.ok(p.some((r) => r.x === 0 && r.w === 10), "a column cut by the plot's edge is clipped to it");
  // A grid older than the chart's first bar: only the part the chart has time for.
  const late = timeSpanFromBars(barTimes.slice(3), centre)!; // starts at T + 3h
  const l = heatGridRects(g, late, priceToY, 100, 400);
  const first = l.find((r) => r.y === 0);
  assert.ok(first && first.x === 30 && first.w === 10, "column 0 drawn from T + 3h, not from a time the chart lacks");
  // Off the visible prices: not drawn.
  assert.equal(heatGridRects(g, span, (pr) => (82_000 - pr) / 10 + 1_000, 100, 400).length, 0);
});

check("time span on a quiet market: the interval is the smallest bar gap; after the last bar, the chart's whitespace up to now", () => {
  // Hourly bars, but the last trade came 3 h after the one before it.
  const quiet = [...barTimes.slice(0, 9), T + 11 * 3_600];
  const qc = (t: number) => {
    const i = quiet.indexOf(t);
    return i < 0 ? null : 5 + i * 10;
  };
  const s = timeSpanFromBars(quiet, qc)!;
  assert.equal(s.to, T + 12 * 3_600, "the last bar lasts one interval (1 h), not the last gap (3 h)");
  assert.equal(s.toX(T + 11 * 3_600), 90, "the last bar's open is its left edge");
  assert.equal(s.toX(T + 11 * 3_600 + 1_800), 95, "half an interval in is its centre, not a sliver of a 3 h bar");
  assert.equal(s.toX(T + 12 * 3_600), 100);
  // The last trade was 40 min ago on a 5-minute chart; the map runs to now.
  const five = Array.from({ length: 10 }, (_, i) => T + i * 300);
  const fc = (t: number) => {
    const i = five.indexOf(t);
    return i < 0 ? null : 5 + i * 10;
  };
  const now = T + 9 * 300 + 40 * 60;
  const f = timeSpanFromBars(five, fc, now)!;
  assert.equal(f.to, now, "the span runs to now, not to the last bar's end");
  assert.equal(f.toX(now), 90 + 8 * 10, "now lands 8 intervals past the last bar's open, on the whitespace");
  assert.equal(f.toX(now + 1), null, "after now: nothing");
  assert.equal(timeSpanFromBars(five, fc, T)!.to, T + 10 * 300, "an earlier `until` never shortens the span");
  // The newest grid column, ending now, is painted on the whitespace.
  const g = placeHeatGrid(
    { times: [now - 20 * 60, now - 10 * 60], timeEnd: now, prices: [80_000], rowStep: 1_000, cells: [4, 8], maxUsd: 8 },
    80_000,
    80_000,
    true
  )!;
  const rects = heatGridRects(g, f, (p) => (82_000 - p) / 10, 400, 400);
  const newest = rects.find((r) => r.heat === 1);
  assert.ok(newest && newest.x === 150 && newest.w === 20, "the standing column is drawn where the chart puts its time");
  assert.equal(heatGridFits(g, f), true);
  assert.equal(timeSpanFromBars([T, T + 300, T + 300], fc), null, "times that do not ascend are not a time axis");
});

check("grid fit: cells only while the grid spans a real width of the chart's timeframe; else the bands", () => {
  const g = placeHeatGrid(gridSrc(), 80_000, 80_000, true)!;
  const span = timeSpanFromBars(barTimes, centre)!;
  // T+2h..T+8h on hourly bars 10 px wide: 60 px.
  assert.equal(heatGridFits(g, span), true);
  assert.equal(heatGridFits(g, span, 61), false);
  // A 1D chart: the same 6 h grid inside the last daily bar, 10 px wide → 2.5 px.
  const days = Array.from({ length: 10 }, (_, i) => T - 9 * 86_400 + i * 86_400);
  const dc = (t: number) => {
    const i = days.indexOf(t);
    return i < 0 ? null : 5 + i * 10;
  };
  const daily = timeSpanFromBars(days, dc, T + 8 * 3_600)!;
  assert.ok(MIN_GRID_PX > 10);
  assert.equal(heatGridFits(g, daily), false, "a day's map in one daily bar: the bands stay");
  // A weekly chart: every range but 1M fits inside one bar.
  const weeks = Array.from({ length: 10 }, (_, i) => T - 9 * 604_800 + i * 604_800);
  const wc = (t: number) => {
    const i = weeks.indexOf(t);
    return i < 0 ? null : 5 + i * 10;
  };
  assert.equal(heatGridFits(g, timeSpanFromBars(weeks, wc, T + 8 * 3_600)!), false);
  // The newest column the chart cannot place (it ends after the span): bands.
  assert.equal(heatGridFits({ ...g, timeEnd: T + 11 * 3_600 }, span), false);
  // Panned so the grid is off the plot: still the grid (measured on the axis).
  const panned = timeSpanFromBars(barTimes, (t) => (centre(t) ?? NaN) - 500)!;
  assert.equal(heatGridFits(g, panned), true);
});

console.log(`\n${passed} chart liquidation checks passed`);
