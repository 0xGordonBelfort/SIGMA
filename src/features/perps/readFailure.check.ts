// Self-check for what a failed chart read says (readFailure.ts). Pure.
//   npx tsx src/features/perps/readFailure.check.ts
import { classifyReadError, readFailureFacts, readFailureSentence, withoutVenue, type ReadFailure } from "./readFailure";

let failed = 0;
const eq = (name: string, got: unknown, want: unknown) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) failed++;
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${ok ? "" : ` — got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`}`);
};
const named = (name: string, message: string) => {
  const e = new Error(message);
  e.name = name;
  return e;
};

// What kind of failure an error is.
eq("an answer that is not a success keeps its status", classifyReadError(new Error("HL_INFO_429")), { kind: "status", status: 429, raw: "status 429" });
eq("a 404 is a 404", classifyReadError(new Error("HL_INFO_404")), { kind: "status", status: 404, raw: "status 404" });
eq("the read's own time limit", classifyReadError(new Error("HL_INFO_TIMEOUT")), { kind: "timeout", status: null, raw: "timeout" });
eq("a browser's timeout error", classifyReadError(named("TimeoutError", "signal timed out")).kind, "timeout");
eq("Chrome: the request did not get through", classifyReadError(named("TypeError", "Failed to fetch")), { kind: "network", status: null, raw: "TypeError: Failed to fetch" });
eq("Safari says it another way", classifyReadError(named("TypeError", "Load failed")), { kind: "network", status: null, raw: "TypeError: Load failed" });
eq("Firefox too", classifyReadError(named("TypeError", "NetworkError when attempting to fetch resource.")).kind, "network");
eq("a body that is not JSON", classifyReadError(named("SyntaxError", "Unexpected token '<', \"<!DOCTYPE \"... is not valid JSON")).kind, "notData");
eq("a reply of the wrong shape", classifyReadError(new Error("HL_FUNDING_SHAPE")).kind, "notData");
eq("anything else is reported in its own words", classifyReadError(named("RangeError", "Invalid time value")), { kind: "other", status: null, raw: "RangeError: Invalid time value" });
eq("a thrown string", classifyReadError("boom"), { kind: "other", status: null, raw: "boom" });
eq("nothing at all", classifyReadError(undefined), { kind: "other", status: null, raw: "no reason given" });

// The venue is never named.
eq("its hosts and its name are taken out of an error's words", [withoutVenue("Failed to fetch https://api.hyperliquid.xyz/info"), withoutVenue("POST https://api.hyperliquid-testnet.xyz/info 429"), withoutVenue("Hyperliquid testnet is down"), withoutVenue("wss://api.hyperliquid.xyz/ws closed")], [
  "Failed to fetch the venue",
  "POST the test network 429",
  "the test network is down",
  "the venue closed",
]);
eq("and out of a classified error", classifyReadError(named("TypeError", "Failed to fetch https://api.hyperliquid-testnet.xyz/info")).raw, "TypeError: Failed to fetch the test network");

// What the chart panel prints.
const f = (over: Partial<ReadFailure>): ReadFailure => ({ what: "candles", kind: "status", status: 429, raw: "status 429", market: "BTC, 5m", at: 0, tries: 3, ...over });
eq("a rate limit, in one sentence", readFailureSentence(f({})), "Candles for BTC, 5m: the venue answered 429, too many requests from this network address.");
eq("a 404", readFailureSentence(f({ status: 404, raw: "status 404" })), "Candles for BTC, 5m: the venue answered 404, not found.");
eq("a server failure", readFailureSentence(f({ status: 502, raw: "status 502" })), "Candles for BTC, 5m: the venue answered 502, the venue's server failed.");
eq("a rejected request", readFailureSentence(f({ status: 422, raw: "status 422" })), "Candles for BTC, 5m: the venue answered 422, the request was rejected.");
eq("a request that did not get through", readFailureSentence(f({ kind: "network", status: null, raw: "TypeError: Load failed" })), "Candles for BTC, 5m: the request did not get through (no connection, a blocker, or the connection dropped).");
eq("no answer in time", readFailureSentence(f({ kind: "timeout", status: null, raw: "timeout" })), "Candles for BTC, 5m: no answer in time.");
eq("an answer that is not data", readFailureSentence(f({ kind: "notData", status: null, raw: "SyntaxError: Unexpected token '<'" })), "Candles for BTC, 5m: the answer was not chart data (a sign-in page or a proxy may have answered).");
eq("anything else, in its own words", readFailureSentence(f({ kind: "other", status: null, raw: "RangeError: Invalid time value" })), "Candles for BTC, 5m: RangeError: Invalid time value.");
eq("the market list's own failure", readFailureSentence(f({ what: "markets", market: null, status: 500, raw: "status 500" })), "The market list: the venue answered 500, the venue's server failed.");
// The order book's (2026-12-08; the Book tab prints these).
eq(
  "the order book that did not get through",
  readFailureSentence(f({ what: "book", market: "BTC", kind: "network", status: null, raw: "TypeError: Load failed" })),
  "The order book for BTC: the request did not get through (no connection, a blocker, or the connection dropped)."
);
eq("the order book refused for rate", readFailureSentence(f({ what: "book", market: "xyz:NVDA" })), "The order book for xyz:NVDA: the venue answered 429, too many requests from this network address.");
eq(
  "an answer that is not a book is not called chart data",
  readFailureSentence(f({ what: "book", market: "BTC", kind: "notData", status: null, raw: "HL_BOOK_SHAPE" })),
  "The order book for BTC: the answer was not an order book (a sign-in page or a proxy may have answered)."
);
eq("an order book with no market named", readFailureSentence(f({ what: "book", market: null, kind: "timeout", status: null, raw: "timeout" })), "The order book: no answer in time.");
eq("a book of the wrong shape is an answer that is not data", classifyReadError(new Error("HL_BOOK_SHAPE")).kind, "notData");
eq("the facts under it", readFailureFacts(f({ at: 1234 }), (ms) => `t${ms}`), "status 429 · failed 3 times · last at t1234");
eq("one failure is 'once'", readFailureFacts(f({ tries: 1, at: 5 }), (ms) => `t${ms}`), "status 429 · failed once · last at t5");
eq(
  "no sentence names the venue",
  (["status", "network", "timeout", "notData", "other"] as const).every((kind) => !/hyperliquid/i.test(readFailureSentence(f({ kind, raw: withoutVenue("Hyperliquid said no") })))),
  true
);

console.log(failed ? `\n${failed} FAILED` : "\nall pass");
process.exitCode = failed ? 1 : 0;
