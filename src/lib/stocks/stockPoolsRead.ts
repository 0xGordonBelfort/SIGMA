import "server-only";

// Asking for the pools that hold a stock (stockPools.ts makes them out).
//
// Each of the app's two price feeds names one pool for a token, and often not the same
// one, so the list is both of theirs. CoinGecko doesn't say how much of each thing is in
// a pool: what it alone names, DexScreener is asked about by address.
//
// Kept for a few minutes, for everybody: some ten calls, however many people look.

import { cgConfig } from "@/lib/marketTokens/coingecko7d";
import { GT_NETWORK } from "@/lib/marketTokens/priceHistory";
import { feedGet } from "@/lib/marketTokens/tokenPool";
import { EVM_STOCK_TOKENS, allSpotEquities } from "./spotEquities";
import { POOL_CHAINS, rateKey, stockPoolsOf, toldByCoinGecko, toldByDexScreener, type PoolChain, type StockPool, type StockPools, type StockRate, type Told } from "./stockPools";
import { stockMarkKey, stockMarks } from "./stockPrices";
import { sharesPerToken } from "./stockShares";

const API = "https://api.dexscreener.com";
const KEEP_MS = 3 * 60_000;
/** One with a piece missing. */
const PARTIAL_MS = 20_000;
/** The most addresses either feed takes in one call. */
const BATCH = 30;

const stocksOn = (chain: PoolChain): string[] =>
  chain === "solana" ? allSpotEquities().map((one) => one.mint) : EVM_STOCK_TOKENS.filter((one) => one.chain === chain).map((one) => one.address);

const batched = (all: readonly string[]) => Array.from({ length: Math.ceil(all.length / BATCH) }, (_, i) => all.slice(i * BATCH, (i + 1) * BATCH).join(","));

/** Null when it did not answer. */
async function dexScreener(path: string): Promise<Told[] | null> {
  try {
    const res = await fetch(`${API}${path}`, { cache: "no-store", signal: AbortSignal.timeout(8_000) });
    return res.ok ? toldByDexScreener(await res.json()) : null;
  } catch {
    // Out of reach, or not JSON: the same to the caller as a refusal.
    return null;
  }
}

async function coinGecko(chain: PoolChain, batch: string): Promise<Told[] | null> {
  const network = GT_NETWORK[chain];
  const { json } = await feedGet(`/networks/${network}/tokens/multi/${batch}?include=top_pools`, KEEP_MS / 1000);
  return json === null ? null : toldByCoinGecko(json, network);
}

/** Null when neither feed said anything of this network. */
async function readChain(chain: PoolChain): Promise<{ pools: StockPool[]; rates: StockPools["rates"]; partial: boolean } | null> {
  const stocks = stocksOn(chain);
  const batches = batched(stocks);
  const [first, second, marks, perToken] = await Promise.all([
    Promise.all(batches.map((batch) => dexScreener(`/tokens/v1/${chain}/${batch}`))),
    // Live, with no key, it is not asked, and nothing of it is missing.
    Promise.all(cgConfig() ? batches.map((batch) => coinGecko(chain, batch)) : []),
    stockMarks(chain, stocks),
    sharesPerToken(chain),
  ]);
  const answers = [...first, ...second];
  if (answers.every((one) => one === null)) return null;
  const named = first.flatMap((one) => one ?? []);
  const also = second.flatMap((one) => one ?? []);
  const known = new Set(named.map((one) => rateKey(chain, one.address)));
  const unknown = [...new Set(also.map((one) => one.address))].filter((address) => address !== "" && !known.has(rateKey(chain, address)));
  const described = await Promise.all(batched(unknown).map((batch) => dexScreener(`/latest/dex/pairs/${chain}/${batch}`)));
  const rate = (address: string): StockRate => ({ priceUsd: marks.get(stockMarkKey(chain, address))?.priceUsd ?? null, perToken: perToken(address) });
  return {
    pools: stockPoolsOf(chain, [...named, ...described.flatMap((one) => one ?? []), ...also], rate),
    rates: Object.fromEntries(stocks.map((address) => [rateKey(chain, address), rate(address)])),
    partial: [...answers, ...described].includes(null),
  };
}

let kept: { at: number; answer: StockPools } | null = null;
let asking: Promise<StockPools | null> | null = null;

async function read(): Promise<StockPools | null> {
  const chains = await Promise.all(POOL_CHAINS.map(readChain));
  if (chains.every((one) => one === null)) return null;
  const answer = {
    pools: chains.flatMap((one) => one?.pools ?? []),
    rates: Object.assign({}, ...chains.map((one) => one?.rates)) as StockPools["rates"],
    partial: chains.some((one) => one === null || one.partial),
  };
  // A list that came back short doesn't take the place of a whole one from a moment ago.
  if (answer.partial && kept && !kept.answer.partial && Date.now() - kept.at < 2 * KEEP_MS) return kept.answer;
  kept = { at: Date.now(), answer };
  return answer;
}

/** The pools with a stock in them, Robinhood's first. Null when no feed answers and
 *  nothing was kept. */
export async function readStockPools(): Promise<StockPools | null> {
  if (kept && Date.now() - kept.at < (kept.answer.partial ? PARTIAL_MS : KEEP_MS)) return kept.answer;
  asking ??= read().finally(() => {
    asking = null;
  });
  return (await asking) ?? kept?.answer ?? null;
}
