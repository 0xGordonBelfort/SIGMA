// Self-check for the thesis price layer — no network, no database. Run:
//   npx tsx src/lib/thesis/oracle/thesisOracle.check.ts
// Prints every failure, then exits non-zero if there was any.

import { stockTokenFor } from "@/lib/stocks/spotEquities";
import { MAX_CONF_BPS, fetchCrossing, parseCrossing, pythConfigured, type CrossingRead } from "@/lib/predictions/oracle/pythCrossing";
import {
  MAJOR_PYTH_FEEDS,
  STOCK_UNDERLYING_BY_TOKEN,
  WRAPPED_SOL_MINT,
  classifyThesisToken,
  majorForPerpsCoin,
  type SigmaLaunchLookup,
} from "./identity";
import { firstRoundAtOrAfter, type FeedRound } from "./chainlinkAt";
import { MIN_POOL_QUOTE_USD, poolPriceUsd } from "./poolPrice";
import { COINGECKO_DISPLAY_WINDOW_MS, firstPointAtOrAfter } from "./coingeckoAt";
import { pithStatus, pithStockPairQuote } from "./pith";
import { thesisDisplayPrice, thesisOutcome, thesisPriceAt, type ThesisDisplayDeps, type ThesisSettlementDeps } from "./router";
import { THESIS_RESOLUTION_POLICY, type ThesisResolutionPolicy } from "./resolutionPolicy";
import {
  freshResolutionState,
  isShortMarket,
  nextAttemptAtMs,
  nextRungAfterMs,
  resolveThesisMarket,
  type ResolutionState,
  type ThesisMarketClock,
} from "./resolution";
import { PYTH_EQUITY_FEEDS } from "./stockCrossCheck";
import { thesisRealMoney } from "./realMoney";
import type { PriceReading, PriceResult, SigmaAsset, ThesisAsset } from "./types";

const failures: string[] = [];
function check(name: string, ok: boolean, detail = ""): void {
  if (!ok) failures.push(`✗ ${name}${detail ? ` — ${detail}` : ""}`);
}
const near = (a: number, b: number, rel = 1e-9) => Math.abs(a - b) <= Math.abs(b) * rel;
const SEC = 1_000;
const MIN = 60 * SEC;
const HOUR = 60 * MIN;

async function identityChecks() {
  const noLaunch: SigmaLaunchLookup = async () => null;
  const sol = await classifyThesisToken({ chain: "solana", address: WRAPPED_SOL_MINT }, noLaunch);
  check("wrapped SOL is the SOL major", sol.ok && sol.asset.category === "MAJOR" && sol.asset.pythFeedId === MAJOR_PYTH_FEEDS.SOL);
  for (const key of Object.keys(STOCK_UNDERLYING_BY_TOKEN)) {
    const [chain, address] = key.split(":") as [string, string];
    check(`stock key ${key} is a registry stock`, stockTokenFor(chain, address) !== null);
  }
  const nvdax = await classifyThesisToken({ chain: "solana", address: "Xsc9qvGR1efVDFGLrVsmkzv3qi45LTBjeUKSPmx9qEh" }, noLaunch);
  const nvdac = await classifyThesisToken({ chain: "base", address: "0xb20000000000000000000078ee7ce2fE4908108C" }, noLaunch);
  check(
    "NVDAX (Solana) and NVDAc (Base) share one canonical NVDA price",
    nvdax.ok && nvdac.ok && nvdax.asset.category === "STOCK" && nvdac.asset.category === "STOCK" &&
      nvdax.asset.underlying === "NVDA" && nvdac.asset.underlying === "NVDA"
  );
  const aaplc = await classifyThesisToken({ chain: "base", address: "0xb200000000000000000000C2e324d24d7eEcd1fb" }, noLaunch);
  check("a registry stock with no feed refuses", !aaplc.ok && aaplc.code === "STOCK_NO_FEED");
  const launch: SigmaAsset = { category: "SIGMA", chain: "solana", mint: "Fake1111111111111111111111111111sigma", label: "FAKE" };
  const sigma = await classifyThesisToken({ chain: "solana", address: launch.mint }, async () => launch);
  check("a Sigma launch takes the pool path", sigma.ok && sigma.asset.category === "SIGMA");
  const other = await classifyThesisToken({ chain: "solana", address: "SomeOtherMint1111111111111111111111111111" }, noLaunch);
  check("anything else is unsupported", !other.ok && other.code === "UNSUPPORTED_ASSET");
  const btc = majorForPerpsCoin("btc");
  check("perps BTC is the BTC major", btc?.category === "MAJOR" && btc.pythFeedId === MAJOR_PYTH_FEEDS.BTC);
  check("a perps coin without a feed is not a major", majorForPerpsCoin("DOGE") === null);
}

