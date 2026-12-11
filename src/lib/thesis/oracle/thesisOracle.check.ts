// Self-check for the thesis price layer — no network, no database. Run:
//   npx tsx src/lib/thesis/oracle/thesisOracle.check.ts
// Exits non-zero on the first failed group, after printing every failure.

import { stockTokenFor } from "@/lib/stocks/spotEquities";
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
import { nearestPricePoint } from "./coingeckoAt";
import { pithStatus, pithStockPairQuote } from "./pith";
import { THESIS_APPROXIMATE_TOLERANCE_MS, thesisOutcome, thesisPriceAt, type ThesisPriceDeps } from "./router";
import { THESIS_RESOLUTION_POLICY, type ThesisResolutionPolicy } from "./resolutionPolicy";
import {
  FRESH_RESOLUTION_STATE,
  nextAttemptAtMs,
  resolutionDue,
  resolveThesisMarket,
  retryDelaysFor,
  type ResolutionState,
} from "./resolution";
import { PYTH_EQUITY_FEEDS } from "./stockCrossCheck";
import type { PriceReading, PriceResult, SigmaAsset, ThesisAsset } from "./types";

const failures: string[] = [];
function check(name: string, ok: boolean, detail = ""): void {
  if (!ok) failures.push(`✗ ${name}${detail ? ` — ${detail}` : ""}`);
}
const near = (a: number, b: number, rel = 1e-9) => Math.abs(a - b) <= Math.abs(b) * rel;

async function identityChecks() {
  const noLaunch: SigmaLaunchLookup = async () => null;
  const sol = await classifyThesisToken({ chain: "solana", address: WRAPPED_SOL_MINT }, noLaunch);
  check("wrapped SOL is the SOL major", sol.ok && sol.asset.category === "MAJOR" && sol.asset.pythFeedId === MAJOR_PYTH_FEEDS.SOL);

  for (const key of Object.keys(STOCK_UNDERLYING_BY_TOKEN)) {
    const [chain, address] = key.split(":") as [string, string];
    check(`stock key ${key} is a registry stock`, stockTokenFor(chain, address) !== null);
  }

  const nvdax = await classifyThesisToken({ chain: "solana", address: "Xsc9qvGR1efVDFGLrVsmkzv3qi45LTBjeUKSPmx9qEh" }, noLaunch);
  // Checksummed form: EVM identities compare lowercased.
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
  check(
    "between rounds 42 and 43, round 43 settles — never one published before the deadline",
    mid.ok && mid.round.roundId === (phase | BigInt(43)),
    JSON.stringify(mid, (_, v) => (typeof v === "bigint" ? String(v) : v))
  );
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
  // Curve: 30 SOL virtual against 1.073B tokens (6 dp), SOL at $200, 10 SOL real.
  const curve = poolPriceUsd(
    { venue: "SOLANA_CURVE", priceQuote: BigInt(30e9), priceToken: BigInt(1_073_000_000) * BigInt(1e6), liquidityQuote: BigInt(10e9) },
    200
  );
  check("Solana curve price", curve.ok && near(curve.priceUsd, (30 / 1_073_000_000) * 200, 1e-12), JSON.stringify(curve));

  const thin = poolPriceUsd(
    { venue: "SOLANA_DEX", priceQuote: BigInt(2e9), priceToken: BigInt(1e15), liquidityQuote: BigInt(2e9) },
    200
  );
  check(`a pool under $${MIN_POOL_QUOTE_USD} refuses`, !thin.ok && thin.code === "THIN_POOL");

  // EVM pool: 10 ETH against 100M tokens (18 dp each), ETH at $3,000.
  const evm = poolPriceUsd(
    {
      venue: "EVM_POOL",
      priceQuote: BigInt(10) * BigInt(10) ** BigInt(18),
      priceToken: BigInt(100_000_000) * BigInt(10) ** BigInt(18),
      liquidityQuote: BigInt(10) * BigInt(10) ** BigInt(18),
    },
    3000
  );
  check("EVM pool price", evm.ok && near(evm.priceUsd, (10 / 100_000_000) * 3000, 1e-12), JSON.stringify(evm));

  const empty = poolPriceUsd({ venue: "EVM_CURVE", priceQuote: BigInt(0), priceToken: BigInt(1), liquidityQuote: BigInt(0) }, 3000);
  check("empty reserves refuse", !empty.ok && empty.code === "POOL_EMPTY");
  const noRate = poolPriceUsd({ venue: "EVM_CURVE", priceQuote: BigInt(1), priceToken: BigInt(1), liquidityQuote: BigInt(1) }, 0);
  check("no quote-coin rate refuses", !noRate.ok && noRate.code === "QUOTE_USD_UNAVAILABLE");
}

