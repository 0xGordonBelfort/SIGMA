// THE TWO PUBLIC READS THE SERVER MAKES FOR A BROWSER THAT COULD NOT MAKE
// THEM ITSELF: the test network's market list and a market's candles
// (hl/client.ts, "When this browser cannot read the venue", says when a
// browser asks, and why some cannot read the venue themselves).
//
// READ-ONLY public data, the same requests the browser makes, from the
// server's own network address. Nothing here reads a cookie, a header or an
// account, signs anything, or can reach any address but the venue's two info
// endpoints, which this file's callers never name: they say "testnet" or
// "mainnet".
//
// The server's address has an allowance of its own (hl/readBudget.ts), and it
// is shared with whatever else runs from that address. So every read goes
// through a short memory (venueFallbackCache.ts): the same answer serves
// every browser for a few seconds, and only so many reads start in a minute.
// The caps below are a part of one address's 1,200 a minute, not all of it:
// the market list costs 20, a candle read 20 plus one for each 60 candles.
import "server-only";
import type { Bar } from "@/features/max-ai/types";
import type { CandleQuery } from "../candleQuery";
import { fetchCandlesFrom, fetchMarketsDirect, type PerpMarket } from "../hl/client";
import { fallbackCache } from "../venueFallbackCache";

/** The market list moves with the price: a few seconds old is as good as the
 *  browser's own poll (every 10 s). */
const markets = fallbackCache<PerpMarket[]>({ ttlMs: 5_000, staleMs: 60_000, perMinute: 12, maxKeys: 1, now: Date.now });

/** A candle snapshot is where a chart starts; the live feed carries on from
 *  it, so one a few seconds old draws the same chart. */
const CANDLES = { ttlMs: 10_000, staleMs: 120_000, maxKeys: 300, now: Date.now };
const candles = {
  // 30 × about 24 = 720 a minute at the most, with the market list's 240.
  testnet: fallbackCache<Bar[]>({ ...CANDLES, perMinute: 30 }),
  // Mainnet's allowance is also what the universe and the trader clusters
  // are read from (server/traderClusterSource.ts, api/perps/universe).
  mainnet: fallbackCache<Bar[]>({ ...CANDLES, perMinute: 12 }),
};

/** The test network's market list, for a browser. Throws FALLBACK_BUSY
 *  (venueFallbackCache.ts) or the venue read's own error. */
export const marketsForBrowser = (): Promise<PerpMarket[]> => markets.get("markets", () => fetchMarketsDirect());

/** One candle read, for a browser. Throws likewise. */
export const candlesForBrowser = (q: CandleQuery): Promise<Bar[]> =>
  candles[q.net].get(`${q.coin}|${q.interval}|${q.count}`, () => fetchCandlesFrom(q.net, q.coin, q.interval, q.count));
