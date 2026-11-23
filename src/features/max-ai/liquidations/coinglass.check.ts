// Runnable self-check for the CoinGlass client and its mapping:
//   NODE_OPTIONS=--conditions=react-server npx tsx src/features/max-ai/liquidations/coinglass.check.ts
// (the condition is what lets `import "server-only"` load outside Next — the
// same switch package.json's verify:robinhood-nft uses).
//
// The heatmap fixtures are written from CoinGlass's DOCUMENTED response
// shapes (no Hobbyist key can be served one). The recorded-liquidation, ratio
// and refusal fixtures follow replies SEEN LIVE on the Hobbyist key
// (2026-11-23 UTC), figures rounded, never the replies themselves. It must never touch the
// network (global fetch is replaced before anything is called, and a request
// to any unexpected host or path fails the run), never read a real key (the
// one used is the literal placeholder below), and its numbers must never
// reach the UI.
import assert from "node:assert/strict";
import { LIQ_EXCHANGES } from "../core/analysisTypes";
import { liquidationRatio } from "../core/liquidationHeat";
import {
  CG_MAX_COLS,
  CG_MAX_ROWS,
  COINGLASS_CALLS_PER_MINUTE,
  COINGLASS_CACHE_TAG,
  PLAN_TTL_MS,
  MAX_CALLS_PER_MINUTE,
  COINGLASS_LIMIT_HEADER,
  COINGLASS_LIMIT_MAX,
  COINGLASS_LIMIT_MIN,
  maxCallsPerMinute,
  parsePlanLimit,
  planCallsPerMinute,
  UPSTREAM_CALLS_PER_ROUTE_CALL,
  setSharedCacheForCheck,
  type SharedCache,
  ESTIMATE_LABEL,
  REASON_BAD_REQUEST,
  REASON_NOT_CONNECTED,
  REASON_NO_ANSWER,
  REASON_NOT_IN_PLAN,
  REASON_BUDGET,
  REASON_RATE_LIMIT,
  REASON_REFUSED,
  REASON_REJECTED,
  REASON_UNREADABLE,
  getLiquidations,
  getRecordedLiquidations,
  mapHeatmap,
  parseLiquidationExchangeList,
  sumRecordedHistory,
  parseAccountRatio,
  parseLiquidationsQuery,
  parseOpenInterest,
  parseSupportedCoins,
  pickPairs,
  reasonNoData,
  resetLiquidationsCacheForCheck,
  setLiquidationsDeadlineForCheck,
  type LiquidationsReply,
} from "./coinglass";
import { FIXTURE_LAST_CLOSE, FIXTURE_T0, documentedHeatmapFixture } from "./coinglassFixture";

/** A placeholder, not a credential: it only has to be non-empty and findable
 *  if it ever leaked into a reply. */
const FAKE_KEY = "check-placeholder-not-a-real-key";
/** What an upstream error message might say. Must never reach a reply. */
const UPSTREAM_MSG = "Upgrade plan: key ending 9f3a lacks permission";

// ── Fixtures, from the documented shapes ─────────────────────────────────────
/** Heatmap (research §3): the shared documented-shape fixture
 *  (coinglassFixture.ts) with its defaults — 96 five-minute candles, 41
 *  levels 100 apart. The sample heatmap rebuilds the same one. */
const T0 = FIXTURE_T0;
const LAST_CLOSE = FIXTURE_LAST_CLOSE;
const heatmapFixture = () => documentedHeatmapFixture();
/** Ratio history (§4): rows oldest first, percent fields already in %. */
const ratioFixture = () => [
  { time: 1_792_400_000_000, global_account_long_percent: 62.62, global_account_short_percent: 37.38, global_account_long_short_ratio: 1.68 },
  { time: 1_792_403_600_000, global_account_long_percent: 63.29, global_account_short_percent: 36.71, global_account_long_short_ratio: 1.72 },
];
/** Open-interest exchange list (§5): first row "All", then one per exchange. */
const oiFixture = () => [
  { exchange: "All", symbol: "BTC", open_interest_usd: 52_887_496_162.2686, open_interest_quantity: 661_000 },
  { exchange: "Binance", symbol: "BTC", open_interest_usd: 11_029_862_954.91149, open_interest_quantity: 137_800 },
  { exchange: "Bybit", symbol: "BTC", open_interest_usd: 4_850_000_000 },
  { exchange: "OKX", symbol: "BTC", open_interest_usd: 4_000_000_000 },
  { exchange: "Hyperliquid", symbol: "BTC", open_interest_usd: "3100000000.5" },
];
/** Supported pairs (docs page futures-suported-exchange-pairs): an object
 *  keyed by exchange name. Kraken's real pair names are undocumented, so the
 *  ones here are invented for the SHAPE only. */
const pairsFixture = () => ({
  Binance: [
    { instrument_id: "BTCUSD_PERP", base_asset: "BTC", quote_asset: "USD", settlement_currency: "BTC" },
    { instrument_id: "BTCUSDT", base_asset: "BTC", quote_asset: "USDT", settlement_currency: "USDT" },
    { instrument_id: "BTCUSDT_261225", base_asset: "BTC", quote_asset: "USDT", settlement_currency: "USDT", expiry_time: 1_798_000_000_000 },
    { instrument_id: "BTCUSDC", base_asset: "BTC", quote_asset: "USDC", settlement_currency: "USDC" },
    { instrument_id: "ETHUSDT", base_asset: "ETH", quote_asset: "USDT", settlement_currency: "USDT" },
    // Listed on Binance, but not as a USDT pair: never asked for in its place.
    { instrument_id: "XYZUSDC", base_asset: "XYZ", quote_asset: "USDC", settlement_currency: "USDC" },
    // Not an instrument name: upstream text must not reach a label.
    { instrument_id: "<b>SOL USDT</b>", base_asset: "SOL", quote_asset: "USDT", settlement_currency: "USDT" },
  ],
  // OKX and Bybit as listed live for BTC (2026-11-23), trimmed: the USDT
  // perp beside a coin-margined perp, a dated contract and a USDC perp.
  OKX: [
    { instrument_id: "BTC-USD-SWAP", base_asset: "BTC", quote_asset: "USD", settlement_currency: "BTC" },
    { instrument_id: "BTC-USDT-SWAP", base_asset: "BTC", quote_asset: "USDT", settlement_currency: "USDT" },
    { instrument_id: "BTC-USD_UM-261225", base_asset: "BTC", quote_asset: "USD", settlement_currency: "USD", expiry_time: 1_798_000_000_000 },
  ],
  Bybit: [
    { instrument_id: "BTCPERP", base_asset: "BTC", quote_asset: "USDC", settlement_currency: "USDC" },
    { instrument_id: "BTCUSDT", base_asset: "BTC", quote_asset: "USDT", settlement_currency: "USDT" },
    { instrument_id: "BTCUSDT-25DEC26", base_asset: "BTC", quote_asset: "USDT", settlement_currency: "USDT", expiry_time: 1_798_000_000_000 },
    { instrument_id: "BTCUSD", base_asset: "BTC", quote_asset: "USD", settlement_currency: "BTC" },
    // Listed on Bybit only as a USDC perp: never asked for in the USDT one's place.
    { instrument_id: "XYZPERP", base_asset: "XYZ", quote_asset: "USDC", settlement_currency: "USDC" },
  ],
  Hyperliquid: [{ instrument_id: "BTC-USD", base_asset: "BTC", quote_asset: "USD", settlement_currency: "USDC" }],
  Kraken: [{ instrument_id: "SHAPE_ONLY_ETH", base_asset: "ETH", quote_asset: "USD", settlement_currency: "USD" }],
});

/** Supported coins: probed but its body is not in the research; read as a
 *  plain array of symbols. */
const coinsFixture = () => ["BTC", "ETH", "SOL"];

/** liquidation/exchange-list?symbol=BTC&range=1d as seen live: "All" first
 *  (the sum of the rest), amounts as numbers, NO Kraken row. */
const LIVE_LIST: [string, number, number][] = [
  ["All", 33_281_085, 99_217_002],
  ["Binance", 12_208_601, 31_598_649],
  ["Hyperliquid", 7_653_793, 31_282_937],
  ["Bybit", 4_531_917, 13_639_848],
  ["OKX", 3_865_835, 8_904_418],
  ["Bitget", 1_699_671, 5_868_139],
  ["Gate", 1_615_845, 4_900_900],
  ["Aster", 383_102, 1_748_434],
  ["HTX", 1_057_054, 577_710],
  ["Lighter", 265_266, 664_209],
  ["Bitfinex", 0, 31_759],
];
const liqListFixture = () =>
  LIVE_LIST.map(([exchange, l, sh]) => ({ exchange, liquidation_usd: l + sh, longLiquidation_usd: l, shortLiquidation_usd: sh }));
const HOUR4 = 4 * 3_600_000;
/** aggregated-history as seen live: { time (ms), aggregated_long_liquidation_usd,
 *  aggregated_short_liquidation_usd } numbers, oldest first, `limit` rows, the
 *  newest one the four-hour period still in progress. Every complete period
 *  here is 1M longs / 2M shorts; the one in progress is 500M, so a sum that
 *  took it in would show. */
function historyFixture(limit: number, now: number) {
  const current = Math.floor(now / HOUR4) * HOUR4;
  return Array.from({ length: limit }, (_, i) => {
    const time = current - (limit - 1 - i) * HOUR4;
    const open = i === limit - 1;
    return { time, aggregated_long_liquidation_usd: open ? 5e8 : 1_000_000, aggregated_short_liquidation_usd: open ? 5e8 : 2_000_000 };
  });
}

// ── A fetch that is not the network ──────────────────────────────────────────
type Handler = (url: URL) => Response | Promise<Response>;
const calls: { path: string; params: Record<string, string>; key: string | null }[] = [];
let handler: Handler = () => {
  throw new Error("no handler set");
};
const ok = (data: unknown) => Response.json({ code: "0", msg: "success", data });
globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = new URL(String(input));
  assert.equal(url.origin, "https://open-api-v4.coinglass.com", "only CoinGlass's documented host is ever called");
  assert.equal(init?.method ?? "GET", "GET", "read-only");
  assert.ok(!url.pathname.includes("exchange/") || url.pathname.includes("supported-exchange") || url.pathname.includes("/exchange-list"), "no trading endpoint");
  assert.ok(!url.search.includes(FAKE_KEY), "the key is never in the URL");
  assert.equal(init?.redirect, "error", "a redirect is never followed (it would carry the key header with it)");
  const headers = new Headers(init?.headers);
  calls.push({ path: url.pathname, params: Object.fromEntries(url.searchParams), key: headers.get("CG-API-KEY") });
  return handler(url);
}) as typeof fetch;

