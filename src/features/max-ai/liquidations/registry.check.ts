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
import { MIDS_FAIL_MS, MIDS_FRESH_MS, heatmapSampleSource, mainnetMid, resetSampleMidsForCheck } from "./heatmapSample";
import { getLiquidationsResponse, liquidationSources, sourcesForRequest } from "./registry";
import { SAMPLE_SOURCE_ID, SAMPLE_SOURCE_LABEL, SAMPLE_SOURCE_NAME } from "./sampleMode";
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

  // ── The SAMPLE heatmap (the Data switch) ───────────────────────────────────
  const sampleAt = (mark: number | null) => heatmapSampleSource(async () => mark);
  const hobbyistExtras = {
    accountRatio: { long: 67, short: 33, what: "Accounts net long against accounts net short on Binance BTCUSDT." },
    openInterestUsd: 11_029_862_954,
    openInterestWhat: "BTC futures open interest on Binance.",
  };

  await test("registry ordering: the sample is first only when asked for, never in a real request", () => {
    const cg = coinglassSource(async () => served(Date.now()), async () => recordedOk(Date.now()));
    const sample = sampleAt(80_000);
    assert.deepEqual(sourcesForRequest([cg], undefined, sample).map((s) => s.id), ["coinglass"]);
    assert.deepEqual(sourcesForRequest([cg], { sample: false }, sample).map((s) => s.id), ["coinglass"]);
    assert.deepEqual(sourcesForRequest([cg], { sample: true }, sample).map((s) => s.id), [SAMPLE_SOURCE_ID, "coinglass"]);
    assert.deepEqual(sourcesForRequest([], { sample: true }, sample).map((s) => s.id), [SAMPLE_SOURCE_ID]);
    assert.deepEqual(sourcesForRequest([], {}, sample), []);
    // The default sample source is the real module's, flagged as a sample.
    const [def] = sourcesForRequest([], { sample: true });
    assert.equal(def.id, SAMPLE_SOURCE_ID);
    assert.equal(def.sample, true);
    assert.equal(def.label, SAMPLE_SOURCE_NAME);
    assert.equal(def.url, undefined, "no CoinGlass attribution link");
  });

  await test("sample through the chain: the map is the sample, named as one; the recorded totals and the extras stay CoinGlass's", async () => {
    const t0 = Date.now();
    const cg = coinglassSource(async () => ({ ...fellBack(REASON_NOT_IN_PLAN), extras: hobbyistExtras }), async () => recordedOk(t0 - 1_000));
    const r = await resolveLiquidations(Q, [sampleAt(80_000), cg], { now: () => t0 });
    assert.ok(r.heat !== null, "the sample map is drawn");
    assert.equal(r.source.kind, "coinglass", "drawn as an outside map");
    assert.equal(r.source.sample, true);
    assert.equal(r.source.label, SAMPLE_SOURCE_LABEL);
    assert.equal(r.source.url, undefined);
    assert.doesNotMatch(r.source.label, /CoinGlass/);
    assert.deepEqual(r.heatmap.source, { id: SAMPLE_SOURCE_ID, label: SAMPLE_SOURCE_NAME });
    assert.equal(r.heatmap.url, undefined);
    assert.equal(r.totals.source.id, "coinglass", "the Liquidated row is the real figure");
    assert.equal(r.totals.basis, "recorded");
    assert.equal(r.totals.longUsd, 12_208_601);
    assert.deepEqual(r.extras, hobbyistExtras, "the extras are the real source's, never the sample's");
    assert.equal(r.perExchange, true, "the sample does not change whether the real sources split");
  });

  await test("sample with no key: the map is the sample, the totals name the estimate with the not-connected reason", async () => {
    const r = await resolveLiquidations(Q, [sampleAt(80_000)], { noSourceReason: REASON_NOT_CONNECTED });
    assert.equal(r.source.sample, true);
    assert.equal(r.totals.estimated, true);
    assert.equal(r.totals.error, REASON_NOT_CONNECTED);
    assert.equal(r.perExchange, false);
  });

  await test("caches: a sample answer is never served to a real request for the same selection", async () => {
    const t0 = Date.now();
    const cg = coinglassSource(async () => fellBack(REASON_NOT_IN_PLAN), async () => recordedOk(t0 - 1_000));
    const sampled = await resolveLiquidations(Q, [sampleAt(80_000), cg], { now: () => t0 });
    assert.equal(sampled.source.sample, true);
    // Same selection, same moment (inside the chain's fresh window), real list.
    const real = await resolveLiquidations(Q, sourcesForRequest([cg], { sample: false }), { now: () => t0 + 1 });
    assert.equal(real.heat, null, "the real request gets no map, not the cached sample");
    assert.equal(real.source.sample, undefined);
    assert.equal(real.source.kind, "estimate");
    assert.equal(real.source.fallbackReason, REASON_NOT_IN_PLAN);
    // And back: the real answer does not stand in for the sample either.
    const again = await resolveLiquidations(Q, [sampleAt(80_000), cg], { now: () => t0 + 2 });
    assert.equal(again.source.sample, true);
  });

  await test("caches: with CoinGlass serving its own map, Real and Sample each get their own map", async () => {
    const t0 = Date.now();
    const cg = coinglassSource(async () => served(t0 - 1_000), async () => recordedOk(t0 - 1_000));
    const real1 = await resolveLiquidations(Q, [cg], { now: () => t0 });
    assert.equal(real1.heat, HEAT);
    const sampled = await resolveLiquidations(Q, [sampleAt(80_000), cg], { now: () => t0 + 1 });
    assert.notEqual(sampled.heat, HEAT);
    assert.equal(sampled.source.sample, true);
    assert.equal(sampled.totals.source.id, "coinglass");
    const real2 = await resolveLiquidations(Q, [cg], { now: () => t0 + 2 });
    assert.equal(real2.heat, HEAT);
    assert.equal(real2.source.sample, undefined);
    assert.equal(real2.source.url, "https://www.coinglass.com");
  });

  await test("sample with no mainnet price: no map from it, the chain moves on to the real map", async () => {
    const t0 = Date.now();
    const cg = coinglassSource(async () => served(t0 - 1_000), async () => recordedOk(t0 - 1_000));
    const r = await resolveLiquidations(Q, [sampleAt(null), cg], { now: () => t0 });
    assert.equal(r.heat, HEAT);
    assert.equal(r.source.sample, undefined, "a real map is never labelled a sample");
  });

  await test("sample price: one allMids read serves every coin for a while, concurrent callers share it, failures back off", async () => {
    resetSampleMidsForCheck();
    let reads = 0;
    let clock = 1_000_000;
    let fail = false;
    const read = async () => {
      reads += 1;
      return fail ? null : { BTC: "80000.5", ETH: "3000", JUNK: "-1" };
    };
    const now = () => clock;
    const [a, b] = await Promise.all([mainnetMid("BTC", now, read), mainnetMid("ETH", now, read)]);
    assert.equal(a, 80_000.5);
    assert.equal(b, 3_000);
    assert.equal(reads, 1, "two coins at once: one read");
    assert.equal(await mainnetMid("JUNK", now, read), null);
    assert.equal(await mainnetMid("NOPE", now, read), null);
    clock += MIDS_FRESH_MS - 1;
    await mainnetMid("BTC", now, read);
    assert.equal(reads, 1, "still fresh");
    clock += 2;
    fail = true;
    assert.equal(await mainnetMid("BTC", now, read), null);
    assert.equal(reads, 2);
    clock += MIDS_FAIL_MS - 1;
    await mainnetMid("BTC", now, read);
    assert.equal(reads, 2, "a failure is not retried at once");
    clock += 2;
    fail = false;
    assert.equal(await mainnetMid("BTC", now, read), 80_000.5);
    assert.equal(reads, 3);
    resetSampleMidsForCheck();
  });

  console.log(`\n${passed} registry checks passed`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