async function chainlinkChecks() {
  // Phase 3, 100 rounds an hour apart from t0.
  const t0 = 1_760_000_000;
  const phase = BigInt(3) << BigInt(64);
  const rounds = new Map<bigint, FeedRound>();
  for (let i = 1; i <= 100; i++) {
    const id = phase | BigInt(i);
    rounds.set(id, { roundId: id, answer: BigInt(100_00000000 + i), updatedAt: t0 + (i - 1) * 3600 });
  }
  const latest = rounds.get(phase | BigInt(100))!;
  let reads = 0;
  const readRound = async (id: bigint) => {
    reads++;
    return rounds.get(id) ?? null;
  };
  const pending = await firstRoundAtOrAfter({ latest, atS: latest.updatedAt + 60, readRound });
  check("no round at or after the deadline yet: not published, retry later", !pending.ok && pending.code === "NOT_YET_PUBLISHED");
  reads = 0;
  const mid = await firstRoundAtOrAfter({ latest, atS: t0 + 41 * 3600 + 1800, readRound });
  check("between rounds 42 and 43, round 43 settles — never one published before the deadline", mid.ok && mid.round.roundId === (phase | BigInt(43)));
  check("the search stays logarithmic", reads <= 10, `${reads} reads`);
  const exact = await firstRoundAtOrAfter({ latest, atS: t0 + 9 * 3600, readRound });
  check("a deadline on an update instant takes that round", exact.ok && exact.round.roundId === (phase | BigInt(10)));
  const last = await firstRoundAtOrAfter({ latest, atS: latest.updatedAt, readRound });
  check("a deadline on the latest round's instant takes the latest", last.ok && last.round.roundId === latest.roundId);
  const before = await firstRoundAtOrAfter({ latest, atS: t0 - 1, readRound });
  check("a deadline before the phase refuses", !before.ok && before.code === "BEFORE_PHASE");
  const holey = await firstRoundAtOrAfter({ latest, atS: t0 + 20 * 3600 + 1, readRound: async () => null });
  check("an unreadable round refuses", !holey.ok && holey.code === "ROUND_UNREADABLE");
}

function poolChecks() {
  const curve = poolPriceUsd(
    { venue: "SOLANA_CURVE", priceQuote: BigInt(30e9), priceToken: BigInt(1_073_000_000) * BigInt(1e6), liquidityQuote: BigInt(10e9) },
    200
  );
  check("Solana curve price", curve.ok && near(curve.priceUsd, (30 / 1_073_000_000) * 200, 1e-12), JSON.stringify(curve));
  const thin = poolPriceUsd({ venue: "SOLANA_DEX", priceQuote: BigInt(2e9), priceToken: BigInt(1e15), liquidityQuote: BigInt(2e9) }, 200);
  check(`a pool under $${MIN_POOL_QUOTE_USD} refuses`, !thin.ok && thin.code === "THIN_POOL");
  const e18 = BigInt(10) ** BigInt(18);
  const evm = poolPriceUsd({ venue: "EVM_POOL", priceQuote: BigInt(10) * e18, priceToken: BigInt(100_000_000) * e18, liquidityQuote: BigInt(10) * e18 }, 3000);
  check("EVM pool price", evm.ok && near(evm.priceUsd, (10 / 100_000_000) * 3000, 1e-12), JSON.stringify(evm));
  const empty = poolPriceUsd({ venue: "EVM_CURVE", priceQuote: BigInt(0), priceToken: BigInt(1), liquidityQuote: BigInt(0) }, 3000);
  check("empty reserves refuse", !empty.ok && empty.code === "POOL_EMPTY");
  const noRate = poolPriceUsd({ venue: "EVM_CURVE", priceQuote: BigInt(1), priceToken: BigInt(1), liquidityQuote: BigInt(1) }, 0);
  check("no quote-coin rate refuses", !noRate.ok && noRate.code === "QUOTE_USD_UNAVAILABLE");
}

