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
// A MARGIN TABLE is the fourth (the same day): what the liquidation estimate
// and so the chart's side bands are built on.
import "server-only";
import type { Bar } from "@/features/max-ai/types";
import type { BookQuery } from "../bookQuery";
import type { CandleQuery } from "../candleQuery";
import {
  fetchBookFrom,
  fetchCandlesFrom,
  fetchListedMarginTables,
  fetchMarginTable,
  fetchMarketsDirect,
  type Book,
  type MarginTierRow,
  type PerpMarket,
} from "../hl/client";
import type { MarginTiersQuery } from "../marginTiersQuery";
import { fallbackCache } from "../venueFallbackCache";

/** The market list moves with the price: a few seconds old is as good as the
 *  browser's own poll (every 10 s). */
const markets = fallbackCache<PerpMarket[]>({ ttlMs: 5_000, staleMs: 60_000, perMinute: 12, maxKeys: 1, now: Date.now });

/** A candle snapshot is where a chart starts; the live feed carries on from
 *  it, so one a few seconds old draws the same chart. */
const CANDLES = { ttlMs: 10_000, staleMs: 120_000, maxKeys: 300, now: Date.now };
const candles = {
  // 15 × about 24 = 360 a minute at the most (it was 30 until the order
  // book, the margin tables and a tester's own account took their shares of
  // the same 1,200; a page load asks for five different ones, an answer
  // serves every browser for ten seconds, and one up to two minutes old is
  // handed out when no read may start).
  testnet: fallbackCache<Bar[]>({ ...CANDLES, perMinute: 15 }),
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
  // 80 × 2 = 160 a minute at the most. With the list's 240, the candles'
  // 360, the margin tables' 160 and a tester's own account's 240
  // (server/venueAccount.ts) that is 1,160 of one address's 1,200. One
  // market read without a pause is 40 a minute; a third market at once is
  // where answers start to be the few-seconds-old ones.
  testnet: fallbackCache<Book>({ ...BOOK, perMinute: 80 }),
  // 40 × 2 = 80: one market's worth, beside what else reads mainnet.
  mainnet: fallbackCache<Book>({ ...BOOK, perMinute: 40 }),
};

/** One market's order book, for a browser. Throws likewise. */
export const bookForBrowser = (q: BookQuery): Promise<Book> => books[q.net].get(q.coin, () => fetchBookFrom(q.net, q.coin));

/** A margin table is the venue's configuration, not market data: it changes
 *  when the venue changes a market's leverage, which is rare. So what is
 *  read is kept for half an hour, and an answer up to a day old is handed
 *  out when no read may start or one fails (a table a day old is right far
 *  more often than no side bands at all).
 *  TWO READS, kept apart so that switching markets cannot use the allowance
 *  up: the venue's LIST of tables (one request, 20, which holds every
 *  multi-tier table: BTC's and ETH's are there) and, for a flat table the
 *  list does not hold, that ONE table (20). At most 2 lists and 6 tables
 *  start in a minute on the test network: 160. There are only a handful of
 *  tables, so a server that has been up a few minutes has them all. */
const TABLES = { ttlMs: 30 * 60_000, staleMs: 24 * 60 * 60_000, now: Date.now };
const listedTables = {
  testnet: fallbackCache<[number, MarginTierRow[]][]>({ ...TABLES, perMinute: 2, maxKeys: 8 }),
  mainnet: fallbackCache<[number, MarginTierRow[]][]>({ ...TABLES, perMinute: 2, maxKeys: 8 }),
};
const flatTables = {
  testnet: fallbackCache<MarginTierRow[]>({ ...TABLES, perMinute: 6, maxKeys: 200 }),
  mainnet: fallbackCache<MarginTierRow[]>({ ...TABLES, perMinute: 3, maxKeys: 200 }),
};

/** One margin table, for a browser. Throws likewise, or
 *  HL_MARGIN_TIERS_MISSING for a table the venue does not have. */
export async function marginTiersForBrowser(q: MarginTiersQuery): Promise<MarginTierRow[]> {
  const listed = await listedTables[q.net].get(q.dex, () => fetchListedMarginTables(q.net, q.dex));
  const found = listed.find(([id]) => id === q.id)?.[1];
  if (found && found.length > 0) return found;
  return flatTables[q.net].get(String(q.id), async () => {
    const tiers = await fetchMarginTable(q.net, q.id);
    // No tiers is no answer, and is not kept as one.
    if (tiers.length === 0) throw new Error("HL_MARGIN_TIERS_MISSING");
    return tiers;
  });
}
