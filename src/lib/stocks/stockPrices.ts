import "server-only";

// stockMarks — what a registry stock is worth right now, on the market it
// trades in: Solana, Base and Robinhood.
//
// ── WHERE THE FIGURE COMES FROM ──
// Founder, 2026-12-24: "Doesn't matter where we pull the data from as long as
// it's accurate." Two feeds, both already this app's vendors:
//   1. DexScreener   the pool the token trades in (the app's market sweep
//                    reads it too, src/lib/marketTokens/dexscreener.ts);
//   2. CoinGecko     its on-chain (GeckoTerminal) read of the token's pools,
//                    for whatever the first did not mark. DexScreener names
//                    ONE pool for each token of a batch, sometimes a nearly
//                    empty one (DNUT: an $843 pool, with a $51,000 one beside
//                    it, 2026-12-24), and sometimes it does not answer.
// Between them all 73 registry stocks have a price: at the middle 0.22% from
// Jupiter's own price per share, and none further than 1.8% (2026-12-24).
//
// ⚠️ PER SHARE. A pool trades raw tokens, and one raw token can stand for more
// than one share (SanDisk's for eight). The mark is the pool's price divided
// by that (stockShares.ts), so it is what a share costs and what a wallet's
// own count of the token is multiplied by. Anyone holding a RAW amount must
// multiply by `sharesPerToken` as well.
//
// ── FAIL CLOSED ──
// No pool, a non-positive price, or a pool too thin to mark (< MIN_MARK_LIQ_USD
// of liquidity) on either feed is NULL — the holding renders "—" and "not
// priced yet" and is left out of the total, never a confident $0.
//
// ── ONLY A POOL WHOSE OTHER SIDE HAS A PRICE ──
// The feed prices a pool off whatever its QUOTE token is said to be worth.
// Anyone can pair a stock with a token of their own making and have both the
// price and the liquidity read as they like, and the deepest pool wins here.
// So a pool counts only when it is quoted in a dollar stablecoin, the chain's
// own coin, or another stock on Sigma's registry (two of them trade only
// against their other issuer's wrapper: INTC and HOOD, 2026-12-24).

import { cgConfig } from "@/lib/marketTokens/coingecko7d";
import { GT_NETWORK, onchainBase } from "@/lib/marketTokens/priceHistory";
import { stockTokenFor, type StockToken } from "./spotEquities";
import { sharesPerToken } from "./stockShares";

/** The chains a registry stock trades on. */
export type StockChain = StockToken["chain"];

const API = "https://api.dexscreener.com";
const TTL_MS = 60_000;
/** A pool shallower than this does not mark a holding: one trade moves it. */
const MIN_MARK_LIQ_USD = 1_000;
/** The most addresses either feed takes in one call. */
const BATCH = 30;

/** Quote tokens with a price of their own, by chain (EVM ones lower-cased).
 *  These are always the MAIN networks' addresses: a stock trades nowhere
 *  else, whatever network this deployment points at. */
const PRICED_QUOTES: Record<StockChain, ReadonlySet<string>> = {
  solana: new Set([
    "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v", // USDC
    "Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB", // USDT
    "So11111111111111111111111111111111111111112", // SOL
  ]),
  base: new Set([
    "0x833589fcd6edb6e08f4c7c32d4f71b54bda02913", // USDC
    "0x4200000000000000000000000000000000000006", // WETH
  ]),
  robinhood: new Set([
    "0x5fc5360d0400a0fd4f2af552add042d716f1d168", // USDG (lib/ledger/assets.ts)
  ]),
};

export type StockMark = {
  /** USD for one share: one token as a wallet shows it. */
  priceUsd: number;
  /** The pool's 24h move, or null when the feed reports none. */
  change24hPct: number | null;
  /** The token's market cap as that venue reports it (its fully diluted
   *  value where it reports no market cap), or null. The phone token page
   *  reads it (founder, 2026-12-23: "Every token has a known market cap"). */
  marketCapUsd: number | null;
  /** When the feed was asked for this figure (ms). An answer served again
   *  from the minute's keep has the time it was first asked for, so two reads
   *  of one answer can be told from two answers. */
  readAt: number;
  /** Shares one raw token stands for; 1 for most. A raw balance is worth
   *  balance × this × priceUsd, and the pool's own candles are divided by it. */
  sharesPerToken: number;
  /** The pool the figure is from: its candles are the stock's chart. */
  pool: { address: string; createdAt: number | null } | null;
};