function coingeckoChecks() {
  const at = 1_765_000_000_000;
  const body = { prices: [[at - 600_000, 1.1], [at - 120_000, 1.2], ["bad", 9], [at + 300_000, 1.3], [at + 10, -1]] };
  const hit = nearestPricePoint(body, at, THESIS_APPROXIMATE_TOLERANCE_MS);
  check("the nearest valid point wins", hit.ok && hit.priceUsd === 1.2 && hit.observedAtMs === at - 120_000);
  const far = nearestPricePoint({ prices: [[at - 3_600_000, 1]] }, at, THESIS_APPROXIMATE_TOLERANCE_MS);
  check("a point outside tolerance refuses", !far.ok && far.code === "READING_OUT_OF_WINDOW");
  const junk = nearestPricePoint({ nope: true }, at, THESIS_APPROXIMATE_TOLERANCE_MS);
  check("an unrecognised body refuses", !junk.ok && junk.code === "SOURCE_UNPARSEABLE");
}

async function routerChecks() {
  const at = 1_765_000_000_000;
  const reading = (priceUsd: number, exactness: PriceReading["exactness"] = "APPROXIMATE"): PriceResult => ({
    ok: true,
    reading: { priceUsd, observedAtMs: at, exactness, source: "fake", evidence: "fake" },
  });
  const refuse = (code: string): PriceResult => ({ ok: false, code, detail: code });
  const deps = (over: Partial<ThesisPriceDeps>): ThesisPriceDeps => ({
    pyth: async () => ({ ok: false, code: "UNUSED", detail: "" }),
    chainlink: async () => refuse("UNUSED"),
    sigmaPoolNow: async () => refuse("UNUSED"),
    coingecko: async () => refuse("UNUSED"),
    ...over,
  });
  const major: ThesisAsset = { category: "MAJOR", pythFeedId: MAJOR_PYTH_FEEDS.BTC!, label: "BTC" };
  const stock: ThesisAsset = { category: "STOCK", underlying: "NVDA", label: "NVDA" };
  const sigma: ThesisAsset = { category: "SIGMA", chain: "robinhood", token: "0x0000000000000000000000000000000000000001", label: "X" };

  const notYet = await thesisPriceAt(major, at + 1, at, deps({}));
  check("a deadline in the future refuses", !notYet.ok && notYet.code === "NOT_YET");

  const p = await thesisPriceAt(major, at, at + 5, deps({ pyth: async () => ({ ok: true, priceUsd: 97_000 }) }));
  check("a major reads Pyth, EXACT", p.ok && p.reading.exactness === "EXACT" && p.reading.priceUsd === 97_000 && p.tried.join() === "pyth");
  const pFail = await thesisPriceAt(major, at, at + 5, deps({ pyth: async () => ({ ok: false, code: "SOURCE_DISABLED", detail: "" }) }));
  check("a major has no fallback", !pFail.ok && pFail.code === "SOURCE_DISABLED" && pFail.tried.join() === "pyth");

  const nvdaFeed = PYTH_EQUITY_FEEDS.NVDA!;
  const s = await thesisPriceAt(stock, at, at + 5, deps({
    chainlink: async () => reading(180, "EXACT"),
    pyth: async (feed) => (feed === nvdaFeed ? { ok: true, priceUsd: 181 } : { ok: false, code: "WRONG_FEED", detail: "" }),
  }));
  check(
    "a stock settles on the EVM oracle, Pyth-checked",
    s.ok && s.reading.priceUsd === 180 && s.reading.exactness === "EXACT" && s.reading.evidence.includes("passed") &&
      s.tried.join() === "chainlink,pyth-equity"
  );
  const apart = await thesisPriceAt(stock, at, at + 5, deps({
    chainlink: async () => reading(180, "EXACT"),
    pyth: async () => ({ ok: true, priceUsd: 150 }),
  }));
  check("an oracle price far from Pyth refuses", !apart.ok && apart.code === "CROSS_CHECK_DIVERGED");
  const googl: ThesisAsset = { category: "STOCK", underlying: "GOOGL", label: "GOOGL" };
  let pythAsked = false;
  const noPyth = await thesisPriceAt(googl, at, at + 5, deps({
    chainlink: async () => reading(268, "EXACT"),
    pyth: async () => { pythAsked = true; return { ok: true, priceUsd: 1 }; },
  }));
  check(
    "a share with no verified Pyth feed skips the check, says so",
    noPyth.ok && !pythAsked && noPyth.reading.evidence.includes("no verified equity feed") && noPyth.tried.join() === "chainlink"
  );
  const pythDown = await thesisPriceAt(stock, at, at + 5, deps({
    chainlink: async () => reading(180, "EXACT"),
    pyth: async () => ({ ok: false, code: "SOURCE_DISABLED", detail: "" }),
  }));
  check("a failed Pyth read skips the check, never fails the price", pythDown.ok && pythDown.reading.evidence.includes("SOURCE_DISABLED"));
  const noOracle = await thesisPriceAt(stock, at, at + 5, deps({ chainlink: async () => refuse("FEED_STALE") }));
  check("no EVM oracle answer refuses", !noOracle.ok && noOracle.code === "FEED_STALE" && noOracle.tried.join() === "chainlink");

  const lateHistory = await thesisPriceAt(sigma, at, at + THESIS_APPROXIMATE_TOLERANCE_MS + 1, deps({
    coingecko: async () => ({
      ok: true,
      reading: { priceUsd: 1, observedAtMs: at + 30 * 60_000, exactness: "APPROXIMATE", source: "", evidence: "" },
    }),
  }));
  check("an APPROXIMATE reading outside the window refuses", !lateHistory.ok && lateHistory.code === "READING_OUT_OF_WINDOW");
  const wide = await thesisPriceAt(sigma, at, at + 3_600_000, deps({
    sigmaPoolNow: async (_a, now) => ({ ok: true, reading: { priceUsd: 0.7, observedAtMs: now, exactness: "APPROXIMATE", source: "", evidence: "" } }),
  }), { liveReadToleranceMs: 2 * 3_600_000 });
  check("a wider policy window lets a later pool read answer", wide.ok && wide.reading.priceUsd === 0.7 && wide.tried.join() === "pool");

  const live = await thesisPriceAt(sigma, at, at + 60_000, deps({ sigmaPoolNow: async () => reading(0.5) }));
  check("a Sigma token reads its pool inside the window", live.ok && live.tried.join() === "pool");

  let coingeckoCalled = false;
  const thin = await thesisPriceAt(sigma, at, at + 60_000, deps({
    sigmaPoolNow: async () => refuse("THIN_POOL"),
    coingecko: async () => { coingeckoCalled = true; return reading(0.5); },
  }));
  check("a thin pool refuses without laundering through CoinGecko", !thin.ok && thin.code === "THIN_POOL" && !coingeckoCalled);

  const gap = await thesisPriceAt(sigma, at, at + 60_000, deps({
    sigmaPoolNow: async () => refuse("SOURCE_UNREACHABLE"),
    coingecko: async () => reading(0.49),
  }));
  check("a pool gap falls back to CoinGecko", gap.ok && gap.reading.priceUsd === 0.49 && gap.tried.join() === "pool,coingecko");

  const both = await thesisPriceAt(sigma, at, at + 60_000, deps({
    sigmaPoolNow: async () => refuse("POOL_UNREADABLE"),
    coingecko: async () => refuse("NOT_LISTED"),
  }));
  check("both failing names both", !both.ok && both.code === "NOT_LISTED" && both.detail.includes("POOL_UNREADABLE"));

  let poolCalled = false;
  const late = await thesisPriceAt(sigma, at, at + THESIS_APPROXIMATE_TOLERANCE_MS + 1, deps({
    sigmaPoolNow: async () => { poolCalled = true; return reading(1); },
    coingecko: async () => reading(0.48),
  }));
  check("past the window only history answers", late.ok && !poolCalled && late.tried.join() === "coingecko");

  const r = { priceUsd: 100, observedAtMs: at, exactness: "EXACT" as const, source: "", evidence: "" };
  check("GTE at the threshold is YES", thesisOutcome({ comparator: "GTE", thresholdUsd: 100 }, r) === "YES");
  check("LTE above the threshold is NO", thesisOutcome({ comparator: "LTE", thresholdUsd: 99.99 }, r) === "NO");
  check("a non-price threshold decides nothing", thesisOutcome({ comparator: "GTE", thresholdUsd: 0 }, r) === null);
}