/** The documented happy path for every endpoint this module calls. */
const happy: Handler = (url) => {
  if (url.pathname.endsWith("/liquidation/exchange-list")) return ok(liqListFixture());
  if (url.pathname.endsWith("/liquidation/aggregated-history")) {
    // Kraken: CoinGlass records none (an empty history, seen live).
    if ((url.searchParams.get("exchange_list") ?? "").split(",").every((n) => n === "Kraken")) return ok([]);
    return ok(historyFixture(Number(url.searchParams.get("limit")), Date.now()));
  }
  if (url.pathname.includes("/liquidation/")) return ok(heatmapFixture());
  if (url.pathname.includes("long-short-account-ratio")) return ok(ratioFixture());
  if (url.pathname.endsWith("/open-interest/exchange-list")) return ok(oiFixture());
  if (url.pathname.endsWith("/supported-exchange-pairs")) return ok(pairsFixture());
  if (url.pathname.endsWith("/supported-coins")) return ok(coinsFixture());
  return new Response("not found", { status: 404 });
};

const realNow = Date.now;
let clock = 1_800_000_000_000;
Date.now = () => clock;

/** `key: null` = the variable is not set at all. */
function fresh(h: Handler, key: string | null = FAKE_KEY) {
  resetLiquidationsCacheForCheck();
  calls.length = 0;
  handler = h;
  if (key === null) delete process.env.COINGLASS_API_KEY;
  else process.env.COINGLASS_API_KEY = key;
}

/** No reply may carry the upstream envelope, its message or the key. */
function assertClean(reply: LiquidationsReply) {
  const walk = (v: unknown, path: string) => {
    if (Array.isArray(v)) v.forEach((x, i) => walk(x, `${path}[${i}]`));
    else if (v && typeof v === "object") {
      for (const [k, x] of Object.entries(v)) {
        assert.ok(!["code", "msg", "data", "details", "success"].includes(k), `envelope field "${k}" at ${path}`);
        walk(x, `${path}.${k}`);
      }
    }
  };
  walk(reply, "reply");
  const text = JSON.stringify(reply);
  assert.ok(!text.includes(FAKE_KEY), "the key is in a reply");
  assert.ok(!text.includes(UPSTREAM_MSG) && !text.includes("9f3a"), "the upstream message is in a reply");
}
function assertFallback(reply: LiquidationsReply, reason: string) {
  assert.equal(reply.extras, null);
  assertNoMap(reply, reason);
}
/** No map, the estimate named with its reason; the extras may still ride
 *  along (a plan without the heatmap). */
function assertNoMap(reply: LiquidationsReply, reason: string) {
  assert.equal(reply.heat, null);
  assert.deepEqual(reply.source, { kind: "estimate", network: "testnet", label: ESTIMATE_LABEL, fallbackReason: reason });
  assertClean(reply);
}

let passed = 0;
async function check(name: string, fn: () => void | Promise<void>) {
  await fn();
  passed += 1;
  console.log(`ok  ${name}`);
}

const TARGET = { path: "/api/futures/liquidation/heatmap/model2", what: "Binance BTCUSDT", exchange: "binance" as const };
const BTC_BINANCE = { coin: "BTC", exchange: "binance" as const, range: "24h" as const };

