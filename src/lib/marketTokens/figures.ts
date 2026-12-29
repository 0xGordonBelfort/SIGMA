import "server-only";

// figures — what a token on the board costs and is worth, this minute.
//
// Founder, 2026-12-25: "make sure the prices and the markets are correct
// metrics for these tokens." Every server reader of a MarketToken's price or
// market cap goes through here: the board (api/market-tokens), a thesis's
// entry (thesis/assets) and the alert sweep.
//
// ── THE PRICE ──
// DexScreener's, read by the token's name and shared by everyone for a minute,
// from the pool betterPool picks. The stored row stands in when it does not
// answer; the sync keeps that current (sync.ts refreshStoredTokens). A stock's
// is for one SHARE, as everywhere on screen.
//
// ── THE MARKET CAP ──
//   a stock        every share of its company (stocks/companies)
//   a known coin   all of it that circulates, on every chain (wholeCoin)
//   any other      the feed's own, its supply on its one chain
//
// ⚠️ The DATABASE keeps the feed's own. The sync's rules weigh a cap against
// the pool on the same chain, and a whole coin's would fail them.

import { companyCap } from "@/lib/stocks/companies";
import { companyFor, stockTokenFor, type StockToken } from "@/lib/stocks/spotEquities";
import { sharesPerToken } from "@/lib/stocks/stockShares";
import { pairsIn, readAgain, realPool, rereadPlan, tokenKey, type NormalizedToken, type StoredToken } from "./dexscreener";
import { coinOf, isCarried, wholeCoins } from "./wholeCoin";

const SHARED_S = 60;
const TIMEOUT_MS = 2_500;

/** One read, shared for a minute and never older. Next hands out an answer
 *  that has run out once more while it fetches the next, so the minute is part
 *  of the address (as in tokenPool's feedGet; a fragment is never sent). */
async function read(url: string): Promise<unknown> {
  try {
    const res = await fetch(`${url}#${Math.floor(Date.now() / (SHARED_S * 1000))}`, {
      headers: { accept: "application/json" },
      signal: AbortSignal.timeout(TIMEOUT_MS),
      next: { revalidate: SHARED_S },
    });
    return res.ok ? await res.json() : null;
  } catch {
    return null;
  }
}

/** What the feed says of these tokens now (see readAgain: null is an answer,
 *  absent is not one). */
export async function liveTokens(rows: readonly StoredToken[]): Promise<Map<string, NormalizedToken | null>> {
  const plan = rereadPlan(rows);
  return readAgain(plan, await Promise.all(plan.map(async (p) => pairsIn(await read(p.url)))));
}

/** The same for coins the board may not have, by their addresses alone. */
export async function coinsByAddress(coins: readonly Omit<StoredToken, "pairAddress">[]): Promise<Map<string, NormalizedToken | null>> {
  const plan = rereadPlan(coins.map((c) => ({ ...c, pairAddress: "" }))).filter((p) => p.url.includes("/tokens/"));
  return readAgain(plan, await Promise.all(plan.map(async (p) => pairsIn(await read(p.url)))));
}

/** What one coin costs on the market, whether the board has it or not. Null when
 *  the feed did not answer, or knows no pool whose price says anything. */
export async function marketPrice(chain: string, tokenAddress: string): Promise<number | null> {
  const now = (await coinsByAddress([{ chain, tokenAddress }])).get(tokenKey({ chain, tokenAddress }));
  return now && realPool(now) && now.priceUsd !== null && now.priceUsd > 0 ? now.priceUsd : null;
}

const NUMBERS = [
  "priceUsd",
  "marketCapUsd",
  "fdvUsd",
  "volume24hUsd",
  "volume5mUsd",
  "volume1hUsd",
  "volume6hUsd",
  "liquidityUsd",
  "change24hPct",
  "change5mPct",
  "change1hPct",
  "change6hPct",
  "txns24h",
  "txns5m",
  "txns1h",
  "txns6h",
] as const;
type Numbers = Record<(typeof NUMBERS)[number], number | null>;

/** A MarketToken row, or as much of one as a reader selected. */
type StoredRow = StoredToken & {
  imageUrl: string | null;
  /** Which coin it is. Without it, the market cap is the feed's own. */
  coingeckoId: string | null;
} & Partial<Record<keyof Numbers, { toString(): string } | null>>;

export type Figures = Numbers & {
  imageUrl: string | null;
  /** False when the feed did not answer: the figures are the stored row's. */
  live: boolean;
};

/** These rows with today's figures in place of the stored ones. A token that
 *  trades nowhere any more has none. Never throws. */
export async function withFigures<T extends StoredRow>(rows: readonly T[]): Promise<(Omit<T, keyof Figures> & Figures)[]> {
  const stockChains = [...new Set(rows.flatMap((r) => stockTokenFor(r.chain, r.tokenAddress)?.chain ?? []))];
  const [live, coins, ...scales] = await Promise.all([
    liveTokens(rows),
    wholeCoins(rows.flatMap((r) => (r.coingeckoId ? [coinOf(r.coingeckoId)] : []))),
    ...stockChains.map(async (c: StockToken["chain"]) => [c, await sharesPerToken(c)] as const),
  ]);
  const shares = new Map<string, (address: string) => number>(scales);

  return rows.map((row) => {
    const now = live.get(tokenKey(row));
    const said: Partial<Record<keyof Numbers, unknown>> = now === undefined ? row : (now ?? {});
    const n = Object.fromEntries(NUMBERS.map((k) => [k, said[k] == null ? null : Number(said[k])])) as Numbers;
    const pool = now && {
      pairAddress: now.pairAddress,
      dexId: now.dexId,
      dexUrl: now.dexUrl,
      quoteSymbol: now.quoteSymbol,
      quoteAddress: now.quoteAddress,
      pairCreatedAt: now.pairCreatedAt,
    };

    const company = companyFor(row.chain, row.tokenAddress);
    const id = row.coingeckoId;
    const coin = id ? coins.get(coinOf(id)) : undefined;
    if (n.priceUsd !== null) n.priceUsd /= shares.get(row.chain)?.(row.tokenAddress) ?? 1;
    if (company) {
      n.marketCapUsd = n.fdvUsd = n.priceUsd === null ? null : companyCap(company, n.priceUsd);
    } else if (coin?.supply && n.priceUsd !== null) {
      n.marketCapUsd = coin.supply * n.priceUsd;
      n.fdvUsd = Math.max(coin.diluted ?? 0, coin.supply) * n.priceUsd;
    } else if (id && isCarried(id)) {
      // The feed's figure for a copy is the part that crossed the bridge.
      n.marketCapUsd = n.fdvUsd = null;
    }
    return {
      ...row,
      ...pool,
      ...n,
      imageUrl: company?.logo ?? now?.imageUrl ?? row.imageUrl ?? coin?.image ?? null,
      live: now !== undefined,
    };
  });
}
