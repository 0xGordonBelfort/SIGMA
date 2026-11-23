// Runnable self-check for the source registry and the CoinGlass adapter:
//   NODE_OPTIONS=--conditions=react-server npx tsx src/features/max-ai/liquidations/registry.check.ts
// (the condition lets `import "server-only"` load outside Next).
//
// It must never touch the network (global fetch is replaced with one that
// fails the run) and never read a real key: the one used is the literal
// placeholder below. The CoinGlass replies are stand-ins in the client's own
// reduced shape, not recorded payloads; the recorded figures are the live
// Hobbyist reply's (2026-11-23), rounded.
import assert from "node:assert/strict";
import type { LiquidationHeat } from "../core/analysisTypes";
import { ESTIMATE_SOURCE_LABEL, resetChainCacheForCheck, resolveLiquidations } from "./chain";
import {
  ESTIMATE_LABEL,
  REASON_NOT_CONNECTED,
  REASON_NOT_IN_PLAN,
  REASON_RATE_LIMIT,
  REASON_REFUSED,
  reasonNoData,
  resetLiquidationsCacheForCheck,
  type LiquidationsReply,
  type RecordedReply,
} from "./coinglass";
import { coinglassSource } from "./coinglassSource";
import { getLiquidationsResponse, liquidationSources } from "./registry";
import type { SourceQuery } from "./source";

globalThis.fetch = (() => {
  throw new Error("the registry check must not touch the network");
}) as typeof fetch;

const FAKE_KEY = "check-placeholder-not-a-real-key";
const Q: SourceQuery = { coin: "BTC", exchange: "binance", range: "24h" };
const signal = new AbortController().signal;

const HEAT = { estimated: true, range: "24h", longUsd: 4_000_000, shortUsd: 1_000_000 } as unknown as LiquidationHeat;
const served = (fetchedAt: number): LiquidationsReply => ({
  heat: HEAT,
  extras: { accountRatio: null, openInterestUsd: null, openInterestWhat: null },
  source: { kind: "coinglass", network: "mainnet", label: "Data Source: CoinGlass · Binance BTCUSDT", fallbackReason: null, url: "https://www.coinglass.com" },
  fetchedAt,
});
/** The recorded figures in the client's reduced shape (the live Binance day, rounded). */
const RECORDED_WHAT =
  "BTC futures positions recorded as liquidated on Binance, in CoinGlass's last 24 hours, in US dollars. Positions already closed out — not levels where liquidations would sit.";
const recordedOk = (asOf: number, over: Partial<Extract<RecordedReply, { kind: "ok" }>["value"]> = {}): RecordedReply => ({
  kind: "ok",
  value: { longUsd: 12_208_601, shortUsd: 31_598_649, window: "24h", asOf, asOfFrom: "fetch", venues: null, what: RECORDED_WHAT, ...over },
});
const recordedNone = (reason: string) => async (): Promise<RecordedReply> => ({ kind: "none", reason });
const fellBack = (fallbackReason: string): LiquidationsReply => ({
  heat: null,
  extras: null,
  source: { kind: "estimate", network: "testnet", label: ESTIMATE_LABEL, fallbackReason },
});

let passed = 0;
async function test(name: string, run: () => Promise<void> | void) {
  resetChainCacheForCheck();
  resetLiquidationsCacheForCheck();
  await run();
  passed += 1;
  console.log(`ok  ${name}`);
}