function coingeckoChecks() {
  const at = 1_765_000_000_000;
  const body = { prices: [[at - 120_000, 1.0], [at + 300_000, 1.3], ["bad", 9], [at + 60_000, 1.2], [at + 10, -1]] };
  const hit = firstPointAtOrAfter(body, at, COINGECKO_DISPLAY_WINDOW_MS);
  check("display takes the first valid point at or after the deadline", hit.ok && hit.priceUsd === 1.2 && hit.observedAtMs === at + 60_000);
  const onlyBefore = firstPointAtOrAfter({ prices: [[at - 1, 1]] }, at, COINGECKO_DISPLAY_WINDOW_MS);
  check("a point from before the deadline is never shown for it", !onlyBefore.ok && onlyBefore.code === "NO_POINTS");
  const late = firstPointAtOrAfter({ prices: [[at + COINGECKO_DISPLAY_WINDOW_MS + 1, 1]] }, at, COINGECKO_DISPLAY_WINDOW_MS);
  check("a point too long after refuses", !late.ok && late.code === "READING_OUT_OF_WINDOW");
  const junk = firstPointAtOrAfter({ nope: true }, at, COINGECKO_DISPLAY_WINDOW_MS);
  check("an unrecognised body refuses", !junk.ok && junk.code === "SOURCE_UNPARSEABLE");
}

const FEED = MAJOR_PYTH_FEEDS.SOL!;
function hermesBody(o: { price: number; conf: number; expo?: number; publish: number; prev: number; id?: string }) {
  return {
    binary: { encoding: "hex", data: ["504e4155"] },
    parsed: [
      {
        id: o.id ?? FEED,
        price: { price: String(o.price), conf: String(o.conf), expo: o.expo ?? -8, publish_time: o.publish },
        metadata: { prev_publish_time: o.prev, slot: 1, proof_available_time: o.publish + 1 },
      },
    ],
  };
}

