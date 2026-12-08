// WHAT POST /api/perps/read-failure KEEPS of a browser's report that a read
// of the venue failed (readReport.ts sends it). The route is open to any
// page of this app, so nothing in a report is trusted: every field is
// checked against what it may be, cut to a short length, and anything else
// is dropped. What comes out is one small object of plain values, safe to
// write to the server's log. Pure; readReportBody.check.ts runs it.

export interface ReadReport {
  /** "tiers": a margin table, which the side bands are built on. "account"
   *  and "orders": a signed-in tester's own balance and positions, and their
   *  open orders. The report says only that the read failed and how: no
   *  address, no balance, nothing of the account. */
  what: "markets" | "candles" | "book" | "tiers" | "account" | "orders";
  /** "BTC, 5m" for candles; "BTC" for the order book; null for the market
   *  list and for a margin table. */
  market: string | null;
  kind: "status" | "network" | "timeout" | "notData" | "other";
  status: number | null;
  /** The error's own words, as the browser had them (the venue's name
   *  already taken out there). */
  raw: string;
  /** The page got the data from this app's server instead. */
  recovered: boolean;
  /** How that went: "ok", or the fallback's own error. */
  via: string;
  /** The window's size, in CSS pixels. */
  vw: number | null;
  vh: number | null;
}

const WHATS = new Set<unknown>(["markets", "candles", "book", "tiers", "account", "orders"]);
/** An account address, wherever it stands in a line of text. */
const ADDRESS = /0x[0-9a-fA-F]{40}/g;
const KINDS = new Set(["status", "network", "timeout", "notData", "other"]);
/** A market, and for candles its timeframe after a comma. */
const MARKET = /^[A-Za-z0-9:]{1,30}(?:, [A-Za-z0-9]{1,3})?$/;

/** Printable text only, one line, cut to `max`. */
const text = (v: unknown, max: number): string =>
  typeof v === "string" ? v.replace(/[^\x20-\x7E]+/g, " ").trim().slice(0, max) : "";
const px = (v: unknown): number | null => (typeof v === "number" && Number.isInteger(v) && v > 0 && v < 20_000 ? v : null);

/** The report, or null when the body is not one. */
export function cleanReadReport(body: unknown): ReadReport | null {
  if (body == null || typeof body !== "object" || Array.isArray(body)) return null;
  const b = body as Record<string, unknown>;
  if (!WHATS.has(b.what as string)) return null;
  if (typeof b.kind !== "string" || !KINDS.has(b.kind)) return null;
  const status = typeof b.status === "number" && Number.isInteger(b.status) && b.status >= 100 && b.status <= 599 ? b.status : null;
  const market = typeof b.market === "string" && MARKET.test(b.market) ? b.market : null;
  return {
    what: b.what as ReadReport["what"],
    market,
    kind: b.kind as ReadReport["kind"],
    status,
    // An account address has no business in a log line, whoever sent it.
    raw: text(b.raw, 200).replace(ADDRESS, "0x[address]"),
    recovered: b.recovered === true,
    via: text(b.via, 60),
    vw: px(b.vw),
    vh: px(b.vh),
  };
}
