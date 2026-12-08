// WHAT GET /api/perps/book ACCEPTS: the two things that name one order book,
// and nothing else. Like the candle route (candleQuery.ts) it never takes an
// address to read from: the network is one of two names, and the server picks
// the venue's address for it. Pure; bookQuery.check.ts runs it.
import { VENUE_COIN } from "./candleQuery";
import type { VenueNet } from "./hl/readBudget";

export interface BookQuery {
  net: VenueNet;
  coin: string;
}

/** The query as a read, or null when any part of it is not one this route
 *  serves. Nothing is repaired or defaulted. */
export function parseBookQuery(params: URLSearchParams): BookQuery | null {
  const net = params.get("net");
  const coin = params.get("coin");
  if (net !== "testnet" && net !== "mainnet") return null;
  if (coin == null || !VENUE_COIN.test(coin)) return null;
  // A builder venue's markets exist on mainnet only (hl/readNetwork.ts).
  if (coin.includes(":") && net !== "mainnet") return null;
  return { net, coin };
}

/** The same two things as the query string the page sends. */
export function bookQueryString(q: BookQuery): string {
  return new URLSearchParams({ net: q.net, coin: q.coin }).toString();
}
