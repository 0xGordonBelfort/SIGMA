// Self-check for the thesis price layer — no network, no database. Run:
//   npx tsx src/lib/thesis/oracle/thesisOracle.check.ts
// Exits non-zero on the first failed group, after printing every failure.

import { stockTokenFor } from "@/lib/stocks/spotEquities";
import {
  MAJOR_PYTH_FEEDS,
  WRAPPED_SOL_MINT,
  classifyThesisToken,
  majorForPerpsCoin,
  type SigmaLaunchLookup,
} from "./identity";
import { CROSS_CHECK_BAND, HL_EQUITY_COINS, STOCK_UNDERLYING_BY_TOKEN, crossCheckStock } from "./stocks";
import { ROUND_STALE_S, roundInEffectAt, type FeedRound } from "./chainlinkAt";
import { MIN_POOL_QUOTE_USD, poolPriceUsd } from "./poolPrice";
import { nearestPricePoint } from "./coingeckoAt";
import { pithStatus, pithStockPairQuote } from "./pith";
import { THESIS_APPROXIMATE_TOLERANCE_MS, thesisOutcome, thesisPriceAt, type ThesisPriceDeps } from "./router";
import type { PriceReading, PriceResult, SigmaAsset, StockAsset, ThesisAsset } from "./types";

const failures: string[] = [];
function check(name: string, ok: boolean, detail = ""): void {
  if (!ok) failures.push(`✗ ${name}${detail ? ` — ${detail}` : ""}`);
}
const near = (a: number, b: number, rel = 1e-9) => Math.abs(a - b) <= Math.abs(b) * rel;

