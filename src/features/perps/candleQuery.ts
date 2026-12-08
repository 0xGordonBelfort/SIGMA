// WHAT GET /api/perps/candles ACCEPTS: the four things that name one candle
// read, and nothing else. The route never takes an address to read from: the
// network is one of two names, and the server picks the venue's address for
// it. Pure; candleQuery.check.ts runs it.
import type { CandleInterval } from "./hl/client";
import type { VenueNet } from "./hl/readBudget";

/** Every candle length the app reads. Typed against the venue client's own
 *  list, so one added there and not here does not compile. (A list of its
 *  own, not that file's: the client imports this file to build the query.) */
const INTERVALS: Record<CandleInterval, true> = {
  "1m": true,
  "5m": true,
  "15m": true,
  "1h": true,
  "4h": true,
  "1d": true,
  "1w": true,
  "1M": true,
};

export interface CandleQuery {
  net: VenueNet;
  coin: string;
  interval: CandleInterval;
  count: number;
}

/** The most candles one request may ask for. The page asks for 240 at most. */
export const CANDLE_QUERY_MAX = 1_000;

/** A main-venue coin ("BTC", "kPEPE"), or a builder venue's ("xyz:NVDA").
 *  The one rule for a coin in any query this app's server reads the venue
 *  for (bookQuery.ts uses it too). */
export const VENUE_COIN = /^(?:[a-z0-9]{1,12}:)?[A-Za-z0-9]{1,16}$/;
const COUNT = /^[1-9][0-9]{0,3}$/;

/** The query as a read, or null when any part of it is not one this route
 *  serves. Nothing is repaired or defaulted: a caller that asks wrongly is
 *  told so. */
export function parseCandleQuery(params: URLSearchParams): CandleQuery | null {
  const net = params.get("net");
  const coin = params.get("coin");
  const interval = params.get("interval");
  const count = params.get("count");
  if (net !== "testnet" && net !== "mainnet") return null;
  if (coin == null || !VENUE_COIN.test(coin)) return null;
  // A builder venue's markets exist on mainnet only (hl/readNetwork.ts).
  if (coin.includes(":") && net !== "mainnet") return null;
  // Case matters: "1m" is a minute and "1M" a month.
  if (interval == null || !Object.prototype.hasOwnProperty.call(INTERVALS, interval)) return null;
  if (count == null || !COUNT.test(count)) return null;
  const n = Number(count);
  if (n > CANDLE_QUERY_MAX) return null;
  return { net, coin, interval: interval as CandleInterval, count: n };
}

/** The same four things as the query string the page sends. */
export function candleQueryString(q: CandleQuery): string {
  return new URLSearchParams({ net: q.net, coin: q.coin, interval: q.interval, count: String(q.count) }).toString();
}
