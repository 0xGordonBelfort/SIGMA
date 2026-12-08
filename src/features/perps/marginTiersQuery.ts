// WHAT GET /api/perps/margin-tiers ACCEPTS: the three things that name one
// margin table, and nothing else. Like the candle and book routes
// (candleQuery.ts, bookQuery.ts) it never takes an address to read from: the
// network is one of two names, and the server picks the venue's address for
// it. Pure; marginTiersQuery.check.ts runs it.
import type { VenueNet } from "./hl/readBudget";

export interface MarginTiersQuery {
  net: VenueNet;
  /** The builder venue whose table list it is ("xyz"), or "" for the main
   *  venue's. */
  dex: string;
  /** The table's id on that venue. */
  id: number;
}

/** A builder venue's name, as it stands before the colon in its markets'
 *  names (candleQuery.ts VENUE_COIN). */
const DEX = /^[a-z0-9]{1,12}$/;
/** A table id: a whole number of at most six digits, no sign, no leading
 *  zero but for 0 itself. */
const ID = /^(?:0|[1-9][0-9]{0,5})$/;

/** The query as a read, or null when any part of it is not one this route
 *  serves. Nothing is repaired or defaulted. */
export function parseMarginTiersQuery(params: URLSearchParams): MarginTiersQuery | null {
  const net = params.get("net");
  const dex = params.get("dex") ?? "";
  const id = params.get("id");
  if (net !== "testnet" && net !== "mainnet") return null;
  if (dex !== "" && !DEX.test(dex)) return null;
  // A builder venue's markets exist on mainnet only (hl/readNetwork.ts).
  if (dex !== "" && net !== "mainnet") return null;
  if (id == null || !ID.test(id)) return null;
  return { net, dex, id: Number(id) };
}

/** The same three things as the query string the page sends. */
export function marginTiersQueryString(q: MarginTiersQuery): string {
  const params = new URLSearchParams({ net: q.net, id: String(q.id) });
  if (q.dex) params.set("dex", q.dex);
  return params.toString();
}
