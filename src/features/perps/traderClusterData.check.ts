// Self-check for the real trader clusters' arithmetic (traderClusterData.ts):
// what is read out of the venue's public answers, how prices are gathered
// into clusters, which are offered for a market, and how they are placed on
// a chart that draws another network's prices. Pure: no request is made.
//   npx tsx src/features/perps/traderClusterData.check.ts
import {
  CLUSTER_BAND,
  clusterLevels,
  marksFromMeta,
  parseClusterCoin,
  parseLeaderboardHead,
  placeTraderClusters,
  positionsFromState,
  STOP_TRADERS,
  stopCandidates,
  stopsFromOrders,
  traderClustersFor,
  TRADERS,
  type TraderPosition,
} from "./traderClusterData";

let failed = 0;
const eq = (name: string, got: unknown, want: unknown) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) failed++;
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${ok ? "" : ` — got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`}`);
};
const A = "0x" + "a".repeat(40);
const B = "0x" + "b".repeat(40);
const C = "0x" + "c".repeat(40);
const D = "0x" + "d".repeat(40);
const round = (n: number) => Math.round(n * 100) / 100;

// ── The budget ─────────────────────────────────────────────────────────────
eq("a hundred traders and ten order lists: 420 of the venue's weight a read", 20 + TRADERS * 2 + STOP_TRADERS * 20, 420);

// ── The leaderboard's head ───────────────────────────────────────────────
const head =
  '{\n  "leaderboardRows": [\n    {\n      "ethAddress": "' + A + '",\n      "accountValue": "1.0",\n      "displayName": null\n    },\n' +
  '    {\n      "ethAddress": "' + B.toUpperCase().replace("0X", "0x") + '",\n      "accountValue": "2.0"\n    },\n' +
  '    {\n      "ethAddress": "' + A + '",\n      "accountValue": "3.0"\n    },\n' +
  '    {\n      "ethAddress": "' + C + '",\n      "accountVal';
eq("every complete row's address, in the file's order, lower case, once each; the cut row too when its address is whole", parseLeaderboardHead(head), [A, B, C]);
eq("no more than asked for", parseLeaderboardHead(head, 2), [A, B]);
eq("not the file at all: none", [parseLeaderboardHead("<html>"), parseLeaderboardHead("")], [[], []]);

// ── The real market's prices ─────────────────────────────────────────────
eq(
  "the market list and its contexts, matched by place",
  marksFromMeta([{ universe: [{ name: "BTC" }, { name: "ETH" }, { name: "OLD" }] }, [{ markPx: "47000.5" }, { markPx: "1460" }, { markPx: "0" }]]),
  { BTC: 47000.5, ETH: 1460 }
);
eq("anything else: none", [marksFromMeta(null), marksFromMeta([]), marksFromMeta([{}, {}])], [{}, {}, {}]);

// ── One trader's positions ───────────────────────────────────────────────
const state = {
  assetPositions: [
    { type: "oneWay", position: { coin: "BTC", szi: "-7.5", entryPx: "47010.1", positionValue: "352575.75", liquidationPx: "88236.65" } },
    { type: "oneWay", position: { coin: "ETH", szi: "100", entryPx: "1450", positionValue: "146000", liquidationPx: null } },
    { type: "oneWay", position: { coin: "SOL", szi: "0", entryPx: "60", positionValue: "0" } },
    { position: { coin: 5 } },
    null,
  ],
};
eq("a short and a long are read alike; a liquidation price only where the venue gives one; an empty or malformed row is left out", positionsFromState(A, state), [
  { trader: A, coin: "BTC", entry: 47010.1, usd: 352575.75, liq: 88236.65, size: 7.5 },
  { trader: A, coin: "ETH", entry: 1450, usd: 146000, liq: null, size: 100 },
]);
eq("not an address, or not an account state: none", [positionsFromState("0x12", state), positionsFromState(A, null), positionsFromState(A, { assetPositions: 3 })], [[], [], []]);

// ── One trader's stop orders ─────────────────────────────────────────────
const positions: TraderPosition[] = positionsFromState(A, state);
const orders = [
  { coin: "BTC", isTrigger: true, reduceOnly: true, orderType: "Stop Market", triggerPx: "48000", sz: "2.5", origSz: "2.5" },
  { coin: "ETH", isTrigger: true, reduceOnly: true, orderType: "Stop Limit", triggerPx: "1400", sz: "0.0", origSz: "0.0", isPositionTpsl: true },
  { coin: "BTC", isTrigger: true, reduceOnly: true, orderType: "Take Profit Market", triggerPx: "44000", sz: "2.5" },
  { coin: "BTC", isTrigger: false, reduceOnly: false, orderType: "Limit", triggerPx: "0.0", sz: "1" },
  { coin: "BTC", isTrigger: true, reduceOnly: false, orderType: "Stop Market", triggerPx: "50000", sz: "1" },
  { coin: "DOGE", isTrigger: true, reduceOnly: true, orderType: "Stop Market", triggerPx: "0.2", sz: "0.0" },
];
eq("stops that only reduce: its own size, or the whole position's; never a take profit, a resting order, a stop that opens, or a stop with no size to give", stopsFromOrders(A, orders, positions), [
  { trader: A, coin: "BTC", price: 48000, usd: 120000 },
  { trader: A, coin: "ETH", price: 1400, usd: 140000 },
]);
eq("not a list: none", stopsFromOrders(A, { error: "x" }, positions), []);

// ── Which traders are asked for their stops ──────────────────────────────
const pos = (trader: string, coin: string, usd: number): TraderPosition => ({ trader, coin, entry: 1, usd, liq: null, size: 1 });
eq(
  "the fewest markets first, the larger account among equals",
  stopCandidates([pos(A, "BTC", 5), pos(A, "ETH", 5), pos(A, "SOL", 5), pos(B, "BTC", 1), pos(C, "BTC", 9), pos(D, "BTC", 3), pos(D, "ETH", 3)], 3),
  [C, B, D]
);

// ── Prices gathered into clusters ────────────────────────────────────────
const levels = clusterLevels([
  { trader: A, price: 47_010, usd: 300_000 },
  { trader: B, price: 47_070, usd: 100_000 },
  { trader: A, price: 47_100, usd: 100_000 },
  { trader: C, price: 47_500, usd: 50_000 },
  { trader: D, price: 0, usd: 9 },
]);
eq("prices within 0.3% of the cluster's lowest are one cluster; its traders are counted once each", [CLUSTER_BAND, levels.map((l) => [round(l.price), l.traders, l.usd])], [0.003, [[47040, 2, 500_000], [47500, 1, 50_000]]]);
eq("nothing in: nothing out", clusterLevels([]), []);

// ── A market's clusters ──────────────────────────────────────────────────
const book = {
  positions: [
    { trader: A, coin: "BTC", entry: 47_010, usd: 300_000, liq: 52_000, size: 6 },
    { trader: B, coin: "BTC", entry: 47_070, usd: 100_000, liq: 90_000, size: 2 },
    { trader: C, coin: "BTC", entry: 44_260, usd: 33_000_000, liq: 41_000, size: 700 },
    { trader: D, coin: "BTC", entry: 30_000, usd: 9_000_000, liq: null, size: 300 },
    { trader: D, coin: "ETH", entry: 1_450, usd: 146_000, liq: null, size: 100 },
  ],
  stops: [
    { trader: A, coin: "BTC", price: 48_000, usd: 120_000 },
    { trader: B, coin: "BTC", price: 48_050, usd: 60_000 },
    { trader: D, coin: "ETH", price: 1_400, usd: 140_000 },
  ],
};
eq(
  "entries, stops and liquidation prices near the price, highest first; the cluster with more traders before the larger one; what is far from the price is left out",
  traderClustersFor("BTC", book, 47_000).map((c) => [c.kind, round(c.price), c.traders, c.usd]),
  [
    ["liq", 52_000, 1, 300_000],
    ["sl", 48_016.67, 2, 180_000],
    ["entry", 47_025, 2, 400_000],
    ["entry", 44_260, 1, 33_000_000],
    ["liq", 41_000, 1, 33_000_000],
  ]
);
eq("another market's are its own", traderClustersFor("ETH", book, 1_460).map((c) => [c.kind, c.price]), [["entry", 1_450], ["sl", 1_400]]);
eq("a market nobody holds, or with no price: none", [traderClustersFor("SOL", book, 60), traderClustersFor("BTC", book, 0)], [[], []]);

// ── Placed on a chart that draws another network's prices ────────────────
const real = traderClustersFor("BTC", book, 47_000);
eq("every price by the ratio of the two prices; counts and sizes untouched", placeTraderClusters(real, 47_000, 47_470).slice(1, 3).map((c) => [c.kind, round(c.price), c.traders, c.usd]), [
  ["sl", 48_496.83, 2, 180_000],
  ["entry", 47_495.25, 2, 400_000],
]);
eq("the same prices on a chart that draws the real market", placeTraderClusters(real, 47_000, 47_000), real);
eq("a missing price: nothing, never a guess", [placeTraderClusters(real, 0, 47_000), placeTraderClusters(real, 47_000, Number.NaN)], [[], []]);

// ── The route's one parameter ────────────────────────────────────────────
eq("a main-venue market's name", [parseClusterCoin("BTC"), parseClusterCoin("kPEPE"), parseClusterCoin("1000BONK")], ["BTC", "kPEPE", "1000BONK"]);
eq("anything else is refused", [parseClusterCoin(null), parseClusterCoin(""), parseClusterCoin("xyz:NVDA"), parseClusterCoin("BTC&x=1"), parseClusterCoin("A".repeat(17))], [null, null, null, null, null]);

console.log(failed ? `\n${failed} FAILED` : "\nall pass");
process.exitCode = failed ? 1 : 0;
