import "server-only";
// The real sources behind ./router — the one file in this module that touches
// a network. Each answers the router's contract: a reading, or a refusal code.
//
//   pyth          Pyth Hermes history (src/lib/predictions/oracle/resolvers.ts).
//                 Needs PYTH_HERMES_URL and, since 2026-08-26, PYTH_HERMES_API_KEY.
//   hyperliquidMarkNow
//                 a share's equity-perp mark on mainnet's xyz venue, through the
//                 perps feature's own read (hl/client.ts). One read answers the
//                 whole venue; it is kept 15 s and at most 4 start a minute,
//                 because the venue's 1,200-a-minute allowance is shared by
//                 everything on this address (hl/readBudget.ts). On demand only:
//                 nothing here polls.
//   chainlink     the EVM oracle, as the STOCK cross-check: Chainlink equity feeds
//                 on Ethereum, the same keyless eth_call reads and feed table as
//                 the Max AI macro panel.
//   sigmaPoolNow  the Sigma market's own reserves: the Solana curve or DEX pool
//                 over the app's Solana RPC, the Robinhood curve or pool over its
//                 EVM endpoint.
//   coingecko     contract-address history, under the app's CoinGecko key.

import { PublicKey } from "@solana/web3.js";
import { createPublicClient, http, type Address } from "viem";
import { pythHistorical } from "@/lib/predictions/oracle/resolvers";
import { FEEDS, RPC_URLS, decodeRound, toPrice } from "@/features/max-ai/macro/chainlink";
import { cgConfig, PLATFORMS } from "@/lib/marketTokens/coingecko7d";
import { fetchEthUsd, fetchSolUsd } from "@/lib/launchpad/solUsdOracle";
import { getConnection } from "@/lib/solanaConfig";
import { deriveSigmaMarket } from "@/lib/solana/programs";
import { decodeMarketAccount } from "@/lib/solana/marketDecode";
import { fetchDexPoolState } from "@/lib/solana/dexPoolState";
import { robinhoodChain } from "@/lib/wallets/robinhoodChain";
import { launchpadAddress } from "@/lib/evm/launchpadConfig";
import { readMarket } from "@/lib/evm/evmTradeCore";
import { confirmPoolProvenanceCached } from "@/lib/evm/poolEvents";
import { fetchMainnetMarketContext, type MainnetMarketContext } from "@/features/perps/hl/client";
import { rateLimitedMs } from "@/features/perps/hl/readBudget";
import { fallbackCache } from "@/features/perps/venueFallbackCache";
import { roundInEffectAt, type FeedRound } from "./chainlinkAt";
import { nearestPricePoint } from "./coingeckoAt";
import { poolPriceUsd, type PoolReserves } from "./poolPrice";
import { THESIS_APPROXIMATE_TOLERANCE_MS, type ThesisPriceDeps } from "./router";
import type { PriceResult, SigmaAsset, StockAsset } from "./types";

const TIMEOUT_MS = 8_000;
/** latestRoundData() */
const SEL_LATEST = "0xfeaf968c";
/** getRoundData(uint80) */
const SEL_ROUND = "0x9a6fc8f5";

const message = (e: unknown, fallback: string) => (e instanceof Error ? e.message : fallback);

async function fetchWithTimeout(url: string, init: RequestInit): Promise<Response> {
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), TIMEOUT_MS);
  try {
    return await fetch(url, { ...init, signal: ac.signal, cache: "no-store" });
  } finally {
    clearTimeout(timer);
  }
}

/* ── STOCK: Hyperliquid equity-perp marks ──────────────────────────────── */

type MarkSnapshot = { at: number; marks: ReadonlyMap<string, MainnetMarketContext> };

const markReads = fallbackCache<MarkSnapshot>({
  ttlMs: 15_000,
  staleMs: 60_000,
  perMinute: 4,
  maxKeys: 4,
  now: () => Date.now(),
});

