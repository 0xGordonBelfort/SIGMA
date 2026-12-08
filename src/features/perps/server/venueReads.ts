// THE PUBLIC READS THE SERVER MAKES FOR A BROWSER THAT COULD NOT MAKE THEM
// ITSELF: the test network's market list, a market's candles and a market's
// order book (hl/client.ts, "When this browser cannot read the venue", says
// when a browser asks, and why some cannot read the venue themselves).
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
// THE ORDER BOOK is the third (2026-12-08): 2 a read. A browser that cannot
// reach the venue has no live feed either, so it asks for the book again
// every second or two (bookFeed.ts), and the book's cap is what keeps that
// inside the same allowance.
import "server-only";
import type { Bar } from "@/features/max-ai/types";
import type { BookQuery } from "../bookQuery";
import type { CandleQuery } from "../candleQuery";
import { fetchBookFrom, fetchCandlesFrom, fetchMarketsDirect, type Book, type PerpMarket } from "../hl/client";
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

/** A book is only worth showing while it is current: one answer serves every
 *  browser asking for that market for a second and a half (the page asks
 *  that often), and one a few seconds old is handed out only when no read
 *  may start or one fails. Older than that, the browser is told the read
 *  failed and its Book tab says so (bookFeed.ts BOOK_OLD_MS). */
const BOOK = { ttlMs: 1_500, staleMs: 4_000, maxKeys: 60, now: Date.now };
const books = {
  // 100 × 2 = 200 a minute at the most: with the list's 240 and the candles'
  // 720, still under one address's 1,200. One market read without a pause
  // is 40 a minute; a third market at once is where answers start to be the
  // few-seconds-old ones.
  testnet: fallbackCache<Book>({ ...BOOK, perMinute: 100 }),
  // 40 × 2 = 80: one market's worth, beside what else reads mainnet.
  mainnet: fallbackCache<Book>({ ...BOOK, perMinute: 40 }),
};

/** One market's order book, for a browser. Throws likewise. */
export const bookForBrowser = (q: BookQuery): Promise<Book> => books[q.net].get(q.coin, () => fetchBookFrom(q.net, q.coin));
