import "server-only";

// The pool a token that did not launch on Sigma trades in, and one read of the
// board's market feed for it. The token page's chart, its Activity tab and its
// About tab (api/market-tokens/{chart,trades,about}) all ask through here, so
// they are about the same pool and the same token.

import { cgConfig } from "@/lib/marketTokens/coingecko7d";
import { quoteHasPrice, tokenKey, type Chain } from "@/lib/marketTokens/dexscreener";
import { liveTokens } from "@/lib/marketTokens/figures";
import { onchainBase } from "@/lib/marketTokens/priceHistory";
import { coinOf } from "@/lib/marketTokens/wholeCoin";
import { prisma } from "@/lib/prisma";
import { stockTokenFor } from "@/lib/stocks/spotEquities";
import { stockMarkKey, stockMarks } from "@/lib/stocks/stockPrices";

/** The pool behind each token, kept for ten minutes: a board token's most
 *  liquid pair (its MarketToken row), a registry stock's own (stockPrices).
 *  `token` is the address as the feed knows it, `per` what the feed's prices
 *  are divided by: shares in one raw token (1 for everything but a stock).
 *  `coin` is the coin it is, for wholeCoins, when CoinGecko knows it. */
export type TokenPool = { token: string; pool: string | null; createdAt: number | null; per: number; coin: string | null } | null;

const POOL_MS = 10 * 60_000;
const POOLS_MAX = 2_000;
const pools = new Map<string, { at: number; pool: TokenPool }>();

export async function poolOf(chain: Chain, address: string): Promise<TokenPool> {
  const key = `${chain}:${chain === "solana" ? address : address.toLowerCase()}`;
  const hit = pools.get(key);
  if (hit && Date.now() - hit.at < POOL_MS) return hit.pool;
  const keep = (pool: TokenPool): TokenPool => {
    if (pools.size >= POOLS_MAX) pools.clear();
    pools.set(key, { at: Date.now(), pool });
    return pool;
  };
  const stock = stockTokenFor(chain, address);
  if (stock) {
    const mark = (await stockMarks(stock.chain, [stock.address])).get(stockMarkKey(stock.chain, stock.address));
    // Kept only once there is one: a feed that did not answer is asked again.
    const from = mark?.pool ?? null;
    const pool = { token: stock.address, pool: from?.address ?? null, createdAt: from?.createdAt ?? null, per: mark?.sharesPerToken ?? 1, coin: null };
    return from ? keep(pool) : pool;
  }
  const row = await prisma.marketToken.findFirst({
    // A Solana mint is case-sensitive; an EVM address is not, and the board
    // stores it in mixed case.
    where: { chain, tokenAddress: chain === "solana" ? address : { equals: address, mode: "insensitive" } },
    select: { chain: true, tokenAddress: true, pairAddress: true, pairCreatedAt: true, quoteAddress: true, coingeckoId: true },
  });
  if (!row) return keep(null);
  // A pool against a token nobody else prices draws whatever its maker likes
  // (dexscreener betterPool): look for a real one before drawing from it.
  const from = (!quoteHasPrice(chain, row.quoteAddress) && (await liveTokens([row])).get(tokenKey(row))) || row;
  return keep({
    token: row.tokenAddress,
    pool: from.pairAddress || null,
    createdAt: from.pairCreatedAt?.getTime() ?? null,
    per: 1,
    coin: row.coingeckoId && coinOf(row.coingeckoId),
  });
}

const TIMEOUT_MS = 8_000;

/** The last good answers this instance read, for when the feed says no: it
 *  counts calls by the minute, and a chart a few minutes old is better than
 *  none. Never for longer than that. */
const LAST_MS = 5 * 60_000;
const LAST_MAX = 100;
const last = new Map<string, { at: number; json: unknown }>();

/** One read of the feed. `json` is null when it answered with anything but a
 *  200; `status` 0 is no answer at all. Shared by every instance for `ttlS`
 *  seconds: one upstream call per path and interval, whoever is looking.
 *
 *  AND NEVER OLDER THAN THAT. Next hands out an answer that has run out once
 *  more while it fetches the next one, so whoever opened a token first after a
 *  quiet hour was shown its trades, and its chart, as they stood an hour ago.
 *  The interval is therefore part of the address an answer is kept under. It
 *  stands in the fragment, which is never sent. */
export async function feedGet(path: string, ttlS: number): Promise<{ status: number; json: unknown | null }> {
  const cfg = cgConfig();
  if (!cfg) return { status: 0, json: null };
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
  let status = 0;
  try {
    const res = await fetch(`${onchainBase(cfg)}${path}#${Math.floor(Date.now() / (ttlS * 1000))}`, {
      headers: { accept: "application/json", ...cfg.headers },
      signal: ctrl.signal,
      next: { revalidate: ttlS },
    });
    status = res.status;
    if (res.ok) {
      const json: unknown = await res.json();
      last.delete(path);
      last.set(path, { at: Date.now(), json });
      if (last.size > LAST_MAX) last.delete(last.keys().next().value as string);
      return { status, json };
    }
  } catch {
    status = 0;
  } finally {
    clearTimeout(timer);
  }
  const was = status === 404 ? undefined : last.get(path);
  return was && Date.now() - was.at < LAST_MS ? { status: 200, json: was.json } : { status, json: null };
}