async function hyperliquidMarkNow(asset: StockAsset): Promise<PriceResult> {
  const cooling = rateLimitedMs("mainnet");
  if (cooling > 0) {
    return {
      ok: false,
      code: "SOURCE_RATE_LIMITED",
      detail: `Hyperliquid's shared read allowance is cooling for ${Math.ceil(cooling / 1000)}s.`,
    };
  }
  const dex = asset.hlCoin.split(":")[0] ?? "";
  let snap: MarkSnapshot;
  try {
    snap = await markReads.get(dex, async () => ({
      at: Date.now(),
      marks: await fetchMainnetMarketContext(AbortSignal.timeout(TIMEOUT_MS), dex),
    }));
  } catch (e) {
    return { ok: false, code: "SOURCE_UNREACHABLE", detail: message(e, "Hyperliquid mainnet unreachable") };
  }
  const ctx = snap.marks.get(asset.hlCoin);
  if (!ctx || ctx.markPx === null) {
    return { ok: false, code: "MARK_ABSENT", detail: `Mainnet sent no mark for ${asset.hlCoin}.` };
  }
  return {
    ok: true,
    reading: {
      priceUsd: ctx.markPx,
      observedAtMs: snap.at,
      exactness: "APPROXIMATE",
      source: `Hyperliquid ${asset.hlCoin} mark (mainnet), read ${new Date(snap.at).toISOString()}`,
      evidence: `mark=${ctx.markPx} oracle=${ctx.oraclePx}`,
    },
  };
}

/* ── STOCK cross-check: the EVM oracle ─────────────────────────────────── */

/** One read-only eth_call against the macro panel's keyless RPCs, in order. */
async function ethCall(to: string, data: string): Promise<string | null> {
  for (const url of RPC_URLS) {
    try {
      const res = await fetchWithTimeout(url, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "eth_call", params: [{ to, data }, "latest"] }),
      });
      if (!res.ok) continue;
      const body = (await res.json()) as { result?: unknown };
      if (typeof body.result === "string") return body.result;
    } catch {
      // Try the next RPC.
    }
  }
  return null;
}

async function readFeedRound(feed: string, roundId: bigint | null): Promise<FeedRound | null> {
  const data = roundId === null ? SEL_LATEST : SEL_ROUND + roundId.toString(16).padStart(64, "0");
  return decodeRound(await ethCall(feed, data));
}

async function chainlinkPriceAt(underlying: string, atMs: number): Promise<PriceResult> {
  const feed = FEEDS.find((f) => f.symbol === `chainlink:${underlying}`);
  if (!feed) return { ok: false, code: "STOCK_NO_FEED", detail: `No EVM oracle feed prices ${underlying}.` };
  const latest = await readFeedRound(feed.address, null);
  if (!latest) return { ok: false, code: "SOURCE_UNREACHABLE", detail: "The EVM oracle feed could not be read." };
  const found = await roundInEffectAt({
    latest,
    atS: Math.floor(atMs / 1000),
    readRound: (id) => readFeedRound(feed.address, id),
  });
  if (!found.ok) return found;
  const price = toPrice(found.round.answer, feed.decimals);
  if (price === null) {
    return { ok: false, code: "SOURCE_IMPLAUSIBLE", detail: `Round ${found.round.roundId} answered ${found.round.answer}.` };
  }
  return {
    ok: true,
    reading: {
      priceUsd: price,
      observedAtMs: found.round.updatedAt * 1000,
      exactness: "EXACT",
      source: `Chainlink ${feed.label} (${feed.address}, Ethereum) round ${found.round.roundId}, in effect at ${new Date(atMs).toISOString()}`,
      evidence: `answer=${found.round.answer} decimals=${feed.decimals} updatedAt=${new Date(found.round.updatedAt * 1000).toISOString()}`,
    },
  };
}

/* ── SIGMA: the token's own pool ───────────────────────────────────────── */

