// Runnable self-check for the source chain:
//   npx tsx src/features/max-ai/liquidations/chain.check.ts
//
// Every source here is a stand-in defined in this file and every figure is
// made up for the check: it must never touch the network (global fetch is
// replaced with one that fails the run), and its numbers must never reach
// the UI.
import assert from "node:assert/strict";
import type { LiquidationHeat } from "../core/analysisTypes";
import {
  CHAIN_FRESH_MS,
  CHAIN_MAX_SOURCE_AGE_MS,
  CHAIN_STALE_WINDOW_MS,
  ESTIMATE_SOURCE_LABEL,
  resetChainCacheForCheck,
  resolveLiquidations,
  validateTotals,
} from "./chain";
import { SIGMA_ESTIMATE, type LiquidationSource, type SourceHeatmap, type SourceQuery, type SourceResult, type SourceTotals } from "./source";

globalThis.fetch = (() => {
  throw new Error("the chain check must not touch the network");
}) as typeof fetch;

const T0 = 1_795_000_000_000;
let clock = T0;
const now = () => clock;
const Q: SourceQuery = { coin: "BTC", exchange: "binance", range: "24h" };

const totalsAt = (asOf: number, over: Partial<SourceTotals> = {}): SourceTotals => ({
  longUsd: 1_250_000,
  shortUsd: 750_000,
  unit: "usd",
  venues: 13,
  asOf,
  asOfFrom: "source",
  window: "24h",
  ...over,
});

/** A scripted source: each call takes the next answer; the last one repeats. */
function scripted(
  id: string,
  answers: (() => Promise<SourceResult<SourceTotals>> | SourceResult<SourceTotals>)[],
  over: Partial<LiquidationSource> = {}
): LiquidationSource & { calls: SourceQuery[] } {
  const calls: SourceQuery[] = [];
  return {
    id,
    label: id.toUpperCase(),
    perExchange: false,
    calls,
    async fetchTotals(q) {
      calls.push(q);
      const next = answers[Math.min(calls.length - 1, answers.length - 1)];
      return next();
    },
    ...over,
  };
}
const ok = (v: SourceTotals) => () => ({ kind: "ok", value: v }) as const;
const failed = (error: string) => () => ({ kind: "failed", error }) as const;
const none = (reason: string) => () => ({ kind: "none", reason }) as const;

let passed = 0;
async function test(name: string, run: () => Promise<void> | void) {
  resetChainCacheForCheck();
  clock = T0;
  await run();
  passed += 1;
  console.log(`ok  ${name}`);
}