/** A pool as either feed describes it. */
type Pool = {
  base: string;
  quote: string | undefined;
  address: string | null;
  createdAt: number | null;
  usd: number | null;
  liquidityUsd: number;
  change24hPct: number | null;
  marketCapUsd: number | null;
};

const cache = new Map<string, { at: number; mark: StockMark | null }>();

const keyOf = (chain: string, address: string) =>
  chain === "solana" ? `solana:${address}` : `${chain}:${address.toLowerCase()}`;

const sameAddress = (chain: StockChain, a: string, b: string) =>
  chain === "solana" ? a === b : a.toLowerCase() === b.toLowerCase();

const positive = (n: number | null): number | null => (n !== null && n > 0 ? n : null);

function num(v: unknown): number | null {
  const n = typeof v === "string" ? Number(v) : typeof v === "number" ? v : NaN;
  return Number.isFinite(n) ? n : null;
}

function quoteHasPrice(chain: StockChain, quote: string | undefined): boolean {
  if (!quote) return false;
  return PRICED_QUOTES[chain].has(chain === "solana" ? quote : quote.toLowerCase()) || stockTokenFor(chain, quote) !== null;
}

type DsPair = {
  baseToken?: { address?: string };
  quoteToken?: { address?: string };
  pairAddress?: string;
  pairCreatedAt?: number | string | null;
  priceUsd?: string | number;
  priceChange?: { h24?: number | string | null } | null;
  liquidity?: { usd?: number | string | null } | null;
  marketCap?: number | string | null;
  fdv?: number | string | null;
};

/** DexScreener's pools for these tokens; null when it did not answer. */
async function dexScreenerPools(chain: StockChain, batch: string[]): Promise<Pool[] | null> {
  try {
    const res = await fetch(`${API}/tokens/v1/${chain}/${batch.join(",")}`, {
      cache: "no-store",
      signal: AbortSignal.timeout(8_000),
    });
    if (!res.ok) return null;
    const body = (await res.json()) as unknown;
    return (Array.isArray(body) ? (body as DsPair[]) : []).map((p) => ({
      base: p.baseToken?.address ?? "",
      quote: p.quoteToken?.address,
      address: p.pairAddress ?? null,
      createdAt: positive(num(p.pairCreatedAt)),
      usd: num(p.priceUsd),
      liquidityUsd: num(p.liquidity?.usd) ?? 0,
      change24hPct: num(p.priceChange?.h24),
      marketCapUsd: positive(num(p.marketCap)) ?? positive(num(p.fdv)),
    }));
  } catch {
    return null;
  }
}

type GtRef = { data?: { id?: string } | null };
type GtPool = {
  type?: string;
  attributes?: {
    address?: string;
    pool_created_at?: string | null;
    base_token_price_usd?: string | null;
    reserve_in_usd?: string | null;
    price_change_percentage?: { h24?: string | null } | null;
    market_cap_usd?: string | null;
    fdv_usd?: string | null;
  };
  relationships?: { base_token?: GtRef; quote_token?: GtRef };
};

/** CoinGecko's top pools for these tokens; null when it did not answer, or
 *  when this is production and there is no key to ask with. */