function poolReading(reserves: PoolReserves, quoteUsd: number, quote: "SOL" | "ETH", nowMs: number, where: string): PriceResult {
  const p = poolPriceUsd(reserves, quoteUsd);
  if (!p.ok) return p;
  return {
    ok: true,
    reading: {
      priceUsd: p.priceUsd,
      observedAtMs: nowMs,
      exactness: "APPROXIMATE",
      source: `Sigma ${reserves.venue} reserves, ${where}, read ${new Date(nowMs).toISOString()}`,
      evidence: `quote=${reserves.priceQuote} token=${reserves.priceToken} liquidity=$${p.liquidityUsd.toFixed(0)} ${quote}/USD=${quoteUsd}`,
    },
  };
}

async function solanaPoolNow(mint: string, nowMs: number): Promise<PriceResult> {
  let mintKey: PublicKey;
  try {
    mintKey = new PublicKey(mint);
  } catch {
    return { ok: false, code: "POOL_NOT_FOUND", detail: "Not a Solana mint." };
  }
  let reserves: PoolReserves;
  try {
    const connection = getConnection();
    const [marketPda] = deriveSigmaMarket(mintKey);
    const info = await connection.getAccountInfo(marketPda, "confirmed");
    const market = info ? decodeMarketAccount(info.data) : null;
    if (!market) return { ok: false, code: "POOL_NOT_FOUND", detail: "No Sigma market account for this mint." };
    if (!market.migrated) {
      reserves = {
        venue: "SOLANA_CURVE",
        priceQuote: market.virtualSol,
        priceToken: market.virtualToken,
        liquidityQuote: market.realSolReserves,
      };
    } else {
      const state = await fetchDexPoolState(connection, mintKey);
      if (!state) return { ok: false, code: "POOL_NOT_FOUND", detail: "The market migrated, but its DEX pool could not be read." };
      if (state.isQuotePool) {
        return { ok: false, code: "PAIR_POOL_UNSUPPORTED", detail: "A pair-quoted pool is not priced in SOL." };
      }
      reserves = {
        venue: "SOLANA_DEX",
        priceQuote: state.pool.solReserves,
        priceToken: state.pool.tokenReserves,
        liquidityQuote: state.pool.solReserves,
      };
    }
  } catch (e) {
    return { ok: false, code: "SOURCE_UNREACHABLE", detail: message(e, "Solana RPC failed") };
  }
  let solUsd: number;
  try {
    solUsd = await fetchSolUsd();
  } catch {
    return { ok: false, code: "QUOTE_USD_UNAVAILABLE", detail: "SOL/USD is unavailable." };
  }
  return poolReading(reserves, solUsd, "SOL", nowMs, `Solana ${mint}`);
}

const POOL_ABI = [
  { type: "function", name: "seeded", stateMutability: "view", inputs: [], outputs: [{ type: "bool" }] },
  { type: "function", name: "reserveQuote", stateMutability: "view", inputs: [], outputs: [{ type: "uint256" }] },
  { type: "function", name: "reserveToken", stateMutability: "view", inputs: [], outputs: [{ type: "uint256" }] },
] as const;