async function main() {
  // ── Mapping ────────────────────────────────────────────────────────────────
  await check("heatmap: grid sizes, units and the mark from the last candle", () => {
    const m = mapHeatmap(heatmapFixture(), { range: "24h", target: TARGET });
    assert.equal(m.kind, "ok");
    if (m.kind !== "ok") return;
    const h = m.heat;
    assert.equal(h.estimated, true, "CoinGlass's map is a model: the flag stays");
    assert.equal(h.range, "24h");
    assert.equal(h.times.length, CG_MAX_COLS, "96 candles reduce to 48 columns");
    assert.equal(h.prices.length, 41, "41 levels fit, so one row each");
    assert.equal(h.cells.length, 48 * 41, "row-major grid");
    assert.equal(h.closes.length, h.times.length);
    assert.equal(h.times[0], T0, "column times are the candles' open times, in SECONDS");
    // 95 earlier candles over 47 columns: column 1 starts at candle 3.
    assert.equal(h.times[1], T0 + 900, "a column starts at its first candle");
    assert.equal(h.times[47], T0 + 95 * 300, "the newest column is the newest candle alone");
    assert.equal(h.timeEnd, T0 + 96 * 300, "the newest column ends one candle after it opens (the last two open times' spacing)");
    assert.ok(h.times.every((t, i) => i === 0 || t > h.times[i - 1]), "ascending");
    assert.equal(h.markPx, LAST_CLOSE, "mark is the newest candle's close, parsed from its string");
    assert.equal(h.closes[47], LAST_CLOSE);
    assert.ok(Math.abs(h.rowStep - 100) < 1e-9, "row height is the level spacing");
    assert.ok(Math.abs(h.prices[0] - 78_000) < 1e-6 && Math.abs(h.prices[40] - 82_000) < 1e-6, "rows centred on the levels, ascending");
    // A column takes the LARGEST value a level had in it: candles holding the
    // same standing level must not double it.
    assert.equal(h.cells[10 * 48 + 47], 3_000_000);
    assert.equal(h.maxUsd, 3_000_000);
  });

  await check("heatmap: sides, totals, ratio text and quotable clusters", () => {
    const m = mapHeatmap(heatmapFixture(), { range: "24h", target: TARGET });
    assert.equal(m.kind, "ok");
    if (m.kind !== "ok") return;
    const h = m.heat;
    assert.equal(h.longUsd, 3_000_000, "standing below the mark in the newest column");
    assert.equal(h.shortUsd, 1_000_000, "standing above the mark in the newest column");
    assert.equal(h.heavier, "long");
    assert.equal(h.ratio, 3);
    assert.equal(liquidationRatio(h)?.text, "3 : 1");
    assert.ok(h.clusters.length >= 3, "clusters are not empty");
    for (const c of h.clusters) {
      assert.ok(Number.isFinite(c.price) && c.low <= c.price && c.price <= c.high, "a cluster has a price to quote inside its band");
      assert.ok(c.usd > 0 && c.startCol >= 0 && c.endCol <= 47);
    }
    const long = h.clusters.find((c) => c.side === "long" && c.standing);
    const short = h.clusters.find((c) => c.side === "short" && c.standing);
    const swept = h.clusters.find((c) => !c.standing);
    assert.ok(long && Math.abs(long.price - 79_000) < 1 && long.usd === 3_000_000 && long.price < h.markPx);
    assert.ok(short && Math.abs(short.price - 81_000) < 1 && short.usd === 1_000_000 && short.price > h.markPx);
    assert.ok(swept && Math.abs(swept.price - 80_500) < 1 && swept.side === "short", "the level that left the map is shown as reached, on the side it stood");
    // Its last candle is 40, which is in column 19 (candles 39–40).
    assert.equal(swept.endCol, 19, "a level ends in the column of its last candle");
  });

  await check("heatmap: the assumptions say what it is", () => {
    const m = mapHeatmap(heatmapFixture(), { range: "1w", target: TARGET });
    assert.equal(m.kind, "ok");
    if (m.kind !== "ok") return;
    const all = m.heat.assumptions.join("\n");
    assert.match(all, /CoinGlass's liquidation heatmap, not Sigma's estimate/);
    assert.match(all, /model-estimated distribution of liquidations/);
    assert.match(all, /Binance BTCUSDT, heatmap Model 2 \(\/api\/futures\/liquidation\/heatmap\/model2\), range 7d \(the last week\)/);
    assert.match(all, /real-market \(mainnet\) prices.*not the test network's/);
    assert.match(all, /not liquidation amounts or dollar amounts/);
    assert.match(all, /CoinGlass offers no open interest by price level/);
  });

  await check("heatmap: a large grid is reduced, a millisecond stamp is normalised", () => {
    const big = {
      y_axis: Array.from({ length: 300 }, (_, j) => 100 + j * 0.25),
      price_candlesticks: Array.from({ length: 500 }, (_, i) => [(T0 + i * 60) * 1000, "150", "151", "149", "150.5", "1"]),
      liquidation_leverage_data: Array.from({ length: 500 }, (_, i) => [i, 20, 5]),
      update_time: 1,
    };
    const m = mapHeatmap(big, { range: "1m", target: TARGET });
    assert.equal(m.kind, "ok");
    if (m.kind !== "ok") return;
    assert.equal(m.heat.times.length, CG_MAX_COLS);
    assert.equal(m.heat.prices.length, CG_MAX_ROWS);
    assert.equal(m.heat.cells.length, CG_MAX_COLS * CG_MAX_ROWS);
    assert.equal(m.heat.times[0], T0);
    assert.equal(m.heat.timeEnd, T0 + 500 * 60, "the end is in seconds too");
    assert.equal(m.heat.longUsd, 5, "the newest column is exactly the newest candle");
  });

  await check("heatmap: no triplet is dropped by the reduction", () => {
    // 200 candles; one level on EVERY candle (so the reply is a standing map)
    // and three more that each exist on a single candle no column would have
    // sampled under a last-candle rule.
    const y_axis = Array.from({ length: 21 }, (_, j) => 90 + j);
    const price_candlesticks = Array.from({ length: 200 }, (_, i) => [T0 + i * 300, "100", "100.4", "99.6", "100.2", "1"]);
    const liquidation_leverage_data: number[][] = Array.from({ length: 200 }, (_, i) => [i, 2, 40]);
    liquidation_leverage_data.push([10, 0, 500], [11, 4, 500], [57, 16, 900]);
    const m = mapHeatmap({ y_axis, price_candlesticks, liquidation_leverage_data }, { range: "1w", target: TARGET });
    assert.equal(m.kind, "ok");
    if (m.kind !== "ok") return;
    const h = m.heat;
    const cols = h.times.length;
    const at = (row: number) => h.cells.slice(row * cols, (row + 1) * cols);
    assert.equal(at(0).filter((v) => v === 500).length, 1, "the point at candle 10 is on the grid");
    assert.equal(at(4).filter((v) => v === 500).length, 1, "the point at candle 11 is on the grid");
    assert.equal(at(16).filter((v) => v === 900).length, 1, "the point at candle 57 is on the grid");
    assert.equal(h.maxUsd, 900);
    assert.ok(at(2).every((v) => v === 40), "a level on every candle is 40 in every column, never 80");
    assert.equal(h.longUsd, 40);
    assert.equal(h.shortUsd, 0);
  });

  await check("heatmap: a reply that is not a standing map is unreadable, never 'no data' and never drawn", () => {
    const y_axis = Array.from({ length: 21 }, (_, j) => 90 + j);
    const candles = (n: number) => Array.from({ length: n }, (_, i) => [T0 + i * 300, "100", "100.4", "99.6", "100.2", "1"]);
    const ctx = { range: "1w" as const, target: TARGET };
    // Event-shaped: points where levels begin, nothing on the newest candle.
    assert.equal(
      mapHeatmap({ y_axis, price_candlesticks: candles(200), liquidation_leverage_data: [[10, 0, 500], [11, 4, 500], [57, 1, 900]] }, ctx).kind,
      "unreadable"
    );
    // Points on the newest candle that were not there one candle earlier.
    assert.equal(
      mapHeatmap({ y_axis, price_candlesticks: candles(200), liquidation_leverage_data: [[199, 0, 500], [199, 4, 500], [57, 1, 900]] }, ctx).kind,
      "unreadable"
    );
    // One candle, one level exactly at the mark: on neither side, so there is
    // no group and no total to quote.
    assert.equal(
      mapHeatmap({ y_axis: [100, 102], price_candlesticks: [[T0, "100", "100", "100", "100", "1"]], liquidation_leverage_data: [[0, 0, 7]] }, ctx).kind,
      "unreadable"
    );
  });

  await check("heatmap: a descending y_axis lands on the same rows", () => {
    const f = heatmapFixture();
    const flipped = {
      ...f,
      y_axis: [...f.y_axis].reverse(),
      liquidation_leverage_data: f.liquidation_leverage_data.map(([x, y, v]) => [x, 40 - y, v]),
    };
    const a = mapHeatmap(f, { range: "24h", target: TARGET });
    const b = mapHeatmap(flipped, { range: "24h", target: TARGET });
    assert.ok(a.kind === "ok" && b.kind === "ok");
    assert.deepEqual(b.heat.cells, a.heat.cells);
  });

  await check("heatmap: empty and unreadable payloads are never drawn", () => {
    const f = heatmapFixture();
    const ctx = { range: "24h" as const, target: TARGET };
    assert.equal(mapHeatmap({ ...f, liquidation_leverage_data: [] }, ctx).kind, "empty");
    assert.equal(mapHeatmap({ ...f, liquidation_leverage_data: f.liquidation_leverage_data.map(([x, y]) => [x, y, 0]) }, ctx).kind, "empty");
    assert.equal(mapHeatmap({ ...f, y_axis: [] }, ctx).kind, "empty");
    assert.equal(mapHeatmap(null, ctx).kind, "unreadable");
    assert.equal(mapHeatmap([], ctx).kind, "unreadable");
    assert.equal(mapHeatmap({ ...f, y_axis: "x" }, ctx).kind, "unreadable");
    assert.equal(mapHeatmap({ ...f, y_axis: [80_000] }, ctx).kind, "unreadable", "one level has no row height");
    assert.equal(mapHeatmap({ ...f, price_candlesticks: [[T0, "1", "1", "1", "abc", "1"]] }, ctx).kind, "unreadable");
    assert.equal(mapHeatmap({ ...f, liquidation_leverage_data: [[999, 0, 5], ["a", 1, 2], [0, 0]] }, ctx).kind, "unreadable", "points that index outside the axes");
  });

  await check("ratio: mean of the documented percent fields, bad rows left out", () => {
    const r = parseAccountRatio(ratioFixture());
    assert.ok(r);
    assert.equal(r.rows, 2);
    assert.ok(Math.abs(r.long - 62.955) < 1e-9 && Math.abs(r.short - 37.045) < 1e-9);
    // Fractions instead of percentages are not the documented units.
    assert.equal(parseAccountRatio([{ global_account_long_percent: 0.62, global_account_short_percent: 0.38 }]), null);
    assert.equal(parseAccountRatio([{ top_position_long_percent: 60, top_position_short_percent: 40 }]), null, "the POSITION ratio's fields are not read as accounts");
    assert.equal(parseAccountRatio({}), null);
    assert.equal(parseAccountRatio([]), null);
  });

  await check("open interest: the All row as given, strings accepted, others ignored", () => {
    const m = parseOpenInterest(oiFixture());
    assert.ok(m);
    assert.equal(m.get("all"), 52_887_496_162.2686);
    assert.equal(m.get("binance"), 11_029_862_954.91149);
    assert.equal(m.get("hyperliquid"), 3_100_000_000.5);
    assert.equal(m.has("kraken"), false, "an exchange CoinGlass did not return is absent, not 0");
    assert.equal(m.get("okx"), 4_000_000_000);
    assert.equal(m.get("bybit"), 4_850_000_000);
    // A venue the card cannot select is ignored.
    assert.equal(parseOpenInterest([...oiFixture(), { exchange: "Bitget", open_interest_usd: 1_000_000_000 }])?.has("bitget"), false);
    assert.equal(parseOpenInterest([{ exchange: "All", open_interest_usd: 0 }]), null);
    assert.equal(parseOpenInterest("x"), null);
  });

  await check("coins: a plain array of symbols, anything else is 'could not tell'", () => {
    assert.deepEqual([...(parseSupportedCoins(["BTC", "eth"]) ?? [])], ["BTC", "ETH"]);
    assert.equal(parseSupportedCoins([]), null);
    assert.equal(parseSupportedCoins([{ symbol: "BTC" }]), null);
    assert.equal(parseSupportedCoins({ BTC: 1 }), null);
  });

  await check("pairs: the stable-margined perpetual, chosen explicitly", () => {
    const b = pickPairs(pairsFixture(), "Binance");
    assert.equal(b?.get("BTC"), "BTCUSDT", "not the coin-margined BTCUSD_PERP, not the delivery contract, USDT before USDC");
    assert.equal(pickPairs(pairsFixture(), "hyperliquid")?.get("BTC"), "BTC-USD", "exchange key matched without regard to case");
    assert.equal(pickPairs(pairsFixture(), "Kraken")?.get("BTC"), undefined);
    assert.equal(b?.get("SOL"), undefined, "an id that is not an instrument name is not used");
    assert.equal(
      pickPairs({ Binance: [
        { instrument_id: "BTCUSDT_X", base_asset: "BTC", settlement_currency: "USDT" },
        { instrument_id: "BTCUSDT", base_asset: "BTC", settlement_currency: "USDT" },
      ] }, "Binance")?.get("BTC"),
      "BTCUSDT",
      "between two USDT pairs the plain (shortest) name wins"
    );
  });

  // ── Validation ─────────────────────────────────────────────────────────────
  await check("validation rejects bad coin, exchange and range", async () => {
    const good = { coin: "BTC", exchange: "all", range: "1w" };
    assert.equal(parseLiquidationsQuery(good).ok, true);
    for (const coin of ["", "btc", "BTC-USD", "BTC/USDT", "ABCDEFGHIJKLM", "BTC&x=1", "../x", null, 5]) {
      assert.equal(parseLiquidationsQuery({ ...good, coin }).ok, false, `coin ${String(coin)}`);
    }
    for (const exchange of ["", "OKX", "Bybit", "Binance", "ALL", "bitget", null]) assert.equal(parseLiquidationsQuery({ ...good, exchange }).ok, false);
    for (const range of ["", "7d", "24H", "1d", null]) assert.equal(parseLiquidationsQuery({ ...good, range }).ok, false);
    // Called directly with junk, it still does not throw and asks nothing.
    fresh(happy);
    assertFallback(await getLiquidations({ coin: "btc; drop", exchange: "binance", range: "24h" }), REASON_BAD_REQUEST);
    assertFallback(await getLiquidations(null as never), REASON_BAD_REQUEST);
    assert.equal(calls.length, 0, "nothing is requested for an invalid query");
  });

  // ── No key ─────────────────────────────────────────────────────────────────
  await check("with no key no request is attempted", async () => {
    for (const key of [null, "", "   "]) {
      fresh(happy, key);
      for (const exchange of LIQ_EXCHANGES.map((e) => e.id)) {
        for (const range of ["24h", "1w", "1m"] as const) {
          assertFallback(await getLiquidations({ coin: "BTC", exchange, range }), REASON_NOT_CONNECTED);
        }
      }
      assert.equal(calls.length, 0, "fetch was called without a key");
    }
  });

  // ── Success ────────────────────────────────────────────────────────────────
  await check("Binance: pair heatmap, account ratio and open interest", async () => {
    fresh(happy);
    const reply = await getLiquidations(BTC_BINANCE);
    assertClean(reply);
    assert.deepEqual(reply.source, {
      kind: "coinglass",
      network: "mainnet",
      label: "Data Source: CoinGlass · Binance BTCUSDT",
      fallbackReason: null,
      url: "https://www.coinglass.com",
    });
    assert.equal(reply.heat?.markPx, LAST_CLOSE);
    assert.ok(reply.extras?.accountRatio);
    assert.ok(Math.abs(reply.extras.accountRatio.long - 62.955) < 1e-9);
    assert.match(reply.extras.accountRatio.what, /^Accounts net long against accounts net short on Binance BTCUSDT: a count of accounts/);
    assert.match(reply.extras.accountRatio.what, /Averaged over the last 24 hours \(2 four-hour readings\)/);
    assert.equal(reply.extras.openInterestUsd, 11_029_862_954.91149);
    assert.match(reply.extras.openInterestWhat ?? "", /on Binance/);
    const heat = calls.find((c) => c.path === "/api/futures/liquidation/heatmap/model2");
    assert.deepEqual(heat?.params, { exchange: "Binance", symbol: "BTCUSDT", range: "24h" });
    assert.ok(calls.every((c) => c.key === FAKE_KEY), "the key travels in the CG-API-KEY header only");
    assert.deepEqual(calls[0], { path: "/api/futures/supported-exchange-pairs", params: { exchange: "Binance" }, key: FAKE_KEY }, "the list confirms the coin before the heatmap is asked");
    assert.deepEqual(
      calls.find((c) => c.path === "/api/futures/global-long-short-account-ratio/history")?.params,
      { exchange: "Binance", symbol: "BTCUSDT", interval: "4h", limit: "6" }
    );
    assert.equal(calls.length, 4);
  });

  await check("a coin CoinGlass does not list costs no heatmap request", async () => {
    fresh(happy);
    for (const coin of ["AAA1", "AAA2", "AAA3", "AAA4", "AAA5"]) {
      assertFallback(await getLiquidations({ coin, exchange: "binance", range: "24h" }), `CoinGlass has no Binance liquidation data for ${coin}`);
      assertFallback(await getLiquidations({ coin, exchange: "all", range: "24h" }), `CoinGlass has no all-exchange liquidation data for ${coin}`);
    }
    // Listed on Binance, but only as a USDC pair: the USDT perp is what is
    // asked for, and nothing else in its place.
    assertFallback(await getLiquidations({ coin: "XYZ", exchange: "binance", range: "24h" }), "CoinGlass has no Binance liquidation data for XYZ");
    assert.deepEqual(calls.map((c) => c.path), ["/api/futures/supported-exchange-pairs", "/api/futures/supported-coins"], "two list lookups, however many made-up symbols");
    // A coins list Sigma cannot read is not used as a gate: the map is asked.
    fresh((url) => (url.pathname.endsWith("/supported-coins") ? ok({ not: "an array" }) : happy(url)));
    assert.equal((await getLiquidations({ coin: "BTC", exchange: "all", range: "24h" })).source.kind, "coinglass");
  });

  await check("the range toggle maps to CoinGlass's range params", async () => {
    for (const [range, cg, interval, limit] of [["24h", "24h", "4h", "6"], ["1w", "7d", "4h", "42"], ["1m", "30d", "1d", "30"]] as const) {
      fresh(happy);
      const reply = await getLiquidations({ coin: "ETH", exchange: "binance", range });
      assert.equal(reply.heat?.range, range);
      assert.equal(calls.find((c) => c.path.includes("/liquidation/"))?.params.range, cg);
      const ratio = calls.find((c) => c.path.includes("long-short-account-ratio"))?.params;
      assert.equal(ratio?.interval, interval);
      assert.equal(ratio?.limit, limit);
      assert.ok(calls.every((c) => !c.path.includes("/liquidation/map") && !c.path.includes("aggregated-map")), "the map endpoints (which spell a day 1d) are not used");
    }
  });

  await check("All: the coin-level heatmap, the All open-interest row, no ratio", async () => {
    fresh(happy);
    const reply = await getLiquidations({ coin: "BTC", exchange: "all", range: "1w" });
    assertClean(reply);
    assert.equal(reply.source.label, "Data Source: CoinGlass · All exchanges BTC");
    assert.deepEqual(calls[0], { path: "/api/futures/supported-coins", params: {}, key: FAKE_KEY });
    assert.deepEqual(calls[1], { path: "/api/futures/liquidation/aggregated-heatmap/model2", params: { symbol: "BTC", range: "7d" }, key: FAKE_KEY });
    assert.equal(reply.extras?.accountRatio, null, "CoinGlass has no all-exchange account ratio and none is made up");
    assert.equal(calls.some((c) => c.path.includes("long-short")), false);
    assert.equal(reply.extras?.openInterestUsd, 52_887_496_162.2686);
    assert.match(reply.extras?.openInterestWhat ?? "", /its own market-wide total/);
  });

  await check("Hyperliquid: pair resolved from CoinGlass; its own ratio endpoint is not on Hobbyist, so not asked", async () => {
    fresh(happy);
    const reply = await getLiquidations({ coin: "BTC", exchange: "hyperliquid", range: "1w" });
    assertClean(reply);
    assert.equal(reply.source.label, "Data Source: CoinGlass · Hyperliquid BTC-USD");
    assert.deepEqual(calls[0], { path: "/api/futures/supported-exchange-pairs", params: { exchange: "Hyperliquid" }, key: FAKE_KEY });
    assert.deepEqual(calls[1].params, { exchange: "Hyperliquid", symbol: "BTC-USD", range: "7d" });
    assert.equal(calls.some((c) => c.path.includes("long-short")), false, "refused live at every interval: no request spent on it");
    assert.equal(reply.extras?.accountRatio, null, "no figure, not a stand-in");
    assert.match(reply.extras?.openInterestWhat ?? "", /open interest on the selected exchange, every BTC contract/);
    assert.match(reply.heat?.assumptions.join("\n") ?? "", /does not document which exchanges its heatmap covers/);
    // The pairs list is remembered for a day: a second range asks for it once.
    await getLiquidations({ coin: "BTC", exchange: "hyperliquid", range: "24h" });
    clock += 23 * 3_600_000;
    await getLiquidations({ coin: "BTC", exchange: "hyperliquid", range: "1m" });
    assert.equal(calls.filter((c) => c.path.endsWith("/supported-exchange-pairs")).length, 1);
    clock += 2 * 3_600_000;
    await getLiquidations({ coin: "BTC", exchange: "hyperliquid", range: "1m" });
    assert.equal(calls.filter((c) => c.path.endsWith("/supported-exchange-pairs")).length, 2, "and again after 24 hours");
  });

  await check("every exchange id is valid, and only those", () => {
    assert.deepEqual(LIQ_EXCHANGES.map((e) => e.id), ["all", "binance", "okx", "bybit", "kraken", "hyperliquid"], "the picker's order (the chart cycles through it)");
    assert.deepEqual(LIQ_EXCHANGES.map((e) => e.label), ["All", "Binance", "OKX", "Bybit", "Kraken", "Hyperliquid"]);
    for (const { id } of LIQ_EXCHANGES) assert.equal(parseLiquidationsQuery({ coin: "BTC", exchange: id, range: "24h" }).ok, true, id);
  });

  for (const [exchange, cg, pair] of [["okx", "OKX", "BTC-USDT-SWAP"], ["bybit", "Bybit", "BTCUSDT"]] as const) {
    await check(`${cg}: its USDT perp named, the five-exchange ratio, its open-interest row`, async () => {
      fresh(happy);
      const reply = await getLiquidations({ coin: "BTC", exchange, range: "24h" });
      assertClean(reply);
      assert.equal(reply.source.label, `Data Source: CoinGlass · ${cg} ${pair}`);
      assert.deepEqual(calls[0], { path: "/api/futures/supported-exchange-pairs", params: { exchange: cg }, key: FAKE_KEY });
      assert.deepEqual(calls.find((c) => c.path === "/api/futures/liquidation/heatmap/model2")?.params, { exchange: cg, symbol: pair, range: "24h" });
      assert.deepEqual(
        calls.find((c) => c.path === "/api/futures/global-long-short-account-ratio/history")?.params,
        { exchange: cg, symbol: pair, interval: "4h", limit: "6" }
      );
      assert.match(reply.extras?.accountRatio?.what ?? "", new RegExp(`^Accounts net long against accounts net short on ${cg} ${pair}: `));
      assert.equal(reply.extras?.openInterestUsd, cg === "OKX" ? 4_000_000_000 : 4_850_000_000);
      assert.match(reply.extras?.openInterestWhat ?? "", new RegExp(`on ${cg}, every BTC contract`));
      assert.equal(calls.length, 4);
      // A coin listed there only as a non-USDT pair: no data, by name.
      fresh(happy);
      assertFallback(await getLiquidations({ coin: "XYZ", exchange, range: "24h" }), `CoinGlass has no ${cg} liquidation data for XYZ`);
      assert.equal(reasonNoData(exchange, "ETH"), `CoinGlass has no ${cg} liquidation data for ETH`);
      // Recorded: its own row of the day's list, its own history for a week.
      fresh(happy);
      const day = await getRecordedLiquidations({ coin: "BTC", exchange, range: "24h" });
      const live = LIVE_LIST.find(([n]) => n === cg);
      assert.ok(day.kind === "ok" && live && day.value.longUsd === live[1] && day.value.shortUsd === live[2] && day.value.venues === null);
      assert.ok(day.kind === "ok" && day.value.what.includes(`on ${cg}`));
      const week = await getRecordedLiquidations({ coin: "BTC", exchange, range: "1w" });
      assert.equal(week.kind, "ok");
      assert.equal(calls.find((c) => c.path.endsWith("aggregated-history"))?.params.exchange_list, cg);
    });
  }

  await check("Kraken: no ratio is asked for; an unresolved pair is 'no data'", async () => {
    fresh(happy);
    assertFallback(await getLiquidations({ coin: "BTC", exchange: "kraken", range: "24h" }), "CoinGlass has no Kraken liquidation data for BTC");
    assert.equal(calls.length, 1, "only the pairs list was asked");
    fresh(happy);
    const eth = await getLiquidations({ coin: "ETH", exchange: "kraken", range: "24h" });
    assertClean(eth);
    assert.equal(eth.source.kind, "coinglass");
    assert.equal(eth.extras?.accountRatio, null, "CoinGlass has no long/short ratio for Kraken");
    assert.equal(eth.extras?.openInterestUsd, null, "no Kraken row came back, so no figure — not 0");
    assert.equal(eth.extras?.openInterestWhat, null);
    assert.equal(calls.some((c) => c.path.includes("long-short")), false);
  });

  await check("partial success keeps the heatmap and nulls the failed extra", async () => {
    fresh((url) => (url.pathname.includes("long-short") ? Response.json({ code: "403", msg: UPSTREAM_MSG }) : happy(url)));
    const a = await getLiquidations(BTC_BINANCE);
    assertClean(a);
    assert.equal(a.source.kind, "coinglass");
    assert.ok(a.heat);
    assert.equal(a.extras?.accountRatio, null);
    assert.equal(a.extras?.openInterestUsd, 11_029_862_954.91149);
    fresh((url) => (url.pathname.includes("open-interest") ? new Response("boom", { status: 500 }) : happy(url)));
    const b = await getLiquidations(BTC_BINANCE);
    assert.ok(b.heat && b.extras?.accountRatio);
    assert.equal(b.extras.openInterestUsd, null);
    assert.equal(b.extras.openInterestWhat, null);
  });

  // ── Failure paths ──────────────────────────────────────────────────────────
  await check("refusals arrive as HTTP 200 with a code, and say nothing more", async () => {
    for (const code of ["401", "403", 401]) {
      fresh(() => Response.json({ code, msg: UPSTREAM_MSG }));
      assertFallback(await getLiquidations(BTC_BINANCE), REASON_REFUSED);
      assert.equal(calls.length, 1, "a refusal spends no further calls");
    }
    for (const status of [401, 403]) {
      fresh(() => new Response(JSON.stringify({ code: String(status), msg: UPSTREAM_MSG }), { status }));
      assertFallback(await getLiquidations(BTC_BINANCE), REASON_REFUSED);
      // The same refusal on the all-exchange (coin) heatmap after its list served.
      fresh((url) => (url.pathname.includes("/liquidation/") ? new Response(JSON.stringify({ code: String(status), msg: UPSTREAM_MSG }), { status }) : happy(url)));
      assertNoMap(await getLiquidations({ coin: "BTC", exchange: "all", range: "1m" }), REASON_NOT_IN_PLAN);
    }
    assert.ok(!REASON_NOT_IN_PLAN.includes("key") && !REASON_NOT_IN_PLAN.includes("$"));
    // The heatmap itself refused (the plan: CoinGlass's docs put every
    // heatmap endpoint on Professional and up), the lists served: the plain
    // "not in the plan" reason, never the upstream message.
    fresh((url) => (url.pathname.includes("/liquidation/") ? Response.json({ code: "403", msg: UPSTREAM_MSG }) : happy(url)));
    assertNoMap(await getLiquidations(BTC_BINANCE), REASON_NOT_IN_PLAN);
    const heatCalls = () => calls.filter((c) => c.path.includes("/heatmap/")).length;
    assert.equal(heatCalls(), 1);
    // A refusal holds for the ENDPOINT, whatever the coin — and only for it.
    assertNoMap(await getLiquidations({ coin: "ETH", exchange: "binance", range: "1w" }), REASON_NOT_IN_PLAN);
    assert.equal(heatCalls(), 1, "the refused endpoint is not asked again for another coin");
    // The plan is remembered for the re-probe window, not the 30 s of a failure.
    assert.equal(PLAN_TTL_MS, 5 * 60_000, "an upgrade shows within five minutes, not an hour");
    clock += 31_000;
    handler = happy;
    assertNoMap(await getLiquidations({ coin: "ETH", exchange: "binance", range: "1w" }), REASON_NOT_IN_PLAN);
    assert.equal(heatCalls(), 1, "a plan without the heatmap is not re-probed every 30 s");
    clock += PLAN_TTL_MS;
    assert.equal((await getLiquidations({ coin: "ETH", exchange: "binance", range: "1w" })).source.kind, "coinglass");
  });

  await check("an upgrade: refused on Hobbyist, the map flows on the first probe after the window, with no restart", async () => {
    const refuse: Handler = (url) => (url.pathname.includes("/liquidation/") && !url.pathname.includes("exchange-list") && !url.pathname.includes("history") ? Response.json({ code: "401", msg: UPSTREAM_MSG }) : happy(url));
    const heatCalls = () => calls.filter((c) => c.path.includes("heatmap/")).length;
    fresh(refuse);
    // Several selections on both endpoints, all refused.
    for (const q of [BTC_BINANCE, { coin: "BTC", exchange: "okx" as const, range: "1w" as const }, { coin: "BTC", exchange: "all" as const, range: "24h" as const }]) {
      assertNoMap(await getLiquidations(q), REASON_NOT_IN_PLAN);
    }
    assert.equal(heatCalls(), 2, "one probe per endpoint (pair and all-exchange), however many selections");
    // Twelve minutes on Hobbyist: at most one probe per endpoint per window.
    for (let m = 0; m < 12; m += 1) {
      clock += 60_000;
      await getLiquidations(BTC_BINANCE);
      await getLiquidations({ coin: "BTC", exchange: "all", range: "24h" });
    }
    assert.ok(heatCalls() <= 2 + 2 * Math.ceil((12 * 60_000) / PLAN_TTL_MS), `cheap: ${heatCalls()} heatmap probes in 12 minutes`);
    // The key is upgraded. Within one window the map is served...
    handler = happy;
    clock += PLAN_TTL_MS;
    const served = await getLiquidations(BTC_BINANCE);
    assert.equal(served.source.kind, "coinglass", "served within the window, no code change");
  });

  await check("a served map clears held refusals on this instance at once (a probe on one selection frees every other)", async () => {
    const refuse: Handler = (url) => (url.pathname.includes("heatmap/") ? Response.json({ code: "401", msg: UPSTREAM_MSG }) : happy(url));
    fresh(refuse);
    assertNoMap(await getLiquidations(BTC_BINANCE), REASON_NOT_IN_PLAN);
    assertNoMap(await getLiquidations({ coin: "BTC", exchange: "bybit", range: "24h" }), REASON_NOT_IN_PLAN);
    // The upgrade lands. OKX 1m is refused from the gate's hold just before the
    // window ends, so its own per-instance refusal would be cached a little
    // past it; BTC's probe is then served, and OKX 1m does not wait out its own.
    handler = happy;
    clock += PLAN_TTL_MS - 1;
    // The gate still holds: nothing asked yet.
    assertNoMap(await getLiquidations({ coin: "BTC", exchange: "okx", range: "1m" }), REASON_NOT_IN_PLAN);
    clock += 2;
    assert.equal((await getLiquidations(BTC_BINANCE)).source.kind, "coinglass");
    const before = calls.filter((c) => c.path.includes("heatmap/")).length;
    assert.equal((await getLiquidations({ coin: "BTC", exchange: "okx", range: "1m" })).source.kind, "coinglass", "OKX's cached refusal (stored inside the window) was dropped");
    assert.equal(calls.filter((c) => c.path.includes("heatmap/")).length, before + 1);
  });

  await check("a heatmap refusal is the plan only when the key was accepted in the same call", async () => {
    const all401: Handler = () => Response.json({ code: "401", msg: UPSTREAM_MSG });
    // (b) The Binance pair list is in the day-long cache; the key has since
    // been revoked: the map AND the re-asked list are refused.
    fresh(happy);
    assert.equal((await getLiquidations(BTC_BINANCE)).source.kind, "coinglass");
    clock += 61_000;
    handler = all401;
    calls.length = 0;
    assertFallback(await getLiquidations({ coin: "BTC", exchange: "binance", range: "1w" }), REASON_REFUSED);
    assert.deepEqual(
      calls.map((c) => c.path),
      ["/api/futures/liquidation/heatmap/model2", "/api/futures/supported-exchange-pairs"],
      "the cached list is asked once more, directly, to tell key from plan"
    );
    // The same cached list, the key still good: the list answers, so it is the plan.
    fresh(happy);
    await getLiquidations(BTC_BINANCE);
    clock += 61_000;
    handler = (url) => (url.pathname.includes("/liquidation/") ? Response.json({ code: "403", msg: UPSTREAM_MSG }) : happy(url));
    assertNoMap(await getLiquidations({ coin: "BTC", exchange: "binance", range: "1w" }), REASON_NOT_IN_PLAN);
    // (a) All exchanges, the coin list unreadable (so it proved nothing), the map refused.
    for (const coins of [() => new Response("<html>", { status: 200 }), () => ok([])]) {
      fresh((url) =>
        url.pathname.endsWith("/supported-coins") ? coins() : url.pathname.includes("/liquidation/") ? Response.json({ code: "403", msg: UPSTREAM_MSG }) : happy(url)
      );
      assertFallback(await getLiquidations({ coin: "BTC", exchange: "all", range: "24h" }), REASON_REFUSED);
    }
  });

  await check("code 400 means a bad key OR bad parameters, so it claims neither", async () => {
    for (const h of [() => Response.json({ code: "400", msg: UPSTREAM_MSG }), () => new Response(JSON.stringify({ code: "400", msg: UPSTREAM_MSG }), { status: 400 })]) {
      fresh(h);
      assertFallback(await getLiquidations(BTC_BINANCE), REASON_REJECTED);
    }
    assert.ok(!REASON_REJECTED.includes("plan") && !REASON_REJECTED.includes("key"));
  });

  await check("no answer: network error, timeout, 5xx, 404, an error code", async () => {
    const cases: Handler[] = [
      () => {
        throw new TypeError("fetch failed");
      },
      () => {
        throw new DOMException("The operation timed out.", "TimeoutError");
      },
      () => new Response("bad gateway", { status: 502 }),
      () => new Response(JSON.stringify({ code: "404", msg: UPSTREAM_MSG }), { status: 404 }),
      () => Response.json({ code: "500", msg: UPSTREAM_MSG }),
      () => Response.json({ msg: UPSTREAM_MSG }),
    ];
    for (const h of cases) {
      fresh(h);
      assertFallback(await getLiquidations(BTC_BINANCE), REASON_NO_ANSWER);
    }
  });

  await check("an unreadable reply is said to be unreadable", async () => {
    const cases: Handler[] = [
      () => new Response("<html>", { status: 200 }),
      () => Response.json(["not", "an", "envelope"]),
      () => ok({ y_axis: "nope", liquidation_leverage_data: [], price_candlesticks: [] }),
    ];
    for (const h of cases) {
      fresh(h);
      assertFallback(await getLiquidations(BTC_BINANCE), REASON_UNREADABLE);
    }
  });

  await check("empty data on code 0 is 'no data', named by exchange and coin", async () => {
    for (const data of [null, [], {}, { y_axis: [], liquidation_leverage_data: [], price_candlesticks: [] }]) {
      fresh((url) => (url.pathname.includes("/liquidation/") ? Response.json({ code: "0", msg: "success", data }) : happy(url)));
      assertFallback(await getLiquidations(BTC_BINANCE), "CoinGlass has no Binance liquidation data for BTC");
    }
    fresh(() => Response.json({ code: "0" }));
    assertFallback(await getLiquidations({ coin: "SOL", exchange: "all", range: "1m" }), "CoinGlass has no all-exchange liquidation data for SOL");
    assert.equal(reasonNoData("hyperliquid", "ETH"), "CoinGlass has no liquidation data for ETH on the selected exchange");
  });

  await check("a failure is cached for 30 seconds", async () => {
    fresh(() => new Response("down", { status: 503 }));
    assertFallback(await getLiquidations(BTC_BINANCE), REASON_NO_ANSWER);
    clock += 29_000;
    assertFallback(await getLiquidations(BTC_BINANCE), REASON_NO_ANSWER);
    assert.equal(calls.length, 1, "a down upstream is not hammered");
    clock += 2_000;
    handler = happy;
    assert.equal((await getLiquidations(BTC_BINANCE)).source.kind, "coinglass");
  });

  await check("a 429 with Retry-After is cached that long, capped at five minutes", async () => {
    fresh(() => new Response(JSON.stringify({ code: "429", msg: UPSTREAM_MSG }), { status: 429, headers: { "retry-after": "120" } }));
    assertFallback(await getLiquidations(BTC_BINANCE), REASON_RATE_LIMIT);
    clock += 119_000;
    assertFallback(await getLiquidations(BTC_BINANCE), REASON_RATE_LIMIT);
    assert.equal(calls.length, 1, "not asked again inside Retry-After");
    clock += 2_000;
    await getLiquidations(BTC_BINANCE);
    assert.equal(calls.length, 2, "asked again after it");

    fresh(() => new Response("", { status: 429, headers: { "retry-after": "86400" } }));
    assertFallback(await getLiquidations(BTC_BINANCE), REASON_RATE_LIMIT);
    clock += 299_000;
    await getLiquidations(BTC_BINANCE);
    assert.equal(calls.length, 1);
    clock += 2_000;
    await getLiquidations(BTC_BINANCE);
    assert.equal(calls.length, 2, "a day-long Retry-After is capped at five minutes");

    // The code can also arrive inside an HTTP 200.
    fresh(() => Response.json({ code: 429, msg: UPSTREAM_MSG }));
    assertFallback(await getLiquidations(BTC_BINANCE), REASON_RATE_LIMIT);
  });

  await check("a rate limit is account-wide: no other selection is asked inside Retry-After", async () => {
    fresh(() => new Response("", { status: 429, headers: { "retry-after": "120" } }));
    assertFallback(await getLiquidations(BTC_BINANCE), REASON_RATE_LIMIT);
    for (const coin of ["ETH", "SOL", "DOGE"]) {
      for (const exchange of LIQ_EXCHANGES.map((e) => e.id)) {
        assertFallback(await getLiquidations({ coin, exchange, range: "1w" }), REASON_RATE_LIMIT);
      }
    }
    assert.equal(calls.length, 1, "one 429 stops every selection, not just the one that received it");
    clock += 121_000;
    handler = happy;
    assert.equal((await getLiquidations({ coin: "ETH", exchange: "binance", range: "1w" })).source.kind, "coinglass");
  });

  await check("the ceiling follows the key's own api-key-max-limit header, bounded, with 30 until one is seen", async () => {
    assert.equal(COINGLASS_LIMIT_HEADER, "api-key-max-limit");
    assert.equal(parsePlanLimit("30"), 30);
    assert.equal(parsePlanLimit(" 1200 "), 1_200);
    assert.equal(parsePlanLimit("80"), 80);
    assert.equal(parsePlanLimit("5"), COINGLASS_LIMIT_MIN, "held up to the floor");
    assert.equal(parsePlanLimit("999999"), COINGLASS_LIMIT_MAX, "held down to the largest plan");
    for (const bad of [null, "", "abc", "-30", "0", "30.5", "1e3", "30, 30"]) assert.equal(parsePlanLimit(bad), null, `"${bad}" says nothing`);
    const withLimit =
      (limit: string | null, inner: Handler = happy): Handler =>
      async (url) => {
        const r = await inner(url);
        const headers = new Headers(r.headers);
        if (limit !== null) headers.set(COINGLASS_LIMIT_HEADER, limit);
        return new Response(r.body, { status: r.status, headers });
      };
    // Before any reply: the fallback.
    fresh(happy);
    assert.equal(planCallsPerMinute(), COINGLASS_CALLS_PER_MINUTE);
    assert.equal(maxCallsPerMinute(), MAX_CALLS_PER_MINUTE);
    // Hobbyist says 30: unchanged.
    fresh(withLimit("30"));
    await getLiquidations(BTC_BINANCE);
    assert.equal(planCallsPerMinute(), 30);
    // Upgraded to Professional: the next reply says 1200, and the ceiling rises
    // with it — no constant changed, nothing restarted.
    handler = withLimit("1200");
    clock += 61_000;
    await getLiquidations(BTC_BINANCE);
    assert.equal(planCallsPerMinute(), 1_200);
    assert.equal(maxCallsPerMinute(), 1_200 - UPSTREAM_CALLS_PER_ROUTE_CALL);
    // The higher ceiling is the one enforced: far more than 24 requests in a minute.
    const many = Array.from({ length: 100 }, (_, i) => `C${i}`);
    handler = withLimit("1200", (url) => (url.pathname.endsWith("/supported-coins") ? ok(many) : new Response("down", { status: 503 })));
    clock += 61_000;
    calls.length = 0;
    for (const coin of many) await getLiquidations({ coin, exchange: "all", range: "24h" });
    assert.ok(calls.length > MAX_CALLS_PER_MINUTE, `the Professional ceiling lets ${calls.length} through`);
    // A reply without the header (or with junk) keeps the last figure in force.
    handler = withLimit(null);
    clock += 61_000;
    await getLiquidations({ coin: "ETH", exchange: "binance", range: "1m" });
    assert.equal(planCallsPerMinute(), 1_200);
    handler = withLimit("garbage");
    clock += 61_000;
    await getLiquidations({ coin: "ETH", exchange: "binance", range: "24h" });
    assert.equal(planCallsPerMinute(), 1_200);
    // A downgrade lowers it on the next reply; a 429 states it too.
    handler = withLimit("30", () => new Response("", { status: 429, headers: { "retry-after": "1" } }));
    clock += 61_000;
    await getLiquidations({ coin: "BTC", exchange: "binance", range: "1w" });
    assert.equal(planCallsPerMinute(), 30);
    // An absurd figure is bounded.
    fresh(withLimit("100000"));
    await getLiquidations(BTC_BINANCE);
    assert.equal(planCallsPerMinute(), COINGLASS_LIMIT_MAX);
    fresh(withLimit("1"));
    await getLiquidations(BTC_BINANCE);
    assert.equal(planCallsPerMinute(), COINGLASS_LIMIT_MIN);
    assert.ok(maxCallsPerMinute() > 0, "never a ceiling of nothing");
  });

  await check(`Sigma's own ceiling: the plan's ${COINGLASS_CALLS_PER_MINUTE} a minute less one route call's worth`, async () => {
    assert.equal(COINGLASS_CALLS_PER_MINUTE, 30, "the fallback until CoinGlass states the key's limit: Hobbyist's documented 30");
    assert.equal(UPSTREAM_CALLS_PER_ROUTE_CALL, 6, "list + heatmap + ratio + open interest + the recorded list and history");
    assert.equal(MAX_CALLS_PER_MINUTE, COINGLASS_CALLS_PER_MINUTE - UPSTREAM_CALLS_PER_ROUTE_CALL);
    assert.ok(MAX_CALLS_PER_MINUTE + UPSTREAM_CALLS_PER_ROUTE_CALL <= COINGLASS_CALLS_PER_MINUTE);
    // A hundred coins CoinGlass does list, each a new selection whose
    // heatmap fails in a way that is not a rate limit — so nothing but the
    // ceiling can stop the calls.
    const many = Array.from({ length: 100 }, (_, i) => `C${i}`);
    fresh((url) => (url.pathname.endsWith("/supported-coins") ? ok(many) : new Response("down", { status: 503 })));
    let last: LiquidationsReply | null = null;
    for (const coin of many) last = await getLiquidations({ coin, exchange: "all", range: "24h" });
    assert.equal(calls.length, MAX_CALLS_PER_MINUTE, "the request past the ceiling in a minute is not made");
    assert.ok(last);
    assertFallback(last, REASON_BUDGET);
    clock += 61_000;
    await getLiquidations({ coin: "C99", exchange: "all", range: "24h" });
    assert.equal(calls.length, MAX_CALLS_PER_MINUTE + 1, "and asked again a minute later");
  });

  await check("a late extra is left out; the map is not held back for it", async () => {
    fresh((url) => (url.pathname.includes("long-short") ? new Promise<Response>(() => {}) : happy(url)));
    setLiquidationsDeadlineForCheck(0); // the extras get the 1 s minimum
    const t = realNow();
    const reply = await getLiquidations(BTC_BINANCE);
    assert.ok(realNow() - t < 3_000, "answered inside the deadline");
    assertClean(reply);
    assert.equal(reply.source.kind, "coinglass");
    assert.ok(reply.heat);
    assert.equal(reply.extras?.accountRatio, null, "the late ratio is absent, not a stand-in");
    assert.equal(reply.extras?.openInterestUsd, 11_029_862_954.91149, "the extra that was on time is kept");
  });

  await check("success is cached: 60 s for the map and ratio, 5 min for open interest", async () => {
    fresh(happy);
    await getLiquidations(BTC_BINANCE);
    clock += 59_000;
    await getLiquidations(BTC_BINANCE);
    assert.equal(calls.length, 4);
    clock += 2_000;
    await getLiquidations(BTC_BINANCE);
    assert.equal(calls.length, 6, "map and ratio asked again, the list and open interest still held");
    clock += 5 * 60_000;
    await getLiquidations(BTC_BINANCE);
    assert.equal(calls.filter((c) => c.path.includes("open-interest")).length, 2);
  });

  await check("concurrent calls share one fetch", async () => {
    let release: () => void = () => {};
    const gate = new Promise<void>((r) => (release = r));
    fresh(async (url) => {
      await gate;
      return happy(url);
    });
    const all = Promise.all(Array.from({ length: 6 }, () => getLiquidations(BTC_BINANCE)));
    await new Promise((r) => setImmediate(r));
    assert.equal(calls.length, 1, "six callers, one request in flight");
    release();
    const replies = await all;
    assert.equal(calls.length, 4, "and one each for the heatmap, the ratio and open interest");
    for (const r of replies) assert.equal(r.source.kind, "coinglass");
    assert.equal(replies[0].heat, replies[5].heat, "the same mapped heat");
  });

  await check("the cache is bounded", async () => {
    fresh(() => new Response("down", { status: 503 }));
    for (let i = 0; i < 260; i += 1) await getLiquidations({ coin: `C${i}`, exchange: "all", range: "24h" });
    const store = (globalThis as { __maxAiCoinglassCache?: Map<string, unknown> }).__maxAiCoinglassCache;
    assert.ok(store && store.size <= 200, `cache holds ${store?.size} entries`);
    assert.ok(![...(store?.keys() ?? [])].some((k) => k.includes(FAKE_KEY)), "the key is never part of a cache key");
  });

  await check("every per-selection read goes through the shared Data Cache: one request for every instance, reduced shape only", async () => {
    // A stand-in for Next's Data Cache with its semantics: one entry per key
    // parts, fresh for `revalidate` seconds, and a thrown load is not stored.
    const shared = new Map<string, { at: number; value: unknown }>();
    const keysSeen: string[][] = [];
    const fake: SharedCache = (load, keyParts, opts) => async () => {
      keysSeen.push(keyParts);
      assert.deepEqual(opts.tags, [COINGLASS_CACHE_TAG]);
      const k = JSON.stringify(keyParts);
      const hit = shared.get(k);
      if (hit && clock - hit.at < opts.revalidate * 1000) return structuredClone(hit.value) as Awaited<ReturnType<typeof load>>;
      const value = await load();
      shared.set(k, { at: clock, value: structuredClone(value) });
      return value;
    };
    setSharedCacheForCheck(fake);
    try {
      const heatCalls = () => calls.filter((c) => c.path.includes("/liquidation/")).length;
      fresh(happy);
      const a = await getLiquidations(BTC_BINANCE);
      assert.equal(a.source.kind, "coinglass");
      assert.equal(heatCalls(), 1);
      // Another instance: its own per-instance cache and ceiling are empty,
      // the Data Cache is not.
      fresh(happy);
      clock += 5_000;
      const b = await getLiquidations(BTC_BINANCE);
      assert.equal(b.source.kind, "coinglass");
      assert.equal(heatCalls(), 0, "a second instance asks CoinGlass for no heatmap");
      assert.equal(calls.length, 0, "nor for the ratio or the open interest");
      assert.deepEqual(b.extras, a.extras, "the extras come from the shared entries");
      assert.equal(b.fetchedAt, a.fetchedAt, "the time is when the map was READ, by whichever instance");
      assert.deepEqual(b.heat, a.heat);
      // What is stored and how it is keyed.
      assert.deepEqual(keysSeen[0], [COINGLASS_CACHE_TAG, "heat", "model2", "BTC", "binance", "24h"]);
      assert.ok(keysSeen.some((k) => JSON.stringify(k) === JSON.stringify([COINGLASS_CACHE_TAG, "ratio", "BTC", "binance", "24h"])));
      assert.ok(keysSeen.some((k) => JSON.stringify(k) === JSON.stringify([COINGLASS_CACHE_TAG, "oi", "BTC"])));
      const stored = JSON.stringify([...shared.values()]);
      for (const raw of ["y_axis", "liquidation_leverage_data", "price_candlesticks", "update_time", "\"code\"", "\"msg\""]) {
        assert.ok(!stored.includes(raw), `the raw payload's ${raw} is never stored`);
      }
      assert.ok(!stored.includes(FAKE_KEY) && !JSON.stringify(keysSeen).includes(FAKE_KEY), "the key is in no shared value or key");
      // Refreshed after the minute.
      fresh(happy);
      clock += 61_000;
      await getLiquidations(BTC_BINANCE);
      assert.equal(heatCalls(), 1, "asked again once the entry is a minute old");
      // A failure is never stored: the next instance asks for itself.
      const ETH = { coin: "ETH", exchange: "binance" as const, range: "1w" as const };
      fresh(() => Response.json({ code: "401", msg: UPSTREAM_MSG }));
      assertFallback(await getLiquidations(ETH), REASON_REFUSED);
      assert.ok(![...shared.keys()].some((k) => k.includes("ETH")), "a refused key is not in the shared cache");
      // ...except a heatmap the plan does not include: stored for the re-probe
      // window, so no other instance probes it again inside it.
      const refuse: Handler = (url) => (url.pathname.includes("/liquidation/") ? Response.json({ code: "403", msg: UPSTREAM_MSG }) : happy(url));
      fresh(refuse);
      assertNoMap(await getLiquidations(ETH), REASON_NOT_IN_PLAN);
      assert.ok([...shared.keys()].some((k) => k.includes("ETH") && k.includes("heat")), "the plan is in the shared cache");
      const planSeenAt = clock;
      fresh(happy);
      clock += 30_000;
      assertNoMap(await getLiquidations(ETH), REASON_NOT_IN_PLAN);
      assert.equal(calls.length, 0, "another instance spends no request on a heatmap the plan does not include (its extras are shared too)");
      // ...nor on another coin on the same endpoint (the plan is per endpoint).
      assertNoMap(await getLiquidations({ coin: "BTC", exchange: "binance", range: "1m" }), REASON_NOT_IN_PLAN);
      assert.equal(heatCalls(), 0);
      // Past the window it is asked again.
      fresh(happy);
      clock = planSeenAt + PLAN_TTL_MS + 1_000;
      assert.equal((await getLiquidations(ETH)).source.kind, "coinglass");
      assert.equal(heatCalls(), 1);
      // A shared entry too old to show (Next serves stale while it refreshes)
      // is not drawn: it is asked directly.
      const k = JSON.stringify([COINGLASS_CACHE_TAG, "heat", "model2", "BTC", "binance", "24h"]);
      const old = shared.get(k)!;
      shared.set(k, { at: clock, value: { ...(old.value as object), at: clock - 16 * 60_000 } });
      fresh(happy);
      const c = await getLiquidations(BTC_BINANCE);
      assert.equal(heatCalls(), 1);
      assert.equal(c.fetchedAt, clock);
    } finally {
      setSharedCacheForCheck(null);
    }
  });

  await check("a shared entry too old to show, refreshed by Next in the background, is that refresh — never 'unreadable'", async () => {
    // Next 15's unstable_cache on a STALE entry: hands the old value back at
    // once and starts the load in the background, synchronously up to its
    // first await (workUnitAsyncStorage.run).
    const shared = new Map<string, unknown>();
    const background: Promise<unknown>[] = [];
    const nextLike: SharedCache = (load, keyParts) => async () => {
      const k = JSON.stringify(keyParts);
      if (shared.has(k)) {
        const stale = structuredClone(shared.get(k)) as Awaited<ReturnType<typeof load>>;
        background.push(
          load().then(
            (v) => shared.set(k, structuredClone(v)),
            () => undefined
          )
        );
        return stale;
      }
      const value = await load();
      shared.set(k, structuredClone(value));
      return value;
    };
    setSharedCacheForCheck(nextLike);
    try {
      const heatCalls = () => calls.filter((c) => c.path.includes("/liquidation/")).length;
      const ETH_KRAKEN = { coin: "ETH", exchange: "kraken" as const, range: "1w" as const };
      fresh(happy);
      const first = await getLiquidations(ETH_KRAKEN);
      assert.equal(first.source.kind, "coinglass");
      // Twenty minutes on, nobody has viewed it; a new instance opens it.
      clock += 20 * 60_000;
      fresh(happy);
      const r = await getLiquidations(ETH_KRAKEN);
      await Promise.all(background);
      assert.equal(r.source.kind, "coinglass", "the background refresh's map, not a failure");
      assert.equal(r.fetchedAt, clock, "and it is the fresh one");
      assert.equal(heatCalls(), 1, "one heatmap request: the background refresh, not a second direct one");
    } finally {
      setSharedCacheForCheck(null);
    }
    // Outside Next there is no Data Cache: every other check here runs on
    // that path, asked directly.
    fresh(happy);
    assert.equal((await getLiquidations(BTC_BINANCE)).source.kind, "coinglass");
  });

  // ── Recorded liquidations (the Hobbyist plan's own figures) ─────────────────
  await check("recorded: the day's list as seen live — All is the sum of the rows, strings read, junk left out", () => {
    const rows = parseLiquidationExchangeList(liqListFixture());
    assert.ok(rows);
    assert.equal(rows.length, 11);
    const all = rows.find((r) => r.name === "All");
    const rest = rows.filter((r) => r.name !== "All");
    assert.equal(all?.long, 33_281_085);
    assert.equal(all?.short, 99_217_002);
    // The live check that "All" means all the listed venues (to a few dollars of rounding).
    assert.ok(Math.abs(rest.reduce((a, r) => a + r.long, 0) - 33_281_085) <= 2);
    assert.ok(Math.abs(rest.reduce((a, r) => a + r.short, 0) - 99_217_002) <= 2);
    assert.equal(rows.some((r) => r.name === "Kraken"), false, "no Kraken row live, so none here");
    const mixed = parseLiquidationExchangeList([
      { exchange: "Binance", longLiquidation_usd: "12208601.5", shortLiquidation_usd: "31598649" },
      { exchange: "<b>x</b>", longLiquidation_usd: 1, shortLiquidation_usd: 1 },
      { exchange: "OKX", longLiquidation_usd: -1, shortLiquidation_usd: 1 },
      { exchange: "Binance", longLiquidation_usd: 9, shortLiquidation_usd: 9 },
    ]);
    assert.deepEqual(mixed, [{ name: "Binance", long: 12_208_601.5, short: 31_598_649 }]);
    assert.equal(parseLiquidationExchangeList([]), null);
    assert.equal(parseLiquidationExchangeList({ All: 1 }), null);
  });

  await check("recorded: a history sums COMPLETE periods only, exactly the window, numbers or strings", () => {
    const now = clock + 76 * 60_000; // 76 minutes into a period, as live
    const live = historyFixture(43, now);
    const r = sumRecordedHistory(live, 42, HOUR4, now);
    assert.equal(r.kind, "ok");
    if (r.kind !== "ok") return;
    assert.equal(r.long, 42_000_000, "the period in progress (500M) is not in it");
    assert.equal(r.short, 84_000_000);
    assert.equal(r.end, Math.floor(now / HOUR4) * HOUR4, "the window ends where the newest complete period ends");
    // The per-pair history's names, its amounts as strings, its times in seconds.
    const pair = live.map((x) => ({
      time: x.time / 1000,
      long_liquidation_usd: String(x.aggregated_long_liquidation_usd),
      short_liquidation_usd: String(x.aggregated_short_liquidation_usd),
    }));
    assert.deepEqual(sumRecordedHistory(pair, 42, HOUR4, now), r);
    // Not enough history for the range: never a smaller window passed off as it.
    assert.equal(sumRecordedHistory(historyFixture(30, now), 42, HOUR4, now).kind, "short");
    // A hole in the periods, a bad amount, not an array.
    assert.equal(sumRecordedHistory(live.filter((_, i) => i !== 10), 41, HOUR4, now).kind, "unreadable");
    assert.equal(sumRecordedHistory([{ ...live[0], aggregated_long_liquidation_usd: "x" }], 1, HOUR4, now).kind, "unreadable");
    assert.equal(sumRecordedHistory({ data: [] }, 1, HOUR4, now).kind, "unreadable");
  });

  await check("recorded: All 24h is CoinGlass's own All row, in dollars, one list request; past liquidations in the wording", async () => {
    fresh(happy);
    const r = await getRecordedLiquidations({ coin: "BTC", exchange: "all", range: "24h" });
    assert.equal(r.kind, "ok");
    if (r.kind !== "ok") return;
    assert.equal(r.value.longUsd, 33_281_085);
    assert.equal(r.value.shortUsd, 99_217_002);
    assert.equal(r.value.window, "24h");
    assert.equal(r.value.asOfFrom, "fetch", "the day's list carries no time of its own");
    assert.equal(r.value.asOf, clock);
    assert.equal(r.value.venues, 10);
    assert.match(r.value.what, /recorded as liquidated across the 10 exchanges/);
    assert.match(r.value.what, /not levels where liquidations would sit/);
    assert.deepEqual(calls, [{ path: "/api/futures/supported-coins", params: {}, key: FAKE_KEY }, { path: "/api/futures/liquidation/exchange-list", params: { symbol: "BTC", range: "1d" }, key: FAKE_KEY }], "the coin list (once a day), then the day's list");
    // The same list serves every exchange's day: no second request.
    const b = await getRecordedLiquidations({ coin: "BTC", exchange: "binance", range: "24h" });
    assert.ok(b.kind === "ok" && b.value.longUsd === 12_208_601 && b.value.venues === null);
    const h = await getRecordedLiquidations({ coin: "BTC", exchange: "hyperliquid", range: "24h" });
    assert.ok(h.kind === "ok" && h.value.shortUsd === 31_282_937);
    assert.ok(h.kind === "ok" && !h.value.what.includes("Hyperliquid") && h.value.what.includes("the selected exchange"), "the venue is never named in a sentence");
    assert.equal(calls.length, 2);
  });

  await check("recorded: a week on one exchange is its 42 complete four-hour periods, stamped by CoinGlass", async () => {
    fresh(happy);
    const r = await getRecordedLiquidations({ coin: "BTC", exchange: "binance", range: "1w" });
    assert.equal(r.kind, "ok");
    if (r.kind !== "ok") return;
    assert.equal(r.value.longUsd, 42_000_000);
    assert.equal(r.value.shortUsd, 84_000_000);
    assert.equal(r.value.window, "1w");
    assert.equal(r.value.asOfFrom, "source");
    assert.equal(r.value.asOf, Math.floor(clock / HOUR4) * HOUR4);
    assert.equal(r.value.venues, null);
    // One exchange's week never reads the day's list: its own history, directly.
    assert.deepEqual(
      calls.map((c) => c.path),
      ["/api/futures/supported-coins", "/api/futures/liquidation/aggregated-history"]
    );
    assert.deepEqual(calls[1].params, { exchange_list: "Binance", symbol: "BTC", interval: "4h", limit: "43" });
    // A month across every exchange: the standing roster (the day's ten
    // venues), never "All" (it returns nothing live).
    const m = await getRecordedLiquidations({ coin: "BTC", exchange: "all", range: "1m" });
    assert.ok(m.kind === "ok" && m.value.longUsd === 180_000_000 && m.value.venues === 10);
    assert.ok(m.kind === "ok" && m.value.what.includes("summed over 10 exchanges CoinGlass tracks"));
    const asked = calls.find((c) => c.path.endsWith("aggregated-history") && c.params.limit === "181");
    assert.equal(asked?.params.exchange_list, LIVE_LIST.slice(1).map(([n]) => n).join(","));
    assert.ok(!asked?.params.exchange_list.split(",").includes("All"));
  });

  await check("recorded: a quiet day does not shrink the week — the week's exchanges never come from the day's list", async () => {
    // A day in which Binance and OKX recorded nothing (CoinGlass then leaves
    // their rows out), plus a venue the roster does not know.
    const quiet = () =>
      ok([
        ...liqListFixture().filter((r) => r.exchange !== "Binance" && r.exchange !== "OKX"),
        { exchange: "NewVenue", liquidation_usd: 3, longLiquidation_usd: 1, shortLiquidation_usd: 2 },
      ]);
    fresh((url) => (url.pathname.endsWith("/liquidation/exchange-list") ? quiet() : happy(url)));
    // The day: Binance has no row today, so its day is "no data"...
    assert.equal((await getRecordedLiquidations({ coin: "BTC", exchange: "binance", range: "24h" })).kind, "none");
    // ...but its week is its history, which exists.
    const w = await getRecordedLiquidations({ coin: "BTC", exchange: "binance", range: "1w" });
    assert.ok(w.kind === "ok" && w.value.longUsd === 42_000_000);
    // Every exchange's week still asks Binance and OKX, and the new venue too.
    const a = await getRecordedLiquidations({ coin: "BTC", exchange: "all", range: "1w" });
    assert.ok(a.kind === "ok" && a.value.venues === 11);
    const asked = calls.find((c) => c.path.endsWith("aggregated-history") && c.params.exchange_list.includes(","))!;
    const names = asked.params.exchange_list.split(",");
    for (const n of ["Binance", "OKX", "NewVenue"]) assert.ok(names.includes(n), `${n} is asked`);
    // The day's list down: the week across every exchange still answers on the roster.
    fresh((url) => (url.pathname.endsWith("/liquidation/exchange-list") ? Response.json({ code: "500", msg: UPSTREAM_MSG }) : happy(url)));
    const r = await getRecordedLiquidations({ coin: "BTC", exchange: "all", range: "1m" });
    assert.ok(r.kind === "ok" && r.value.venues === 10);
  });

  await check("recorded: a coin CoinGlass does not list spends no recorded request, whatever the range", async () => {
    fresh(happy);
    for (let i = 0; i < 6; i += 1) {
      for (const range of ["24h", "1w", "1m"] as const) {
        for (const exchange of ["all", "binance"] as const) {
          const r = await getRecordedLiquidations({ coin: `ZZ${String(i).padStart(4, "0")}`, exchange, range });
          assert.equal(r.kind, "none");
        }
      }
    }
    assert.equal(calls.filter((c) => c.path.endsWith("/liquidation/exchange-list")).length, 0, "no exchange-list request");
    assert.equal(calls.filter((c) => c.path.endsWith("aggregated-history")).length, 0, "no history request");
    assert.deepEqual(calls.map((c) => c.path), ["/api/futures/supported-coins"], "only the day-cached coin list, once");
    // A coin list that cannot be read is not the answer: the read goes on.
    fresh((url) => (url.pathname.endsWith("/supported-coins") ? ok({ not: "an array" }) : happy(url)));
    assert.equal((await getRecordedLiquidations({ coin: "BTC", exchange: "all", range: "24h" })).kind, "ok");
    // A refused coin list is the answer (it holds for every endpoint).
    fresh((url) => (url.pathname.endsWith("/supported-coins") ? Response.json({ code: "401", msg: UPSTREAM_MSG }) : happy(url)));
    assert.deepEqual(await getRecordedLiquidations({ coin: "BTC", exchange: "all", range: "24h" }), { kind: "failed", reason: REASON_REFUSED });
  });

  await check("recorded: Kraken has no row and an empty history live, so every range is 'no data'", async () => {
    fresh(happy);
    for (const range of ["24h", "1w", "1m"] as const) {
      assert.deepEqual(await getRecordedLiquidations({ coin: "BTC", exchange: "kraken", range }), {
        kind: "none",
        reason: "CoinGlass has no Kraken liquidation data for BTC",
      });
    }
    // The day from the list; the week and the month from Kraken's own (empty) history.
    assert.deepEqual(
      calls.filter((c) => c.path.endsWith("aggregated-history")).map((c) => c.params.exchange_list),
      ["Kraken", "Kraken"]
    );
  });

  await check("recorded: failures and gaps — 500 (as range=7d answers), refusal, short history, no key", async () => {
    fresh((url) => (url.pathname.endsWith("/liquidation/exchange-list") ? Response.json({ code: "500", msg: UPSTREAM_MSG }) : happy(url)));
    assert.deepEqual(await getRecordedLiquidations({ coin: "BTC", exchange: "all", range: "24h" }), { kind: "failed", reason: REASON_NO_ANSWER });
    fresh((url) => (url.pathname.endsWith("aggregated-history") ? Response.json({ code: "401", msg: UPSTREAM_MSG }) : happy(url)));
    assert.deepEqual(await getRecordedLiquidations({ coin: "BTC", exchange: "binance", range: "1m" }), { kind: "failed", reason: REASON_REFUSED });
    fresh((url) => (url.pathname.endsWith("aggregated-history") ? ok(historyFixture(20, Date.now())) : happy(url)));
    assert.equal((await getRecordedLiquidations({ coin: "BTC", exchange: "binance", range: "1m" })).kind, "none", "twenty periods are not a month");
    fresh(happy, null);
    assert.deepEqual(await getRecordedLiquidations({ coin: "BTC", exchange: "all", range: "24h" }), { kind: "none", reason: REASON_NOT_CONNECTED });
    assert.equal(calls.length, 0);
    fresh(happy);
    assert.deepEqual(await getRecordedLiquidations({ coin: "btc", exchange: "all", range: "24h" }), { kind: "failed", reason: REASON_BAD_REQUEST });
    assert.equal(calls.length, 0);
  });

  await check("Hobbyist as live: the heatmap refused (401 Upgrade plan) — totals, ratio and open interest still answer", async () => {
    const hobbyist: Handler = (url) => {
      if (url.pathname.includes("heatmap")) return Response.json({ code: "401", msg: UPSTREAM_MSG });
      if (url.pathname.startsWith("/api/hyperliquid/")) return Response.json({ code: "401", msg: UPSTREAM_MSG });
      if (url.pathname.includes("long-short") && url.searchParams.get("interval") === "1h") {
        return Response.json({ code: "403", msg: UPSTREAM_MSG });
      }
      return happy(url);
    };
    fresh(hobbyist);
    const reply = await getLiquidations(BTC_BINANCE);
    assertNoMap(reply, REASON_NOT_IN_PLAN);
    assert.ok(reply.extras?.accountRatio, "the ratio at 4h is served");
    assert.equal(reply.extras.openInterestUsd, 11_029_862_954.91149);
    const rec = await getRecordedLiquidations(BTC_BINANCE);
    assert.ok(rec.kind === "ok" && rec.value.longUsd === 12_208_601, "the recorded totals do not wait on the map");
    // The ratio refused for its interval (403, as 1h is live): absent, and nothing else is lost.
    fresh((url) => (url.pathname.includes("long-short") ? Response.json({ code: "403", msg: UPSTREAM_MSG }) : hobbyist(url)));
    const r2 = await getLiquidations(BTC_BINANCE);
    assertNoMap(r2, REASON_NOT_IN_PLAN);
    assert.equal(r2.extras?.accountRatio, null);
    assert.equal(r2.extras?.openInterestUsd, 11_029_862_954.91149);
    // Hyperliquid: no ratio request at all on this plan.
    fresh(hobbyist);
    await getLiquidations({ coin: "BTC", exchange: "hyperliquid", range: "1m" });
    assert.equal(calls.some((c) => c.path.startsWith("/api/hyperliquid/")), false);
  });

  await check("recorded figures go through the shared Data Cache as reduced values only", async () => {
    const shared = new Map<string, { at: number; value: unknown }>();
    const fake: SharedCache = (load, keyParts, opts) => async () => {
      const k = JSON.stringify(keyParts);
      const hit = shared.get(k);
      if (hit && clock - hit.at < opts.revalidate * 1000) return structuredClone(hit.value) as Awaited<ReturnType<typeof load>>;
      const value = await load();
      shared.set(k, { at: clock, value: structuredClone(value) });
      return value;
    };
    setSharedCacheForCheck(fake);
    try {
      fresh(happy);
      await getRecordedLiquidations({ coin: "BTC", exchange: "all", range: "1w" });
      assert.equal(calls.length, 3, "the coin list, the day's list and the history");
      fresh(happy); // another instance
      const r = await getRecordedLiquidations({ coin: "BTC", exchange: "all", range: "1w" });
      assert.equal(r.kind, "ok");
      assert.equal(calls.length, 0, "no request from the second instance");
      assert.ok(shared.has(JSON.stringify([COINGLASS_CACHE_TAG, "liqlist", "BTC"])));
      assert.ok(shared.has(JSON.stringify([COINGLASS_CACHE_TAG, "rec", "4h", "BTC", "all", "1w"])));
      const stored = JSON.stringify([...shared.values()]);
      for (const raw of ["longLiquidation_usd", "aggregated_long_liquidation_usd", '"code"', '"msg"']) {
        assert.ok(!stored.includes(raw), `${raw} is never stored`);
      }
      assert.ok(!stored.includes(FAKE_KEY));
    } finally {
      setSharedCacheForCheck(null);
    }
  });

  await check("it never throws, whatever fetch does", async () => {
    fresh(() => {
      throw "not even an Error";
    });
    assertFallback(await getLiquidations(BTC_BINANCE), REASON_NO_ANSWER);
    fresh(() => ok({ y_axis: [1, 2], price_candlesticks: [[1, "1", "1", "1", "1"]], liquidation_leverage_data: [[0, 0, Number.MAX_VALUE], [0, 0, Number.MAX_VALUE]] }));
    const r = await getLiquidations(BTC_BINANCE);
    assertClean(r);
    assert.equal(r.heat, null, "a grid with nothing to quote is not drawn");
  });

  await check("sample heatmap: the same fixture, rebuilt around a coin's mark and now, maps and lands on the price, and never names CoinGlass", async () => {
    const { sampleHeatmap, SAMPLE_ASSUMPTIONS } = await import("./heatmapSample");
    const { SAMPLE_SOURCE_LABEL } = await import("./sampleMode");
    assert.match(SAMPLE_SOURCE_LABEL, /^Sample/, "it names itself a sample");
    assert.doesNotMatch(SAMPLE_SOURCE_LABEL, /CoinGlass/, "never CoinGlass");
    const now = 1_800_000_123_456;
    const m = sampleHeatmap({ coin: "ETH", exchange: "all", range: "24h" }, 3_000, now);
    assert.equal(m.kind, "ok");
    if (m.kind !== "ok") return;
    assert.ok(Math.abs(m.heat.markPx - 3_000) < 1e-6, "the newest close is the coin's mark");
    const slot = Math.floor(now / 1000 / 300) * 300;
    assert.equal(m.heat.times[m.heat.times.length - 1], slot, "the newest column is the current five-minute candle");
    assert.equal(m.heat.timeEnd, slot + 300);
    assert.equal(m.heat.cells.length, m.heat.times.length * m.heat.prices.length);
    assert.deepEqual(m.heat.assumptions, SAMPLE_ASSUMPTIONS, "the mapper's CoinGlass notes are replaced");
    assert.ok(m.heat.assumptions.every((a) => !/^This is CoinGlass/.test(a)));
    // The default fixture is the check's, byte for byte.
    assert.deepEqual(documentedHeatmapFixture({ t0: FIXTURE_T0, scale: 1 }), heatmapFixture());
  });

  Date.now = realNow;
  delete process.env.COINGLASS_API_KEY;
  console.log(`\n${passed} checks passed`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
