import "server-only";

// wholeCoin — how much of a known coin there is, on every chain together.
//
// Founder, 2026-12-25: "Solana is like 45-60 billion dollar market cap and it
// said 23 mil". DexScreener's market cap is the price times the supply on the
// ONE chain a row is on: SOL read $23M on Base, LINK $71M on BNB Chain, UNI
// $380K on Robinhood. A coin's market cap is all of it that circulates, so for
// a coin CoinGecko knows, that count comes from there and the price from here.
//
// WHICH COIN A ROW IS comes from its contract (MarketToken.coingeckoId, which
// coingecko7d.ts matches by address), never from its ticker.

import { cgConfig } from "./coingecko7d";

export interface WholeCoin {
  /** How much of it circulates, and how much there will ever be. */
  supply: number | null;
  diluted: number | null;
  image: string | null;
}

/** Copies of a coin carried to another chain, which CoinGecko lists apart: SOL
 *  on Base is SOL, and its market cap is Solana's. */
const CARRIED: Readonly<Record<string, string>> = {
  "wrapped-solana": "solana",
  "base-bridged-sol-base": "solana",
  "binance-peg-sol": "solana",
  "wormhole-bridged-hype": "hyperliquid",
  "ethereum-wormhole": "weth",
  "binance-peg-xrp": "ripple",
  "binance-peg-dogecoin": "dogecoin",
  "binance-peg-shib": "shiba-inu",
  "shiba-inu-wormhole": "shiba-inu",
  "binance-peg-zcash-token": "zcash",
  "omnibridge-bridged-zcash-solana": "zcash",
  "solana-bridged-trx-solana": "tron",
  "binance-peg-cardano": "cardano",
  "binance-peg-bitcoin-cash": "bitcoin-cash",
  "binance-peg-litecoin": "litecoin",
  "binance-peg-near-protocol": "near",
  "rainbow-bridged-near-ethereum": "near",
  "uniswap-wormhole": "uniswap",
  "avalanche-wormhole": "avalanche-2",
  "binance-peg-avalanche": "avalanche-2",
  "binance-peg-polkadot": "polkadot",
  "binance-peg-filecoin": "filecoin",
  "binance-peg-tezos-token": "tezos",
  "luna-wormhole": "terra-luna",
};

/** Is this CoinGecko entry one chain's copy of another coin? */
export const isCarried = (id: string): boolean => Object.hasOwn(CARRIED, id);

/** The coin an entry is: itself, or the one it is a copy of. */
export const coinOf = (id: string): string => (isCarried(id) ? CARRIED[id] : id);

/** A supply moves by a few percent a year. */
const KEEP_S = 6 * 60 * 60;
const TIMEOUT_MS = 4_000;
const PAGE = 250;

type Market = {
  id?: string;
  image?: string | null;
  current_price?: number | null;
  circulating_supply?: number | null;
  fully_diluted_valuation?: number | null;
};

const positive = (n: unknown): number | null => (typeof n === "number" && Number.isFinite(n) && n > 0 ? n : null);

/** One page of CoinGecko's markets; empty when it did not answer. An answer
 *  that has run out is served once more while the next is fetched. */
async function markets(query: string): Promise<Market[]> {
  const cfg = cgConfig();
  if (!cfg) return [];
  try {
    const res = await fetch(`${cfg.base}/coins/markets?vs_currency=usd&per_page=${PAGE}&${query}`, {
      headers: { accept: "application/json", ...cfg.headers },
      signal: AbortSignal.timeout(TIMEOUT_MS),
      next: { revalidate: KEEP_S },
    });
    const body: unknown = res.ok ? await res.json() : null;
    return Array.isArray(body) ? body : [];
  } catch {
    return [];
  }
}

/** What CoinGecko says of these coins (its own ids, as coinOf gives them). A
 *  coin it did not answer for is absent. */
export async function wholeCoins(ids: readonly string[]): Promise<Map<string, WholeCoin>> {
  const out = new Map<string, WholeCoin>();
  const want = [...new Set(ids)].sort();
  if (want.length === 0) return out;
  // The largest first, all on one page that is the same whoever asks: a new
  // coin on the board never costs SOL its market cap.
  const pages = [await markets("order=market_cap_desc&page=1")];
  const largest = new Set(pages[0].map((m) => m.id));
  const rest = want.filter((id) => !largest.has(id));
  for (let i = 0; i < rest.length; i += PAGE) pages.push(await markets(`ids=${rest.slice(i, i + PAGE).join(",")}`));
  for (const m of pages.flat()) {
    if (!m.id) continue;
    const price = positive(m.current_price);
    const all = positive(m.fully_diluted_valuation);
    out.set(m.id, {
      supply: positive(m.circulating_supply),
      diluted: price && all ? all / price : null,
      image: typeof m.image === "string" && m.image.startsWith("https://") ? m.image : null,
    });
  }
  return out;
}