async function pythCrossingChecks() {
  const ok = parseCrossing(hermesBody({ price: 20_000_000_000, conf: 2_000_000, publish: 1001, prev: 999 }), FEED, 1000);
  check(
    "the crossing print parses, with its payload",
    ok.ok && near(ok.print.priceUsd, 200) && ok.print.publishTimeS === 1001 && ok.print.prevPublishTimeS === 999 && ok.print.binaryHex === "504e4155"
  );
  const onAnchor = parseCrossing(hermesBody({ price: 20_000_000_000, conf: 2_000_000, publish: 1000, prev: 999 }), FEED, 1000);
  check("a print published ON the anchor crosses it", onAnchor.ok);
  const notYet = parseCrossing(hermesBody({ price: 20_000_000_000, conf: 2_000_000, publish: 1001, prev: 1000 }), FEED, 1000);
  check("prev_publish_time at the anchor is not the crossing print", !notYet.ok && notYet.code === "NOT_CROSSING");
  const wide = parseCrossing(hermesBody({ price: 20_000_000_000, conf: 20_000_000_000 * (MAX_CONF_BPS + 1) / 10_000, publish: 1004, prev: 999 }), FEED, 1000);
  check(`conf over ${MAX_CONF_BPS} bps is UNUSABLE, with its publish_time`, !wide.ok && wide.code === "UNUSABLE_PRINT" && "publishTimeS" in wide && wide.publishTimeS === 1004);
  const neg = parseCrossing(hermesBody({ price: -1, conf: 0, publish: 1001, prev: 999 }), FEED, 1000);
  check("a non-positive price is UNUSABLE", !neg.ok && neg.code === "UNUSABLE_PRINT");
  const other = parseCrossing(hermesBody({ price: 1, conf: 0, publish: 1001, prev: 999, id: "aa".repeat(32) }), FEED, 1000);
  check("another feed's print is not this feed's", !other.ok && other.code === "SOURCE_UNPARSEABLE");

  let calls = 0;
  const spy = (async () => {
    calls++;
    return new Response("{}", { status: 200 });
  }) as unknown as typeof fetch;
  const noKey = await fetchCrossing(FEED, 1000, { env: { PYTH_HERMES_URL: "https://hermes.example" }, fetchImpl: spy });
  check("no PYTH_API_KEY: majors are display-only and nothing is fetched", !noKey.ok && noKey.code === "PYTH_NOT_SUBSCRIBED" && calls === 0);
  check("pythConfigured needs both the host and the key", !pythConfigured({ PYTH_API_KEY: "k" }) && pythConfigured({ PYTH_API_KEY: "k", PYTH_HERMES_URL: "u" }));
  const env = { PYTH_API_KEY: "test-key", PYTH_HERMES_URL: "https://hermes.example/" };
  let sentAuth = "";
  const served = (async (_url: string, init?: RequestInit) => {
    sentAuth = String((init?.headers as Record<string, string>)?.Authorization ?? "");
    return new Response(JSON.stringify(hermesBody({ price: 20_000_000_000, conf: 2_000_000, publish: 1001, prev: 999 })), { status: 200 });
  }) as unknown as typeof fetch;
  const got = await fetchCrossing(FEED, 1000, { env, fetchImpl: served });
  check("with the key: one keyed request, the crossing print back", got.ok && sentAuth === "Bearer test-key");
  const r404 = await fetchCrossing(FEED, 1000, { env, fetchImpl: (async () => new Response("", { status: 404 })) as unknown as typeof fetch });
  check("404 is not yet served (the ladder polls)", !r404.ok && r404.code === "NOT_YET_SERVED");
  const r401 = await fetchCrossing(FEED, 1000, { env, fetchImpl: (async () => new Response("", { status: 401 })) as unknown as typeof fetch });
  check("401 is a key problem (alerts at once)", !r401.ok && r401.code === "KEY_REFUSED");
}

const refuse = (code: string): PriceResult => ({ ok: false, code, detail: code });
const reading = (priceUsd: number, observedAtMs: number, exactness: PriceReading["exactness"] = "EXACT"): PriceResult => ({
  ok: true,
  reading: { priceUsd, observedAtMs, exactness, source: "fake", evidence: "fake" },
});
const print = (priceUsd: number, publishTimeS: number): CrossingRead => ({
  ok: true,
  print: { priceUsd, confUsd: 0, publishTimeS, prevPublishTimeS: publishTimeS - 1, binaryHex: null },
});
function settlementDeps(over: Partial<ThesisSettlementDeps>): ThesisSettlementDeps {
  return {
    pythCrossing: async () => ({ ok: false, code: "UNUSED", detail: "" }),
    chainlink: async () => refuse("UNUSED"),
    ...over,
  };
}

