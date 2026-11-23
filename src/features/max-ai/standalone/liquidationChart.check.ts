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
  type LiqHoverBox,
  type LiqHoverRow,
} from "./liquidationChart";
import { parseStoredLabelsPinned, LIQ_LABELS_PINNED_STORAGE_KEY } from "./liquidationLabelPin";
import { liquidationBands, liquidationQuotedRange } from "./LiquidationUnderlay";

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

console.log(`\n${passed} chart liquidation checks passed`);