async function main() {
  await test("no source: Sigma's estimate is named and NO number is sent", async () => {
    const r = await resolveLiquidations(Q, [], { now, noSourceReason: "nothing connected" });
    assert.equal(r.heat, null);
    assert.equal(r.extras, null);
    assert.deepEqual(r.source, { kind: "estimate", network: "testnet", label: ESTIMATE_SOURCE_LABEL, fallbackReason: "nothing connected" });
    assert.deepEqual(r.totals, {
      source: { ...SIGMA_ESTIMATE },
      estimated: true,
      asOf: null,
      asOfFrom: null,
      stale: false,
      error: "nothing connected",
      longUsd: null,
      shortUsd: null,
      unit: "usd",
      venues: null,
      window: "24h",
      perExchange: false,
    });
    assert.deepEqual(r.heatmap, { source: { ...SIGMA_ESTIMATE }, estimated: true, asOf: null, asOfFrom: null, stale: false, error: "nothing connected" });
    assert.equal(r.perExchange, false);
  });

  await test("a totals source answers: its figures, its time, not estimated, not stale", async () => {
    const src = scripted("free", [ok(totalsAt(T0 - 5_000))]);
    const r = await resolveLiquidations(Q, [src], { now });
    assert.equal(r.totals.estimated, false);
    assert.equal(r.totals.stale, false);
    assert.deepEqual(r.totals.source, { id: "free", label: "FREE" });
    assert.equal(r.totals.longUsd, 1_250_000);
    assert.equal(r.totals.shortUsd, 750_000);
    assert.equal(r.totals.venues, 13);
    assert.equal(r.totals.asOf, T0 - 5_000);
    assert.equal(r.totals.asOfFrom, "source");
    assert.equal(r.totals.error, undefined);
    // Totals from outside do not make the MAP an outside one.
    assert.equal(r.heatmap.estimated, true);
    assert.equal(r.heat, null);
    assert.equal(r.source.kind, "estimate");
  });

  await test("a source that cannot split by exchange is asked for 'all', and says so", async () => {
    const src = scripted("free", [ok(totalsAt(T0))]);
    const r = await resolveLiquidations(Q, [src], { now });
    assert.deepEqual(src.calls, [{ coin: "BTC", exchange: "all", range: "24h" }]);
    assert.equal(r.totals.perExchange, false);
    assert.equal(r.perExchange, false);
    // Another exchange is the same cached answer, not another upstream call.
    await resolveLiquidations({ ...Q, exchange: "kraken" }, [src], { now });
    assert.equal(src.calls.length, 1);
  });

  await test("a per-exchange source is passed the selection", async () => {
    const src = scripted("split", [ok(totalsAt(T0))], { perExchange: true });
    const r = await resolveLiquidations(Q, [src], { now });
    assert.deepEqual(src.calls, [Q]);
    assert.equal(r.totals.perExchange, true);
    assert.equal(r.perExchange, true);
  });

  await test("perExchange describes the configured sources, not this selection's outcome", async () => {
    const src = scripted("split", [none("no data for this exchange")], { perExchange: true });
    const r = await resolveLiquidations(Q, [src], { now });
    assert.equal(r.totals.estimated, true);
    assert.equal(r.perExchange, true, "the control stays usable so the reader can select another exchange");
  });

  await test("at most one upstream call per selection per 30 s; concurrent callers share it", async () => {
    const src = scripted("free", [ok(totalsAt(T0))]);
    await Promise.all([resolveLiquidations(Q, [src], { now }), resolveLiquidations(Q, [src], { now }), resolveLiquidations(Q, [src], { now })]);
    assert.equal(src.calls.length, 1);
    clock = T0 + CHAIN_FRESH_MS - 1;
    await resolveLiquidations(Q, [src], { now });
    assert.equal(src.calls.length, 1);
    clock = T0 + CHAIN_FRESH_MS;
    await resolveLiquidations(Q, [src], { now });
    assert.equal(src.calls.length, 2);
    // A different range is a different selection.
    await resolveLiquidations({ ...Q, range: "1w" }, [scripted("free", [none("no weekly window")])], { now });
  });

  await test("the stale path: a failure after a good value shows the good value, marked, with its own time", async () => {
    const src = scripted("free", [ok(totalsAt(T0 - 1_000)), failed("FREE did not answer")]);
    const first = await resolveLiquidations(Q, [src], { now });
    assert.equal(first.totals.stale, false);
    clock = T0 + CHAIN_FRESH_MS + 1;
    const second = await resolveLiquidations(Q, [src], { now });
    assert.equal(second.totals.stale, true);
    assert.equal(second.totals.estimated, false);
    assert.equal(second.totals.longUsd, 1_250_000);
    assert.equal(second.totals.asOf, T0 - 1_000, "the time is the kept value's, not the failed attempt's");
    assert.equal(second.totals.error, "FREE did not answer");
    // A failure is cached too: a down source is not asked again inside 30 s.
    await resolveLiquidations(Q, [src], { now });
    assert.equal(src.calls.length, 2);
  });

  await test("past the stale window the kept value is dropped and the estimate is named", async () => {
    const src = scripted("free", [ok(totalsAt(T0)), failed("FREE did not answer")]);
    await resolveLiquidations(Q, [src], { now });
    clock = T0 + CHAIN_STALE_WINDOW_MS + 1;
    const r = await resolveLiquidations(Q, [src], { now });
    assert.equal(r.totals.estimated, true);
    assert.equal(r.totals.stale, false);
    assert.equal(r.totals.longUsd, null);
    assert.equal(r.totals.error, "FREE did not answer");
  });

  await test("a failure with nothing kept moves to the next source; the first reason is the one reported", async () => {
    const a = scripted("a", [failed("A did not answer")]);
    const b = scripted("b", [ok(totalsAt(T0))]);
    const r = await resolveLiquidations(Q, [a, b], { now });
    assert.deepEqual(r.totals.source, { id: "b", label: "B" });
    assert.equal(r.totals.stale, false);
    const c = scripted("c", [none("C has no monthly window")]);
    const r2 = await resolveLiquidations(Q, [a, c], { now });
    assert.equal(r2.totals.estimated, true);
    assert.equal(r2.totals.error, "A did not answer");
  });

  await test("a range a source cannot serve is skipped, never scaled", async () => {
    // A source that answers a week's question with a day's figure is refused.
    const src = scripted("free", [ok(totalsAt(T0, { window: "24h" }))]);
    const r = await resolveLiquidations({ ...Q, range: "1w" }, [src], { now });
    assert.equal(r.totals.estimated, true);
    assert.equal(r.totals.longUsd, null);
    assert.equal(r.totals.window, "1w");
    assert.equal(r.totals.error, "FREE sent a reply Sigma could not read");
  });

  await test("malformed figures are refused: NaN, negative, absurd, bad venue count, a time from the future", async () => {
    const bad: Partial<SourceTotals>[] = [
      { longUsd: Number.NaN },
      { shortUsd: -1 },
      { longUsd: Number.POSITIVE_INFINITY },
      { longUsd: 1e14 },
      { venues: 0 },
      { venues: 2.5 },
      { asOf: T0 + 3_600_000 },
      { asOf: 0 },
      { asOf: Number.NaN },
      { longUsd: "1250000" as unknown as number },
    ];
    for (const over of bad) {
      assert.equal(validateTotals(totalsAt(T0, over), T0), false, JSON.stringify(over));
      resetChainCacheForCheck();
      const r = await resolveLiquidations(Q, [scripted("free", [ok(totalsAt(T0, over))])], { now });
      assert.equal(r.totals.estimated, true, JSON.stringify(over));
      assert.equal(r.totals.longUsd, null);
      assert.equal(r.totals.shortUsd, null);
    }
    assert.equal(validateTotals(totalsAt(T0, { longUsd: 0, shortUsd: 0, venues: null }), T0), true, "zero is a real reading");
  });

  await test("a source that throws: a plain reason, nothing of what was thrown", async () => {
    const secret = "https://upstream.example/v1?key=SECRET";
    const src = scripted("free", [
      () => {
        throw new Error(secret);
      },
    ]);
    const r = await resolveLiquidations(Q, [src], { now });
    assert.equal(r.totals.error, "FREE did not answer");
    assert.ok(!JSON.stringify(r).includes("SECRET"));
  });

  await test("a source that never answers is cut off at its timeout and told to stop", async () => {
    let aborted = false;
    const src: LiquidationSource = {
      id: "slow",
      label: "SLOW",
      perExchange: false,
      timeoutMs: 40,
      fetchTotals: (_q, signal) =>
        new Promise<SourceResult<SourceTotals>>(() => {
          signal.addEventListener("abort", () => {
            aborted = true;
          });
        }),
    };
    const started = Date.now();
    const r = await resolveLiquidations(Q, [src], { now });
    assert.ok(Date.now() - started < 2_000);
    assert.equal(aborted, true);
    assert.equal(r.totals.estimated, true);
    assert.equal(r.totals.error, "SLOW did not answer in time");
  });

  await test("a heat-map source: its map, its source line, its own freshness; stale on a later failure", async () => {
    const heat = { estimated: true, range: "24h", longUsd: 3, shortUsd: 1 } as unknown as LiquidationHeat;
    const map: SourceHeatmap = {
      heat,
      extras: null,
      source: { kind: "coinglass", network: "mainnet", label: "Data Source: X", fallbackReason: null, url: "https://x.example" },
      asOf: T0 - 2_000,
      asOfFrom: "fetch",
    };
    let n = 0;
    const src: LiquidationSource = {
      id: "maps",
      label: "MAPS",
      url: "https://x.example",
      perExchange: true,
      fetchTotals: async () => ({ kind: "none", reason: "no totals" }),
      fetchHeatmap: async () => {
        n += 1;
        return n === 1 ? { kind: "ok", value: map } : { kind: "failed", error: "MAPS rate limit reached" };
      },
    };
    const r = await resolveLiquidations(Q, [src], { now });
    assert.equal(r.heat, heat);
    assert.equal(r.source, map.source);
    assert.deepEqual(r.heatmap, { source: { id: "maps", label: "MAPS" }, estimated: false, asOf: T0 - 2_000, asOfFrom: "fetch", stale: false, url: "https://x.example" });
    assert.equal(r.totals.estimated, true, "the totals are judged on their own");
    clock = T0 + CHAIN_FRESH_MS + 1;
    const later = await resolveLiquidations(Q, [src], { now });
    assert.equal(later.heat, heat);
    assert.equal(later.heatmap.stale, true);
    assert.equal(later.heatmap.asOf, T0 - 2_000);
    assert.equal(later.heatmap.error, "MAPS rate limit reached");
  });

  await test("a map for another range than the one asked is refused", async () => {
    const src: LiquidationSource = {
      id: "maps",
      label: "MAPS",
      perExchange: true,
      fetchTotals: async () => ({ kind: "none", reason: "no totals" }),
      fetchHeatmap: async () => ({
        kind: "ok",
        value: {
          heat: { estimated: true, range: "1w" } as unknown as LiquidationHeat,
          extras: null,
          source: { kind: "coinglass", network: "mainnet", label: "x", fallbackReason: null },
          asOf: T0,
          asOfFrom: "fetch",
        },
      }),
    };
    const r = await resolveLiquidations(Q, [src], { now });
    assert.equal(r.heat, null);
    assert.equal(r.heatmap.estimated, true);
    assert.equal(r.source.kind, "estimate");
  });

  await test("a figure the source stamped long ago is not shown as current", async () => {
    const DAY = 86_400_000;
    // Three days old on arrival: refused, and no number is sent.
    const old = await resolveLiquidations(Q, [scripted("free", [ok(totalsAt(T0 - 3 * DAY))])], { now });
    assert.equal(old.totals.estimated, true);
    assert.equal(old.totals.longUsd, null);
    assert.equal(old.totals.stale, false);
    // Just inside the default bound it stands; just past it, it does not.
    assert.equal(validateTotals(totalsAt(T0 - CHAIN_MAX_SOURCE_AGE_MS), T0), true);
    assert.equal(validateTotals(totalsAt(T0 - CHAIN_MAX_SOURCE_AGE_MS - 1), T0), false);
    // A read time is the moment of the call, so the bound is not applied to it.
    assert.equal(validateTotals(totalsAt(T0 - 3 * DAY, { asOfFrom: "fetch" }), T0), true);
    // A source published once a day sets its own bound.
    resetChainCacheForCheck();
    const daily = await resolveLiquidations(Q, [scripted("daily", [ok(totalsAt(T0 - DAY / 2))], { maxSourceAgeMs: DAY })], { now });
    assert.equal(daily.totals.estimated, false);
    assert.equal(daily.totals.asOf, T0 - DAY / 2);
    // A good reply followed by an out-of-date one: the good one, marked stale.
    resetChainCacheForCheck();
    const src = scripted("free", [ok(totalsAt(T0 - 1_000)), ok(totalsAt(T0 - 3 * DAY, { longUsd: 9 }))]);
    await resolveLiquidations(Q, [src], { now });
    clock = T0 + CHAIN_FRESH_MS + 1;
    const kept = await resolveLiquidations(Q, [src], { now });
    assert.equal(kept.totals.stale, true);
    assert.equal(kept.totals.longUsd, 1_250_000);
    assert.equal(kept.totals.asOf, T0 - 1_000);
  });

  await test("recorded totals keep their basis and sentence through the chain; standing ones carry none", async () => {
    const what = "BTC futures positions recorded as liquidated on Binance, in CoinGlass's last 24 hours, in US dollars.";
    const rec = await resolveLiquidations(Q, [scripted("cg", [ok(totalsAt(T0 - 1_000, { basis: "recorded", what }))])], { now });
    assert.equal(rec.totals.basis, "recorded");
    assert.equal(rec.totals.what, what);
    assert.equal(rec.totals.estimated, false);
    resetChainCacheForCheck();
    const standing = await resolveLiquidations(Q, [scripted("free", [ok(totalsAt(T0 - 1_000))])], { now });
    assert.equal(standing.totals.basis, undefined);
    assert.equal(standing.totals.what, undefined);
  });

  await test("figures beside the map reach the reply when the source serves no map", async () => {
    const extras = {
      accountRatio: { long: 67, short: 33, what: "Accounts net long against accounts net short." },
      openInterestUsd: 11_000_000_000,
      openInterestWhat: "BTC futures open interest on Binance.",
    };
    let extrasCalls = 0;
    const src = scripted("cg", [none("no totals")], {
      perExchange: true,
      fetchHeatmap: async () => ({ kind: "none", reason: "CoinGlass's current plan does not include the liquidation heatmap" }),
      fetchExtras: async () => {
        extrasCalls += 1;
        return { kind: "ok", value: extras };
      },
    });
    const r = await resolveLiquidations(Q, [src], { now });
    assert.equal(r.heat, null);
    assert.equal(r.source.kind, "estimate");
    assert.deepEqual(r.extras, extras);
    // Cached like every other read: one upstream call per selection per 30 s.
    await resolveLiquidations(Q, [src], { now });
    assert.equal(extrasCalls, 1);
    // Malformed figures are refused, not passed on.
    resetChainCacheForCheck();
    const bad = scripted("cg", [none("no totals")], {
      fetchExtras: async () => ({ kind: "ok", value: { accountRatio: null, openInterestUsd: Number.NaN, openInterestWhat: "x" } }),
    });
    assert.equal((await resolveLiquidations(Q, [bad], { now })).extras, null);
    // A map that is served brings its own extras; fetchExtras is not asked.
    resetChainCacheForCheck();
    extrasCalls = 0;
    const heat = { estimated: true, range: "24h", clusters: [] } as unknown as LiquidationHeat;
    const withMap = scripted("cg", [none("no totals")], {
      fetchHeatmap: async () => ({
        kind: "ok",
        value: { heat, extras: null, source: { kind: "coinglass", network: "mainnet", label: "CG", fallbackReason: null }, asOf: T0 - 1_000, asOfFrom: "fetch" },
      }),
      fetchExtras: async () => {
        extrasCalls += 1;
        return { kind: "ok", value: extras };
      },
    });
    const m = await resolveLiquidations(Q, [withMap], { now });
    assert.equal(m.heat, heat);
    assert.equal(m.extras, null);
    assert.equal(extrasCalls, 0);
  });

  console.log(`\n${passed} chain checks passed`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