async function routerChecks() {
  const at = 1_765_000_000_000;
  const atS = at / 1000;
  const major: ThesisAsset = { category: "MAJOR", pythFeedId: MAJOR_PYTH_FEEDS.BTC!, label: "BTC" };
  const stock: ThesisAsset = { category: "STOCK", underlying: "NVDA", label: "NVDA" };
  const googl: ThesisAsset = { category: "STOCK", underlying: "GOOGL", label: "GOOGL" };
  const sigma: ThesisAsset = { category: "SIGMA", chain: "robinhood", token: "0x0000000000000000000000000000000000000001", label: "X" };

  const notYet = await thesisPriceAt(major, at + 1, at, settlementDeps({}));
  check("an anchor in the future refuses", !notYet.ok && notYet.code === "NOT_YET");

  const p = await thesisPriceAt(major, at, at + 5_000, settlementDeps({ pythCrossing: async () => print(97_000, atS + 1) }));
  check("a major settles on its Pyth crossing print, EXACT", p.ok && p.reading.exactness === "EXACT" && p.reading.observedAtMs === (atS + 1) * 1000 && p.tried.join() === "pyth");
  const unusable = await thesisPriceAt(major, at, at + 5_000, settlementDeps({
    pythCrossing: async () => ({ ok: false, code: "UNUSABLE_PRINT", detail: "wide", publishTimeS: atS + 3 }),
  }));
  check("an unusable print comes back with its publish_time", !unusable.ok && unusable.code === "UNUSABLE_PRINT" && unusable.publishTimeS === atS + 3);
  const noKey = await thesisPriceAt(major, at, at + 5_000, settlementDeps({ pythCrossing: async () => ({ ok: false, code: "PYTH_NOT_SUBSCRIBED", detail: "" }) }));
  check("without the Pyth plan a major does not settle", !noKey.ok && noKey.code === "PYTH_NOT_SUBSCRIBED");

  const nvdaFeed = PYTH_EQUITY_FEEDS.NVDA!;
  const s = await thesisPriceAt(stock, at, at + 5_000, settlementDeps({
    chainlink: async () => reading(180, at + 60_000),
    pythCrossing: async (feed) => (feed === nvdaFeed ? print(181, atS) : { ok: false, code: "WRONG_FEED", detail: "" }),
  }));
  check(
    "a stock settles on the EVM oracle, Pyth-checked",
    s.ok && s.reading.priceUsd === 180 && s.reading.evidence.includes("passed") && s.alerts.length === 0 && s.tried.join() === "chainlink,pyth-equity"
  );
  const apart = await thesisPriceAt(stock, at, at + 5_000, settlementDeps({
    chainlink: async () => reading(180, at + 60_000),
    pythCrossing: async () => print(150, atS),
  }));
  check(
    "a divergence ALERTS and never blocks the resolve",
    apart.ok && apart.reading.priceUsd === 180 && apart.alerts.join() === "CROSS_CHECK_DIVERGED_NVDA" && apart.reading.evidence.includes("ALERT")
  );
  let asked = false;
  const noFeed = await thesisPriceAt(googl, at, at + 5_000, settlementDeps({
    chainlink: async () => reading(268, at + 60_000),
    pythCrossing: async () => { asked = true; return print(1, atS); },
  }));
  check("a share with no verified Pyth feed skips the check", noFeed.ok && !asked && noFeed.reading.evidence.includes("no verified equity feed"));
  const noOracle = await thesisPriceAt(stock, at, at + 5_000, settlementDeps({ chainlink: async () => refuse("NOT_YET_PUBLISHED") }));
  check("no oracle round yet refuses (the ladder retries)", !noOracle.ok && noOracle.code === "NOT_YET_PUBLISHED");
  const approx = await thesisPriceAt(stock, at, at + 5_000, settlementDeps({ chainlink: async () => reading(180, at, "APPROXIMATE") }));
  check("nothing APPROXIMATE is settlement evidence", !approx.ok && approx.code === "NOT_EVIDENCE");

  let touched = false;
  const pool = await thesisPriceAt(sigma, at, at + 5_000, settlementDeps({
    chainlink: async () => { touched = true; return refuse("X"); },
    pythCrossing: async () => { touched = true; return { ok: false, code: "X", detail: "" }; },
  }));
  check("a pool-priced market refuses to settle until the accumulator ships", !pool.ok && pool.code === "POOL_ACCUMULATOR_REQUIRED" && !touched);

  const r = { priceUsd: 100, observedAtMs: at, exactness: "EXACT" as const, source: "", evidence: "" };
  check("GTE at the threshold is YES", thesisOutcome({ comparator: "GTE", thresholdUsd: 100 }, r) === "YES");
  check("LTE above the threshold is NO", thesisOutcome({ comparator: "LTE", thresholdUsd: 99.99 }, r) === "NO");
  check("a non-price threshold decides nothing", thesisOutcome({ comparator: "GTE", thresholdUsd: 0 }, r) === null);

  const sigmaAsset = sigma as SigmaAsset;
  const disp = (over: Partial<ThesisDisplayDeps>): ThesisDisplayDeps => ({
    sigmaPoolNow: async () => reading(0.5, at, "APPROXIMATE"),
    coingeckoAfter: async () => reading(0.49, at + 60_000, "APPROXIMATE"),
    ...over,
  });
  const before = await thesisDisplayPrice(sigmaAsset, at, at - 1, disp({}));
  check("display before the deadline shows the live pool", before.ok && before.tried.join() === "pool");
  const after = await thesisDisplayPrice(sigmaAsset, at, at + 5 * MIN, disp({}));
  check("display after the deadline shows CoinGecko's first point after it", after.ok && after.reading.priceUsd === 0.49 && after.tried.join() === "coingecko");
  const fallback = await thesisDisplayPrice(sigmaAsset, at, at + 5 * MIN, disp({ coingeckoAfter: async () => refuse("NOT_LISTED") }));
  check("display falls back to the pool when CoinGecko has nothing", fallback.ok && fallback.tried.join() === "coingecko,pool");
}