async function identityChecks() {
  const noLaunch: SigmaLaunchLookup = async () => null;
  const sol = await classifyThesisToken({ chain: "solana", address: WRAPPED_SOL_MINT }, noLaunch);
  check("wrapped SOL is the SOL major", sol.ok && sol.asset.category === "MAJOR" && sol.asset.pythFeedId === MAJOR_PYTH_FEEDS.SOL);

  for (const [key, underlying] of Object.entries(STOCK_UNDERLYING_BY_TOKEN)) {
    const [chain, address] = key.split(":") as [string, string];
    check(`stock key ${key} is a registry stock`, stockTokenFor(chain, address) !== null);
    check(`stock key ${key} has an equity market`, HL_EQUITY_COINS[underlying] === `xyz:${underlying}`);
  }

  const nvdax = await classifyThesisToken({ chain: "solana", address: "Xsc9qvGR1efVDFGLrVsmkzv3qi45LTBjeUKSPmx9qEh" }, noLaunch);
  // Checksummed form: EVM identities compare lowercased.
  const nvdac = await classifyThesisToken({ chain: "base", address: "0xb20000000000000000000078ee7ce2fE4908108C" }, noLaunch);
  check(
    "NVDAX (Solana) and NVDAc (Base) share one canonical NVDA price",
    nvdax.ok && nvdac.ok && nvdax.asset.category === "STOCK" && nvdac.asset.category === "STOCK" &&
      nvdax.asset.hlCoin === "xyz:NVDA" && nvdac.asset.hlCoin === "xyz:NVDA"
  );
  const metac = await classifyThesisToken({ chain: "base", address: "0xb2000000000000000000008bC8786B856E61707C" }, noLaunch);
  check("METAc reads the xyz:META mark", metac.ok && metac.asset.category === "STOCK" && metac.asset.hlCoin === "xyz:META");

  // BOT (RoboStrategy) is a registry stock, but nothing proves it is xyz:BOT.
  const bot = await classifyThesisToken({ chain: "solana", address: "BoTx8y9ynfdxf5ZjWtCoBVkff52qKA82ysaLU8ZM6d8T" }, noLaunch);
  check("a registry stock with no verified market refuses", !bot.ok && bot.code === "STOCK_NO_MARKET");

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

  const after = await roundInEffectAt({ latest, atS: latest.updatedAt + 60, readRound });
  check("after the latest round, the latest is in effect", after.ok && after.round.roundId === latest.roundId);

  reads = 0;
  const mid = await roundInEffectAt({ latest, atS: t0 + 41 * 3600 + 1800, readRound });
  check("between rounds 42 and 43, round 42 is in effect", mid.ok && mid.round.roundId === (phase | BigInt(42)), JSON.stringify(mid, (_, v) => (typeof v === "bigint" ? String(v) : v)));
  check("the search stays logarithmic", reads <= 10, `${reads} reads`);

  const exact = await roundInEffectAt({ latest, atS: t0 + 9 * 3600, readRound });
  check("a deadline on an update instant takes that round", exact.ok && exact.round.roundId === (phase | BigInt(10)));

  const before = await roundInEffectAt({ latest, atS: t0 - 1, readRound });
  check("a deadline before the phase refuses", !before.ok && before.code === "BEFORE_PHASE");

  const stale = await roundInEffectAt({ latest, atS: latest.updatedAt + ROUND_STALE_S + 1, readRound });
  check("a feed silent past the stale bound refuses", !stale.ok && stale.code === "FEED_STALE");

  const holey = await roundInEffectAt({ latest, atS: t0 + 20 * 3600, readRound: async () => null });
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
    hyperliquidMarkNow: async () => refuse("UNUSED"),
    chainlink: async () => refuse("UNUSED"),
    sigmaPoolNow: async () => refuse("UNUSED"),
    coingecko: async () => refuse("UNUSED"),
    ...over,
  });
  const major: ThesisAsset = { category: "MAJOR", pythFeedId: MAJOR_PYTH_FEEDS.BTC!, label: "BTC" };
  const stock: StockAsset = { category: "STOCK", underlying: "NVDA", hlCoin: "xyz:NVDA", label: "NVDA" };
  const readingAt = (priceUsd: number, observedAtMs: number, exactness: PriceReading["exactness"]): PriceResult => ({
    ok: true,
    reading: { priceUsd, observedAtMs, exactness, source: "fake", evidence: "fake" },
  });
  const sigma: ThesisAsset = { category: "SIGMA", chain: "robinhood", token: "0x0000000000000000000000000000000000000001", label: "X" };

  const notYet = await thesisPriceAt(major, at + 1, at, deps({}));
  check("a deadline in the future refuses", !notYet.ok && notYet.code === "NOT_YET");

  const p = await thesisPriceAt(major, at, at + 5, deps({ pyth: async () => ({ ok: true, priceUsd: 97_000 }) }));
  check("a major reads Pyth, EXACT", p.ok && p.reading.exactness === "EXACT" && p.reading.priceUsd === 97_000 && p.tried.join() === "pyth");
  const pFail = await thesisPriceAt(major, at, at + 5, deps({ pyth: async () => ({ ok: false, code: "SOURCE_DISABLED", detail: "" }) }));
  check("a major has no fallback", !pFail.ok && pFail.code === "SOURCE_DISABLED" && pFail.tried.join() === "pyth");

  const markDeps = (oracle: PriceResult) =>
    deps({ hyperliquidMarkNow: async () => readingAt(125, at + 30_000, "APPROXIMATE"), chainlink: async () => oracle });
  const pass = await thesisPriceAt(stock, at, at + 60_000, markDeps(readingAt(124.9, at - 600_000, "EXACT")));
  check(
    "a stock settles on its Hyperliquid mark, cross-checked",
    pass.ok && pass.reading.priceUsd === 125 && pass.reading.evidence.includes("passed") && pass.tried.join() === "hyperliquid,chainlink"
  );
  const diverged = await thesisPriceAt(stock, at, at + 60_000, markDeps(readingAt(110, at - 600_000, "EXACT")));
  check("a mark far from the EVM oracle refuses", !diverged.ok && diverged.code === "CROSS_CHECK_DIVERGED");
  const noFeed = await thesisPriceAt(stock, at, at + 60_000, markDeps(refuse("STOCK_NO_FEED")));
  check("no oracle feed skips the cross-check, says so", noFeed.ok && noFeed.reading.evidence.includes("skipped (STOCK_NO_FEED)"));
  const closed = await thesisPriceAt(stock, at, at + 60_000, markDeps(readingAt(90, at - 5 * 3_600_000, "EXACT")));
  check("a market-closed oracle round skips the check", closed.ok && closed.reading.evidence.includes("h old"));

  let markCalled = false;
  const lateStock = await thesisPriceAt(stock, at, at + THESIS_APPROXIMATE_TOLERANCE_MS + 1, deps({
    hyperliquidMarkNow: async () => { markCalled = true; return readingAt(125, at, "APPROXIMATE"); },
  }));
  check("a mark read past the window refuses unread", !lateStock.ok && lateStock.code === "READING_OUT_OF_WINDOW" && !markCalled);
  const limited = await thesisPriceAt(stock, at, at + 60_000, deps({ hyperliquidMarkNow: async () => refuse("SOURCE_RATE_LIMITED") }));
  check("a rate-limited mark refuses", !limited.ok && limited.code === "SOURCE_RATE_LIMITED" && limited.tried.join() === "hyperliquid");
  const cachedOld = await thesisPriceAt(stock, at, at + 60_000, deps({
    hyperliquidMarkNow: async () => readingAt(125, at - THESIS_APPROXIMATE_TOLERANCE_MS - 60_000, "APPROXIMATE"),
    chainlink: async () => refuse("STOCK_NO_FEED"),
  }));
  check("a cached mark taken too long before the deadline refuses", !cachedOld.ok && cachedOld.code === "READING_OUT_OF_WINDOW");

  const edge = crossCheckStock(
    { priceUsd: 100 + 100 * CROSS_CHECK_BAND, observedAtMs: at, exactness: "APPROXIMATE", source: "", evidence: "" },
    readingAt(100, at, "EXACT"),
    at
  );
  check("a gap exactly at the band passes", edge.kind === "PASS");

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
  await pithChecks();
  if (failures.length) {
    console.error(failures.join("\n"));
    console.error(`\nthesis oracle: ${failures.length} check(s) failed`);
    process.exit(1);
  }
  console.log("thesis oracle: all checks passed");
}

void main();