async function evmPoolNow(token: Address, nowMs: number): Promise<PriceResult> {
  const curve = launchpadAddress();
  if (!curve) return { ok: false, code: "POOL_NOT_FOUND", detail: "No Robinhood launchpad address is configured." };
  let reserves: PoolReserves;
  try {
    const client = createPublicClient({ chain: robinhoodChain, transport: http() });
    const m = await readMarket(client, curve, token);
    if (!m) return { ok: false, code: "POOL_NOT_FOUND", detail: "No Sigma market for this token." };
    if (!m.graduated) {
      reserves = {
        venue: "EVM_CURVE",
        priceQuote: m.virtualQuote,
        priceToken: m.virtualToken,
        liquidityQuote: m.realQuoteReserves,
      };
    } else {
      // The curve's reserves froze at graduation: only the pool prices it now,
      // and only once the pool is proven to be this token's, from this curve.
      const pool = m.pool;
      if (!pool || /^0x0{40}$/i.test(pool)) {
        return { ok: false, code: "POOL_NOT_FOUND", detail: "The market graduated, but its pool is not recorded." };
      }
      const prov = await confirmPoolProvenanceCached(client, {
        chainId: robinhoodChain.id,
        curve,
        token,
        pool,
        toBlock: await client.getBlockNumber(),
      });
      if (!prov.ok) return { ok: false, code: "POOL_UNVERIFIED", detail: `${prov.reason}: the pool's provenance did not check.` };
      const [seeded, reserveQuote, reserveToken] = await Promise.all([
        client.readContract({ address: pool, abi: POOL_ABI, functionName: "seeded" }),
        client.readContract({ address: pool, abi: POOL_ABI, functionName: "reserveQuote" }),
        client.readContract({ address: pool, abi: POOL_ABI, functionName: "reserveToken" }),
      ]);
      if (!seeded) return { ok: false, code: "POOL_EMPTY", detail: "The graduated pool is not seeded yet." };
      reserves = { venue: "EVM_POOL", priceQuote: reserveQuote, priceToken: reserveToken, liquidityQuote: reserveQuote };
    }
  } catch (e) {
    return { ok: false, code: "SOURCE_UNREACHABLE", detail: message(e, "EVM RPC failed") };
  }
  let ethUsd: number;
  try {
    ethUsd = await fetchEthUsd();
  } catch {
    return { ok: false, code: "QUOTE_USD_UNAVAILABLE", detail: "ETH/USD is unavailable." };
  }
  return poolReading(reserves, ethUsd, "ETH", nowMs, `Robinhood ${token}`);
}

/* ── SIGMA backup: CoinGecko ───────────────────────────────────────────── */

async function coingeckoAt(asset: SigmaAsset, atMs: number): Promise<PriceResult> {
  const cfg = cgConfig();
  if (!cfg) return { ok: false, code: "SOURCE_DISABLED", detail: "COINGECKO_API_KEY is not set." };
  const platform = PLATFORMS[asset.chain]?.platform;
  if (!platform) return { ok: false, code: "NO_PLATFORM", detail: `CoinGecko has no platform for ${asset.chain}.` };
  const address = asset.chain === "solana" ? asset.mint : asset.token.toLowerCase();
  const from = Math.floor((atMs - THESIS_APPROXIMATE_TOLERANCE_MS) / 1000);
  const to = Math.ceil((atMs + THESIS_APPROXIMATE_TOLERANCE_MS) / 1000);
  const url = `${cfg.base}/coins/${platform}/contract/${encodeURIComponent(address)}/market_chart/range?vs_currency=usd&from=${from}&to=${to}`;
  let body: unknown;
  try {
    const res = await fetchWithTimeout(url, { headers: cfg.headers });
    if (res.status === 404) return { ok: false, code: "NOT_LISTED", detail: "CoinGecko does not list this token." };
    if (!res.ok) return { ok: false, code: "SOURCE_HTTP", detail: `CoinGecko returned ${res.status}.` };
    body = await res.json();
  } catch (e) {
    return { ok: false, code: "SOURCE_UNREACHABLE", detail: message(e, "CoinGecko unreachable") };
  }
  const point = nearestPricePoint(body, atMs, THESIS_APPROXIMATE_TOLERANCE_MS);
  if (!point.ok) return point;
  return {
    ok: true,
    reading: {
      priceUsd: point.priceUsd,
      observedAtMs: point.observedAtMs,
      exactness: "APPROXIMATE",
      source: `CoinGecko ${platform}/${address} at ${new Date(point.observedAtMs).toISOString()}`,
      evidence: `price=$${point.priceUsd} (${Math.round(Math.abs(point.observedAtMs - atMs) / 1000)}s from the deadline)`,
    },
  };
}

/** The production wiring for ./router's thesisPriceAt. */
export const thesisPriceSources: ThesisPriceDeps = {
  pyth: (feedId, atMs) => pythHistorical({ feedId, atMs }),
  hyperliquidMarkNow,
  chainlink: chainlinkPriceAt,
  sigmaPoolNow: (asset, nowMs) =>
    asset.chain === "solana" ? solanaPoolNow(asset.mint, nowMs) : evmPoolNow(asset.token, nowMs),
  coingecko: coingeckoAt,
};