async function resolutionChecks() {
  const P = THESIS_RESOLUTION_POLICY;
  const T = 1_765_000_000_000;
  const day: ThesisMarketClock = { createdAtMs: T - 24 * HOUR, deadlineMs: T };
  const fiveMin: ThesisMarketClock = { createdAtMs: T - 5 * MIN, deadlineMs: T };
  check("a 5-minute market is short", isShortMarket(P, fiveMin));
  check("a 15-minute market is short", isShortMarket(P, { createdAtMs: T - 15 * MIN, deadlineMs: T }));
  check("a 16-minute market is standard", !isShortMarket(P, { createdAtMs: T - 16 * MIN, deadlineMs: T }));

  const rungs = (clock: ThesisMarketClock, n: number) => {
    const out: number[] = [];
    let t = T - 1;
    for (let i = 0; i < n; i++) {
      t = nextRungAfterMs(P, clock, t);
      out.push((t - T) / SEC);
    }
    return out.join(",");
  };
  check("standard rungs: T, 5m, 15m, 1h, then hourly", rungs(day, 7) === "0,300,900,3600,7200,10800,14400", rungs(day, 7));
  check("short rungs: T, 30s, 5m, 15m, 1h, then hourly", rungs(fiveMin, 6) === "0,30,300,900,3600,7200", rungs(fiveMin, 6));
  check("rungs continue past the escalation", nextRungAfterMs(P, day, T + 24 * HOUR) === T + 25 * HOUR);

  const at = (lastAttemptAtMs: number, anchorMs = T): ResolutionState => ({ ...freshResolutionState(day), anchorMs, attempts: 1, lastAttemptAtMs });
  check("the first attempt is at the deadline", nextAttemptAtMs(P, day, freshResolutionState(day)) === T);
  check("inside the anchor's window it polls every few seconds", nextAttemptAtMs(P, day, at(T)) === T + P.anchorPollMs);
  check("the poll window ends at the next rung", nextAttemptAtMs(P, day, at(T + 5 * MIN - 2 * SEC)) === T + 5 * MIN);
  check("after the window, the next rung", nextAttemptAtMs(P, day, at(T + 5 * MIN)) === T + 15 * MIN);
  check("a moved anchor waits for its own time", nextAttemptAtMs(P, day, at(T + 10 * SEC, T + 5 * MIN)) === T + 5 * MIN);
  const quick: ThesisResolutionPolicy = { ...P, standardRetryRungsMs: [MIN] };
  check("one policy object retunes the ladder", nextRungAfterMs(quick, day, T) === T + MIN);

  // Run a market tick by tick (every 5 s) until it settles; collect what happened.
  // `simNow` is the simulated clock, so a fake source can be down for a while.
  let simNow = 0;
  async function run(asset: ThesisAsset, clock: ThesisMarketClock, deps: ThesisSettlementDeps, untilMs: number, threshold = 100) {
    let state = freshResolutionState(clock);
    const log = { settledAt: null as number | null, side: null as string | null, observedAt: null as number | null, escalations: [] as string[], alerts: [] as string[], anchors: [] as number[], attempts: 0 };
    for (let now = clock.deadlineMs - 10 * SEC; now <= untilMs && log.settledAt === null; now += 5 * SEC) {
      simNow = now;
      const tick = await resolveThesisMarket({ asset, clock, condition: { comparator: "GTE", thresholdUsd: threshold } }, state, now, deps);
      state = tick.state;
      log.alerts.push(...tick.alerts);
      if (tick.escalation) log.escalations.push(`${tick.escalation.reason}@${(now - clock.deadlineMs) / SEC}s`);
      if (tick.action === "ADVANCE_ANCHOR") log.anchors.push((state.anchorMs - clock.deadlineMs) / SEC);
      if (tick.action === "SETTLED") {
        log.settledAt = now;
        log.side = tick.settlement!.side;
        log.observedAt = tick.settlement!.reading.observedAtMs;
      }
    }
    log.attempts = state.attempts;
    return log;
  }
  const major: ThesisAsset = { category: "MAJOR", pythFeedId: MAJOR_PYTH_FEEDS.SOL!, label: "SOL" };

  // A: Hermes is down for 70 minutes. Nothing voids; the first rung after it
  // recovers (T + 2 h) settles — on the DEADLINE's own print, not a later one.
  const a = await run(major, day, settlementDeps({
    pythCrossing: async (_f, anchorS) =>
      simNow < T + 70 * MIN ? { ok: false, code: "NOT_YET_SERVED", detail: "" } : print(150, anchorS),
  }), T + 3 * HOUR);
  check("A: it settles at the first rung after the outage", a.settledAt === T + 2 * HOUR && a.side === "YES", `${a.settledAt === null ? "never" : (a.settledAt - T) / MIN}m`);
  check("A: on the deadline's print, however late delivered", a.observedAt === T, `${a.observedAt}`);
  check("A: no void and no escalation", a.escalations.length === 0);
  check(
    "A: alerts fire once each, as the clock passes them",
    a.alerts.filter((x) => x === "STILL_OPEN_15m").length === 1 && a.alerts.filter((x) => x === "STILL_OPEN_1h").length === 1 && !a.alerts.includes("STILL_OPEN_2m")
  );
  const a0 = await run(major, day, settlementDeps({ pythCrossing: async (_f, anchorS) => print(150, anchorS) }), T + 10 * SEC);
  check("A: served at once, it settles at the deadline", a0.settledAt === T && a0.side === "YES");

  // B: the deadline's print is unusable; the anchor moves to the next rung and that print settles.
  const b = await run(major, day, settlementDeps({
    pythCrossing: async (_f, anchorS) =>
      anchorS === T / SEC ? { ok: false, code: "UNUSABLE_PRINT", detail: "wide", publishTimeS: T / SEC + 1 } : print(90, anchorS),
  }), T + 10 * MIN);
  check("B: an unusable print moves the anchor to the next rung", b.anchors.join() === "300", b.anchors.join());
  check("B: and that rung's print settles, never a void", b.settledAt === T + 5 * MIN && b.side === "NO" && b.escalations.length === 0);

  // C: nothing usable for a day; it escalates ONCE and late evidence still settles.
  const c = await run(major, day, settlementDeps({
    pythCrossing: async () => ({ ok: false, code: "SOURCE_HTTP", detail: "5xx" }),
  }), T + 24 * HOUR + 2 * MIN);
  check("C: one escalation at 24 h", c.escalations.join() === "NO_USABLE_PRICE@86400s", c.escalations.join());
  check("C: the 12 h alert fired", c.alerts.includes("STILL_OPEN_12h"));

  // D: a threshold that is not a price goes to the admin at once.
  const d = await run(major, day, settlementDeps({ pythCrossing: async (_f, anchorS) => print(150, anchorS) }), T + 10 * SEC, 0);
  check("D: a non-price threshold escalates at once (BAD_CONDITION)", d.escalations.join() === "BAD_CONDITION@0s" && d.alerts.includes("LOGIC_BAD_THRESHOLD"));

  // E: a pool-priced market never settles on a read; it alerts and, at 24 h, escalates.
  const sigma: ThesisAsset = { category: "SIGMA", chain: "solana", mint: "Fake1111111111111111111111111111sigma", label: "FAKE" };
  const e = await run(sigma, day, settlementDeps({}), T + 24 * HOUR + MIN);
  check("E: a pool market alerts and never settles", e.settledAt === null && e.alerts.includes("LOGIC_POOL_ACCUMULATOR_REQUIRED") && e.escalations.length === 1);
}

