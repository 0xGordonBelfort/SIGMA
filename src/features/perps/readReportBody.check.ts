// Self-check for what the server keeps of a browser's failed-read report
// (readReportBody.ts). Pure.
//   npx tsx src/features/perps/readReportBody.check.ts
import { cleanReadReport } from "./readReportBody";

let failed = 0;
const eq = (name: string, got: unknown, want: unknown) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) failed++;
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${ok ? "" : ` — got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`}`);
};

const sent = { what: "candles", market: "BTC, 5m", kind: "status", status: 429, raw: "status 429", recovered: true, via: "ok", vw: 1440, vh: 813 };
eq("a report as the page sends it is kept whole", cleanReadReport(sent), sent);
eq("the market list's report has no market", cleanReadReport({ ...sent, what: "markets", market: null })?.market, null);
eq("a builder venue's market", cleanReadReport({ ...sent, market: "xyz:NVDA, 1h" })?.market, "xyz:NVDA, 1h");
// The order book's report (2026-12-08): its market has no timeframe.
eq("the order book's report is kept whole", cleanReadReport({ ...sent, what: "book", market: "BTC", kind: "network", status: null, raw: "TypeError: Load failed" }), {
  ...sent,
  what: "book",
  market: "BTC",
  kind: "network",
  status: null,
  raw: "TypeError: Load failed",
});
eq("a builder venue's book", cleanReadReport({ ...sent, what: "book", market: "xyz:NVDA" })?.market, "xyz:NVDA");
// A margin table's report (the side bands are built on it): no market.
eq("a margin table's report is kept", [cleanReadReport({ ...sent, what: "tiers", market: null })?.what, cleanReadReport({ ...sent, what: "tiers", market: null })?.market], ["tiers", null]);
// A tester's own account reads (2026-12-08): that they failed, and nothing
// of the account.
eq("an account read's report is kept", [cleanReadReport({ ...sent, what: "account", market: null })?.what, cleanReadReport({ ...sent, what: "orders", market: null })?.what], ["account", "orders"]);
eq(
  "an address in the error's words never reaches the log",
  cleanReadReport({ ...sent, what: "account", market: null, raw: 'failed for {"user":"0xAbCdEf0123456789abcdef0123456789ABCDEF01"} and 0x1111111111111111111111111111111111111111' })?.raw,
  'failed for {"user":"0x[address]"} and 0x[address]'
);
eq("a market with more after it is still not one", [cleanReadReport({ ...sent, market: "BTC, 5m, more" })?.market, cleanReadReport({ ...sent, market: "BTC," })?.market, cleanReadReport({ ...sent, market: "BTC 5m" })?.market], [null, null, null]);
eq("a failure with no status", cleanReadReport({ ...sent, kind: "network", status: null, raw: "TypeError: Failed to fetch" }), {
  ...sent,
  kind: "network",
  status: null,
  raw: "TypeError: Failed to fetch",
});

// What is not a report.
eq(
  "a body that is not a report is dropped",
  // "fills": a read nothing reports ("orders" stood here until the open
  // orders became one that is, 2026-12-08).
  [null, undefined, "text", 5, [], [sent], {}, { ...sent, what: "fills" }, { ...sent, kind: "panic" }, { ...sent, kind: 3 }, { ...sent, what: undefined }].map(cleanReadReport),
  Array(11).fill(null)
);

// Every field is held to what it may be.
const odd = cleanReadReport({
  ...sent,
  market: "BTC, 5m\n[perps read failure] forged",
  status: "429",
  raw: `line one\nline two\t${"x".repeat(400)}`,
  recovered: "yes",
  via: "\u0007bell" + "y".repeat(100),
  vw: 1440.5,
  vh: -3,
  extra: { anything: true },
  agent: "forged",
});
eq("a market that is not one is dropped", odd?.market, null);
eq("a status that is not a whole number is dropped", odd?.status, null);
eq("the error's words are one line of printable text, cut short", [odd?.raw.includes("\n"), odd?.raw.includes("\t"), odd?.raw.length, odd?.raw.startsWith("line one line two x")], [false, false, 200, true]);
eq("only true is true", odd?.recovered, false);
eq("the fallback's words likewise", [odd?.via.length, odd?.via.startsWith("bell")], [60, true]);
eq("a window size that is not a positive whole number is dropped", [odd?.vw, odd?.vh], [null, null]);
eq("nothing that was not asked for is kept", Object.keys(odd ?? {}).sort(), ["kind", "market", "raw", "recovered", "status", "vh", "via", "vw", "what"]);
eq("a status outside what a server can answer is dropped", [cleanReadReport({ ...sent, status: 99 })?.status, cleanReadReport({ ...sent, status: 600 })?.status, cleanReadReport({ ...sent, status: 503 })?.status], [null, null, 503]);
eq("text with nothing printable in it is empty", cleanReadReport({ ...sent, raw: "\u0000\u0001", via: 7 }), { ...sent, raw: "", via: "" });

console.log(failed ? `\n${failed} FAILED` : "\nall pass");
process.exitCode = failed ? 1 : 0;