async function coinGeckoPools(chain: StockChain, batch: string[]): Promise<Pool[] | null> {
  const cfg = cgConfig();
  if (!cfg) return null;
  const network = GT_NETWORK[chain];
  /** Their ids are the network's name, an underscore, and the address. */
  const address = (ref: GtRef | undefined): string | undefined => {
    const id = ref?.data?.id;
    return id?.startsWith(`${network}_`) ? id.slice(network.length + 1) : undefined;
  };
  try {
    const res = await fetch(`${onchainBase(cfg)}/networks/${network}/tokens/multi/${batch.join(",")}?include=top_pools`, {
      headers: { accept: "application/json", ...cfg.headers },
      cache: "no-store",
      signal: AbortSignal.timeout(6_000),
    });
    if (!res.ok) return null;
    const body = (await res.json()) as { included?: GtPool[] } | null;
    return (body?.included ?? []).map((p) => {
      const a = p.attributes ?? {};
      const cap = positive(num(a.market_cap_usd));
      const diluted = positive(num(a.fdv_usd));
      return {
        base: address(p.relationships?.base_token) ?? "",
        quote: address(p.relationships?.quote_token),
        address: a.address ?? null,
        createdAt: positive(num(Date.parse(a.pool_created_at ?? ""))),
        usd: num(a.base_token_price_usd),
        liquidityUsd: num(a.reserve_in_usd) ?? 0,
        change24hPct: num(a.price_change_percentage?.h24),
        // Their supply figure can lag a mint: a cap over the diluted value
        // is not one.
        marketCapUsd: cap !== null && diluted !== null ? Math.min(cap, diluted) : (cap ?? diluted),
      };
    });
  } catch {
    return null;
  }
}

/** The deepest pool that can price `address`, or null. */
function bestPool(chain: StockChain, address: string, pools: readonly Pool[]): (Pool & { usd: number }) | null {
  let best: Pool | null = null;
  for (const p of pools) {
    // Only pools where the STOCK is the base token: there the pool's price is
    // the stock's. A pool quoting the stock prices something else.
    if (!sameAddress(chain, p.base, address)) continue;
    if (!quoteHasPrice(chain, p.quote)) continue;
    if (!best || p.liquidityUsd > best.liquidityUsd) best = p;
  }
  return best && best.usd !== null && best.usd > 0 && best.liquidityUsd >= MIN_MARK_LIQ_USD ? { ...best, usd: best.usd } : null;
}

/**
 * Marks for the given registry stocks on one chain. Never throws: a stock
 * neither feed can mark is absent from the map, which the caller renders as
 * unpriced.
 *
 * `maxAgeMs`: take a kept answer only if it is younger than this (it is never
 * kept past its minute). For a caller about to act on the figure.
 */
export async function stockMarks(
  chain: StockChain,
  addresses: string[],
  opts: { maxAgeMs?: number } = {}
): Promise<Map<string, StockMark>> {
  const out = new Map<string, StockMark>();
  const now = Date.now();
  const keptFor = Math.min(TTL_MS, opts.maxAgeMs ?? TTL_MS);
  const need: string[] = [];
  for (const a of addresses) {
    const hit = cache.get(keyOf(chain, a));
    if (hit && now - hit.at < keptFor) {
      if (hit.mark) out.set(keyOf(chain, a), hit.mark);
    } else {
      need.push(a);
    }
  }
  if (need.length === 0) return out;

  const reading = sharesPerToken(chain);
  const batches: string[][] = [];
  for (let i = 0; i < need.length; i += BATCH) batches.push(need.slice(i, i + BATCH));
  await Promise.all(
    batches.map(async (batch) => {
      const first = await dexScreenerPools(chain, batch);
      const found = new Map(batch.map((a) => [a, bestPool(chain, a, first ?? [])]));
      const missing = batch.filter((a) => !found.get(a));
      if (missing.length > 0) {
        const second = await coinGeckoPools(chain, missing);
        for (const a of missing) found.set(a, bestPool(chain, a, second ?? []));
      }
      const shares = await reading;
      for (const a of batch) {
        const pool = found.get(a) ?? null;
        // Unmarked because the first feed did not answer: not kept, so it is
        // asked again next time.
        if (!pool && first === null) continue;
        const per = shares(a);
        const mark: StockMark | null = pool && {
          priceUsd: pool.usd / per,
          change24hPct: pool.change24hPct,
          marketCapUsd: pool.marketCapUsd,
          readAt: now,
          sharesPerToken: per,
          pool: pool.address ? { address: pool.address, createdAt: pool.createdAt } : null,
        };
        cache.set(keyOf(chain, a), { at: now, mark });
        if (mark) out.set(keyOf(chain, a), mark);
      }
    })
  );
  return out;
}

/** The map key stockMarks uses for (chain, address). */
export function stockMarkKey(chain: string, address: string): string {
  return keyOf(chain, address);
}