function realMoneyChecks() {
  const major: ThesisAsset = { category: "MAJOR", pythFeedId: MAJOR_PYTH_FEEDS.SOL!, label: "SOL" };
  const stock: ThesisAsset = { category: "STOCK", underlying: "NVDA", label: "NVDA" };
  const sigma: ThesisAsset = { category: "SIGMA", chain: "solana", mint: "M", label: "M" };
  const off = thesisRealMoney(major, {});
  check("majors are display-only without the Pyth plan", !off.enabled && off.code === "PYTH_NOT_SUBSCRIBED");
  check("setting the key turns majors on, no code change", thesisRealMoney(major, { PYTH_API_KEY: "k", PYTH_HERMES_URL: "u" }).enabled);
  const stockOff = thesisRealMoney(stock, {});
  check("stocks wait for the OP escrow", !stockOff.enabled && stockOff.code === "STOCK_ESCROW_NOT_LIVE");
  check("a flag turns stocks on", thesisRealMoney(stock, { THESIS_STOCK_ESCROW_LIVE: "1" }).enabled);
  const pool = thesisRealMoney(sigma, { PYTH_API_KEY: "k", PYTH_HERMES_URL: "u", THESIS_STOCK_ESCROW_LIVE: "1" });
  check("pool-priced markets stay play-money", !pool.enabled && pool.code === "POOL_ACCUMULATOR_REQUIRED");
}

async function pithChecks() {
  check("no key: Pith is not live", !pithStatus({}).live);
  const req = { memeToken: { chain: "solana", address: "M" }, stockToken: { chain: "solana", address: "S" }, side: "BUY" as const, amountRaw: BigInt(1) };
  const off = await pithStockPairQuote(req, {});
  check("no key: quotes answer PITH_NOT_LIVE", !off.ok && off.code === "PITH_NOT_LIVE");
  const env = { PITH_API_KEY: "test-key" };
  check("a key turns Pith live", pithStatus(env).live);
  const on = await pithStockPairQuote(req, env);
  check("live but unmapped answers PITH_NOT_WIRED", !on.ok && on.code === "PITH_NOT_WIRED");
}

async function main() {
  await identityChecks();
  await chainlinkChecks();
  poolChecks();
  coingeckoChecks();
  await pythCrossingChecks();
  await routerChecks();
  await resolutionChecks();
  realMoneyChecks();
  await pithChecks();
  if (failures.length) {
    console.error(failures.join("\n"));
    console.error(`\nthesis oracle: ${failures.length} check(s) failed`);
    process.exit(1);
  }
  console.log("thesis oracle: all checks passed");
}

void main();