async function main() {
  await test("the registry follows configuration: no key, no source", () => {
    assert.deepEqual(liquidationSources({}), []);
    assert.deepEqual(liquidationSources({ COINGLASS_API_KEY: "" }), []);
    assert.deepEqual(liquidationSources({ COINGLASS_API_KEY: "   " }), []);
    // No free source is wired, so its URL variable alone adds nothing.
    assert.deepEqual(liquidationSources({ LIQUIDATION_FREE_API_URL: "https://example.invalid" }), []);
  });

  await test("a key swaps CoinGlass in, first", () => {
    const list = liquidationSources({ COINGLASS_API_KEY: FAKE_KEY });
    assert.equal(list.length, 1);
    assert.equal(list[0].id, "coinglass");
    assert.equal(list[0].label, "CoinGlass");
    assert.equal(list[0].perExchange, true);
    assert.ok(!JSON.stringify(list).includes(FAKE_KEY), "the key is never held by the registry");
  });

  await test("the two estimate labels are the same words", () => {
    assert.equal(ESTIMATE_SOURCE_LABEL, ESTIMATE_LABEL);
  });

  await test("with no key the route's reply names the estimate, sends no number and makes no request", async () => {
    const had = process.env.COINGLASS_API_KEY;
    delete process.env.COINGLASS_API_KEY;
    try {
      const r = await getLiquidationsResponse(Q);
      assert.equal(r.heat, null);
      assert.deepEqual(r.source, { kind: "estimate", network: "testnet", label: ESTIMATE_LABEL, fallbackReason: REASON_NOT_CONNECTED });
      assert.equal(r.totals.estimated, true);
      assert.equal(r.totals.longUsd, null);
      assert.equal(r.totals.shortUsd, null);
      assert.equal(r.totals.asOf, null);
      assert.equal(r.totals.stale, false);
      assert.equal(r.totals.source.label, "Sigma estimate");
      assert.equal(r.heatmap.estimated, true);
      assert.equal(r.heatmap.source.id, "sigma-estimate");
      assert.equal(r.perExchange, false);
    } finally {
      if (had !== undefined) process.env.COINGLASS_API_KEY = had;
    }
  });

  await test("CoinGlass adapter: totals are the RECORDED liquidations in dollars, apart from the map", async () => {
    const at = Date.now() - 20_000;
    const src = coinglassSource(async () => served(at), async () => recordedOk(at));
    const totals = await src.fetchTotals(Q, signal);
    assert.deepEqual(totals, {
      kind: "ok",
      value: {
        longUsd: 12_208_601,
        shortUsd: 31_598_649,
        unit: "usd",
        basis: "recorded",
        venues: null,
        asOf: at,
        asOfFrom: "fetch",
        window: "24h",
        what: RECORDED_WHAT,
      },
    });
    const map = await src.fetchHeatmap?.(Q, signal);
    assert.ok(map && map.kind === "ok");
    assert.equal(map.value.heat, HEAT);
    assert.equal(map.value.asOf, at);
    assert.equal(map.value.source.kind, "coinglass");
  });

  await test("CoinGlass adapter: 'no data' is none; a refusal or a rate limit is a failure", async () => {
    const noData = reasonNoData("kraken", "BTC");
    const map = async () => fellBack(noData);
    assert.deepEqual(await coinglassSource(map, recordedNone(noData)).fetchTotals(Q, signal), { kind: "none", reason: noData });
    assert.deepEqual(await coinglassSource(map, recordedNone(REASON_NOT_CONNECTED)).fetchTotals(Q, signal), { kind: "none", reason: REASON_NOT_CONNECTED });
    assert.deepEqual(await coinglassSource(map, async () => ({ kind: "failed", reason: REASON_REFUSED })).fetchTotals(Q, signal), {
      kind: "failed",
      error: REASON_REFUSED,
    });
    assert.deepEqual(await coinglassSource(map).fetchHeatmap?.(Q, signal), { kind: "none", reason: noData });
    assert.deepEqual(await coinglassSource(async () => fellBack(REASON_REFUSED)).fetchHeatmap?.(Q, signal), { kind: "failed", error: REASON_REFUSED });
    // A plan without the heatmap is "nothing for this", not a failure: the
    // estimate is shown quietly and no kept value is marked stale.
    assert.deepEqual(await coinglassSource(async () => fellBack(REASON_NOT_IN_PLAN)).fetchHeatmap?.(Q, signal), { kind: "none", reason: REASON_NOT_IN_PLAN });
    assert.deepEqual(await coinglassSource(async () => fellBack(REASON_RATE_LIMIT)).fetchHeatmap?.(Q, signal), { kind: "failed", error: REASON_RATE_LIMIT });
    // A map with no read time cannot be given a "last updated", so it is not served.
    const untimed = { ...served(0), fetchedAt: undefined };
    assert.equal((await coinglassSource(async () => untimed).fetchHeatmap?.(Q, signal))?.kind, "failed");
  });

  await test("through the chain: CoinGlass serves, then is rate limited — the kept map is shown stale", async () => {
    const t0 = Date.now();
    let clock = t0;
    let limited = false;
    const src = coinglassSource(
      async () => (limited ? fellBack(REASON_RATE_LIMIT) : served(t0 - 1_000)),
      async () => (limited ? { kind: "failed", reason: REASON_RATE_LIMIT } : recordedOk(t0 - 1_000))
    );
    const first = await resolveLiquidations(Q, [src], { now: () => clock });
    assert.equal(first.source.kind, "coinglass");
    assert.equal(first.heat, HEAT);
    assert.deepEqual(first.heatmap, {
      source: { id: "coinglass", label: "CoinGlass" },
      estimated: false,
      asOf: t0 - 1_000,
      asOfFrom: "fetch",
      stale: false,
      url: "https://www.coinglass.com",
    });
    assert.equal(first.totals.unit, "usd");
    assert.equal(first.totals.basis, "recorded");
    assert.equal(first.totals.estimated, false);
    assert.equal(first.totals.venues, null);
    assert.equal(first.perExchange, true);
    limited = true;
    clock = t0 + 31_000;
    const second = await resolveLiquidations(Q, [src], { now: () => clock });
    assert.equal(second.heat, HEAT);
    assert.equal(second.heatmap.stale, true);
    assert.equal(second.heatmap.error, REASON_RATE_LIMIT);
    assert.equal(second.heatmap.asOf, t0 - 1_000);
    assert.equal(second.totals.stale, true);
  });

  await test("through the chain: CoinGlass has no data for the selection — the estimate, the reason, the control stays usable", async () => {
    const reason = reasonNoData("kraken", "BTC");
    const r = await resolveLiquidations({ ...Q, exchange: "kraken" }, [coinglassSource(async () => fellBack(reason), recordedNone(reason))]);
    assert.deepEqual(r.source, { kind: "estimate", network: "testnet", label: ESTIMATE_LABEL, fallbackReason: reason });
    assert.equal(r.totals.estimated, true);
    assert.equal(r.totals.error, reason);
    assert.equal(r.heatmap.error, reason);
    assert.equal(r.perExchange, true);
  });

  await test("through the chain: a plan without the heatmap (or a range it does not serve) — the estimate, quietly, never a kept map", async () => {
    const t0 = 1_795_000_000_000;
    let clock = t0;
    let planCovers = true;
    const src = coinglassSource(async () => (planCovers ? served(t0 - 1_000) : fellBack(REASON_NOT_IN_PLAN)), recordedNone("none here"));
    const first = await resolveLiquidations(Q, [src], { now: () => clock });
    assert.equal(first.heat, HEAT);
    planCovers = false;
    clock = t0 + 31_000;
    const r = await resolveLiquidations({ ...Q, range: "1m" }, [src], { now: () => clock });
    assert.equal(r.heat, null, "the chart's bands fall back to Sigma's estimate");
    assert.deepEqual(r.source, { kind: "estimate", network: "testnet", label: ESTIMATE_LABEL, fallbackReason: REASON_NOT_IN_PLAN });
    assert.equal(r.heatmap.stale, false, "nothing is marked stale");
    assert.equal(r.totals.estimated, true);
    // The selection that WAS served: the kept map is not shown either.
    const same = await resolveLiquidations(Q, [src], { now: () => clock });
    assert.equal(same.heat, null);
    assert.equal(same.source.fallbackReason, REASON_NOT_IN_PLAN);
  });

  await test("through the chain on Hobbyist: no map, but the recorded totals, the ratio and open interest reach the reply", async () => {
    const t0 = 1_795_000_000_000;
    const extras = {
      accountRatio: { long: 67, short: 33, what: "Accounts net long against accounts net short on Binance BTCUSDT." },
      openInterestUsd: 11_029_862_954,
      openInterestWhat: "BTC futures open interest on Binance.",
    };
    const src = coinglassSource(async () => ({ ...fellBack(REASON_NOT_IN_PLAN), extras }), async () => recordedOk(t0 - 1_000));
    const r = await resolveLiquidations(Q, [src], { now: () => t0 });
    assert.equal(r.heat, null, "the bands stay Sigma's estimate");
    assert.equal(r.source.fallbackReason, REASON_NOT_IN_PLAN);
    assert.equal(r.heatmap.estimated, true);
    assert.equal(r.totals.estimated, false);
    assert.equal(r.totals.basis, "recorded");
    assert.equal(r.totals.unit, "usd");
    assert.equal(r.totals.longUsd, 12_208_601);
    assert.equal(r.totals.what, RECORDED_WHAT);
    assert.equal(r.totals.url, "https://www.coinglass.com");
    assert.deepEqual(r.extras, extras);
    // A recorded week stamped up to four hours back is still current.
    resetChainCacheForCheck();
    const week = recordedOk(t0 - 4 * 3_600_000, { window: "1w", asOfFrom: "source" });
    const w = await resolveLiquidations({ ...Q, range: "1w" }, [coinglassSource(async () => fellBack(REASON_NOT_IN_PLAN), async () => week)], {
      now: () => t0,
    });
    assert.equal(w.totals.estimated, false);
    assert.equal(w.totals.asOf, t0 - 4 * 3_600_000);
    // A day older than that is a history that stopped: not shown as current.
    resetChainCacheForCheck();
    const old = recordedOk(t0 - 24 * 3_600_000, { window: "1w", asOfFrom: "source" });
    const o = await resolveLiquidations({ ...Q, range: "1w" }, [coinglassSource(async () => fellBack(REASON_NOT_IN_PLAN), async () => old)], {
      now: () => t0,
    });
    assert.equal(o.totals.estimated, true);
  });

  console.log(`\n${passed} registry checks passed`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
