// WHAT A FAILED READ SAYS (founder, 2026-12-07, of a laptop whose chart read
// "Couldn't load the chart. Try again." while everything round it drew:
// "Add a visible error state in the chart panel that logs the actual failure
// reason instead of the generic retry message, so we can see what's dying").
// Until then the two reads the chart waits on (the market list's first load
// and the candles) threw their reason away: every failure, whatever it was,
// became the same sentence.
//
// A failure is kept as what was being read, what kind of failure it was, the
// status where the venue answered with one, the error's own words, when it
// last failed and how many tries have failed in a row. Two functions turn
// that into what the chart panel prints: one sentence in plain words, and a
// short line of the facts.
//
// This file must never: name the venue (user-facing copy never does: the
// error's own words are passed through `withoutVenue`), guess a cause it
// cannot see (a status is reported as that status, with what that status
// means and nothing more), or read the clock (the caller hands the time in).
// Pure.

export type ReadFailureKind =
  /** The venue answered, with a status that is not a success. */
  | "status"
  /** The request never got an answer it could read: no connection, a
   *  blocker, a dropped connection, a refused cross-origin request. */
  | "network"
  /** No answer inside the time the read allows. */
  | "timeout"
  /** An answer arrived and was not the data asked for (a sign-in page, a
   *  proxy's page, a body cut short). */
  | "notData"
  /** Anything else: reported in the error's own words. */
  | "other";

export interface ReadFailure {
  /** Which read: the market list's first load, the chart's candles, or the
   *  order book (the Book tab prints that one: OrderBook.tsx). */
  what: "markets" | "candles" | "book";
  kind: ReadFailureKind;
  /** The status the venue answered with; null where there was no answer. */
  status: number | null;
  /** The error's own name and message, with the venue's name taken out. */
  raw: string;
  /** For candles: the market and the timeframe, "BTC, 5m". For the order
   *  book: the market, "BTC". */
  market: string | null;
  /** When the latest try failed, in ms, and how many have failed in a row. */
  at: number;
  tries: number;
}

/** Error text without the venue's name: its hosts become "the venue" (or
 *  "the test network" for the test one), and so does the bare name. */
export function withoutVenue(text: string): string {
  return text
    .replace(/https?:\/\/api\.hyperliquid-testnet\.xyz[^\s"')]*/gi, "the test network")
    .replace(/wss?:\/\/api\.hyperliquid-testnet\.xyz[^\s"')]*/gi, "the test network")
    .replace(/(?:https?|wss?):\/\/[a-z0-9.-]*hyperliquid[a-z0-9.-]*[^\s"')]*/gi, "the venue")
    .replace(/hyperliquid[\s-]*testnet/gi, "the test network")
    .replace(/hyperliquid/gi, "the venue");
}

const NETWORK_WORDS = /failed to fetch|load failed|networkerror|network request failed|network connection was lost|err_network|err_internet|err_connection|err_name_not_resolved|could not connect|cors/i;

/** What kind of failure an error thrown by a read is. The reads throw
 *  `HL_INFO_<status>` for an answer that is not a success and
 *  `HL_INFO_TIMEOUT` for their own time limit (hl/client.ts); a browser
 *  throws a TypeError for a request that did not get through, and a
 *  SyntaxError for a body that is not JSON. */
export function classifyReadError(err: unknown): Pick<ReadFailure, "kind" | "status" | "raw"> {
  const name = err instanceof Error ? err.name : "";
  const message = err instanceof Error ? err.message : typeof err === "string" ? err : "";
  const status = /^HL_INFO_(\d{3})$/.exec(message);
  if (status) return { kind: "status", status: Number(status[1]), raw: `status ${status[1]}` };
  if (message === "HL_INFO_TIMEOUT" || name === "TimeoutError") return { kind: "timeout", status: null, raw: "timeout" };
  const raw = withoutVenue([name && name !== "Error" ? name : "", message].filter(Boolean).join(": ")) || "no reason given";
  if (name === "SyntaxError" || /_SHAPE$/.test(message) || /unexpected token|not valid json|unexpected end of/i.test(message)) {
    return { kind: "notData", status: null, raw };
  }
  if (name === "TypeError" || NETWORK_WORDS.test(message)) return { kind: "network", status: null, raw };
  return { kind: "other", status: null, raw };
}

/** What a status means, and nothing it does not say. */
function statusMeaning(status: number): string {
  if (status === 429) return "too many requests from this network address";
  if (status === 403) return "refused for this network address";
  if (status === 404) return "not found";
  if (status === 400 || status === 422) return "the request was rejected";
  if (status === 408 || status === 504) return "it timed out on the way";
  if (status >= 500) return "the venue's server failed";
  return "an answer the page cannot use";
}

/** The failure in one sentence of plain words: what was being read, then
 *  what happened. "Candles for BTC, 5m: the venue answered 429, too many
 *  requests from this network address." */
export function readFailureSentence(f: ReadFailure): string {
  const subject =
    f.what === "candles"
      ? f.market
        ? `Candles for ${f.market}`
        : "Candles"
      : f.what === "book"
        ? f.market
          ? `The order book for ${f.market}`
          : "The order book"
        : "The market list";
  switch (f.kind) {
    case "status":
      return `${subject}: the venue answered ${f.status}, ${statusMeaning(f.status ?? 0)}.`;
    case "network":
      return `${subject}: the request did not get through (no connection, a blocker, or the connection dropped).`;
    case "timeout":
      return `${subject}: no answer in time.`;
    case "notData":
      return `${subject}: the answer was not ${f.what === "book" ? "an order book" : "chart data"} (a sign-in page or a proxy may have answered).`;
    default:
      return `${subject}: ${f.raw}.`;
  }
}

/** The facts under the sentence: the error's own words, how many tries have
 *  failed and when the last one did. `clock` prints a time of day. */
export function readFailureFacts(f: ReadFailure, clock: (ms: number) => string): string {
  const tries = f.tries === 1 ? "failed once" : `failed ${f.tries} times`;
  return [f.raw, tries, `last at ${clock(f.at)}`].join(" · ");
}