async function resolutionChecks() {
  const MIN = 60_000;
  const HOUR = 60 * MIN;
  const T = 1_765_000_000_000;
  const day = { opensAtMs: T - 24 * HOUR, deadlineMs: T };
  const fiveMin = { opensAtMs: T - 5 * MIN, deadlineMs: T };
  const P = THESIS_RESOLUTION_POLICY;

  check("a day-long market takes the standard ladder", retryDelaysFor(P, day) === P.retryDelaysMs);
  check("a five-minute market takes the tight ladder", retryDelaysFor(P, fiveMin) === P.fastRetryDelaysMs);

  const failedAt = (attempts: number, at: number): ResolutionState => ({ attempts, lastAttemptAtMs: at, lastFailure: { code: "X", detail: "" } });
  check("the first attempt is at the deadline", nextAttemptAtMs(P, day, FRESH_RESOLUTION_STATE) === T);
  check("after one failure: 5 minutes", nextAttemptAtMs(P, day, failedAt(1, T)) === T + 5 * MIN);
  check("a five-minute market retries after 30 seconds", nextAttemptAtMs(P, fiveMin, failedAt(1, T)) === T + 30_000);
  check("after two failures: 15 minutes", nextAttemptAtMs(P, day, failedAt(2, T)) === T + 15 * MIN);
  check("after three failures: an hour", nextAttemptAtMs(P, day, failedAt(3, T)) === T + HOUR);
  check("the last wait repeats", nextAttemptAtMs(P, day, failedAt(9, T)) === T + HOUR);

  check("before the deadline nothing is due", resolutionDue(P, day, FRESH_RESOLUTION_STATE, T - 1).kind === "NOT_YET");
  check("at the deadline an attempt is due", resolutionDue(P, day, FRESH_RESOLUTION_STATE, T).kind === "ATTEMPT");
  const waiting = resolutionDue(P, day, failedAt(1, T), T + MIN);
  check("between attempts it waits for the next", waiting.kind === "WAIT" && waiting.nextAttemptAtMs === T + 5 * MIN);
  const late = resolutionDue(P, day, failedAt(5, T + 23.5 * HOUR), T + 23.6 * HOUR);
  check("a wait never runs past the escalation", late.kind === "WAIT" && late.nextAttemptAtMs === T + 24 * HOUR);
  const escalated = resolutionDue(P, day, failedAt(12, T + 23 * HOUR), T + 24 * HOUR);
  check(
    "24 hours with no usable price escalates to the admin path",
    escalated.kind === "ESCALATE" && escalated.escalation.reason === "NO_USABLE_PRICE" && escalated.escalation.attempts === 12
  );

  // A whole run: the price fails until 80 minutes after the deadline, then
  // arrives. Every tick is a 1-minute cron; nothing ever voids.
  const stock: ThesisAsset = { category: "STOCK", underlying: "GOOGL", label: "GOOGL" };
  let reads = 0;
  const deps: ThesisPriceDeps = {
    pyth: async () => ({ ok: false, code: "UNUSED", detail: "" }),
    chainlink: async (_u, atMs) => {
      reads++;
      return reads < 4
        ? { ok: false, code: "SOURCE_UNREACHABLE", detail: "down" }
        : { ok: true, reading: { priceUsd: 300, observedAtMs: atMs, exactness: "EXACT", source: "", evidence: "" } };
    },
    sigmaPoolNow: async () => ({ ok: false, code: "UNUSED", detail: "" }),
    coingecko: async () => ({ ok: false, code: "UNUSED", detail: "" }),
  };
  const market = { asset: stock, clock: day, condition: { comparator: "GTE" as const, thresholdUsd: 250 } };
  let state = FRESH_RESOLUTION_STATE;
  let settledAt: number | null = null;
  let side: string | null = null;
  for (let now = T; now <= T + 3 * HOUR && settledAt === null; now += MIN) {
    const step = await resolveThesisMarket(market, state, now, deps);
    if (step.kind === "RETRY") state = step.state;
    if (step.kind === "SETTLE") {
      settledAt = now;
      side = step.side;
    }
    check(`no void or escalation at +${(now - T) / MIN}m`, step.kind !== "ESCALATE");
  }
  check("four reads: at the deadline, +5m, +20m, +80m", reads === 4, `${reads} reads`);
  check("it settles on the first usable price, 80 minutes in", settledAt === T + 80 * MIN && side === "YES", `${settledAt === null ? "never" : (settledAt - T) / MIN}m ${side}`);

  const bad = await resolveThesisMarket(
    { asset: stock, clock: day, condition: { comparator: "GTE", thresholdUsd: 0 } },
    FRESH_RESOLUTION_STATE,
    T,
    { ...deps, chainlink: async (_u, atMs) => ({ ok: true, reading: { priceUsd: 1, observedAtMs: atMs, exactness: "EXACT", source: "", evidence: "" } }) }
  );
  check("a threshold that is not a price escalates at once", bad.kind === "ESCALATE" && bad.escalation.reason === "BAD_CONDITION");

  const quick: ThesisResolutionPolicy = { ...P, retryDelaysMs: [MIN] };
  check("one policy object retunes the ladder", nextAttemptAtMs(quick, day, failedAt(3, T)) === T + MIN);
}

async function pithChecks() {
  check("no key: Pith is not live", !pithStatus({}).live);
  const req = {
    memeToken: { chain: "solana", address: "M" },
    stockToken: { chain: "solana", address: "S" },
    side: "BUY" as const,
    amountRaw: BigInt(1),
  };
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
  await routerChecks();
  await resolutionChecks();
  await pithChecks();
  if (failures.length) {
    console.error(failures.join("\n"));
    console.error(`\nthesis oracle: ${failures.length} check(s) failed`);
    process.exit(1);
  }
  console.log("thesis oracle: all checks passed");
}

void main();
