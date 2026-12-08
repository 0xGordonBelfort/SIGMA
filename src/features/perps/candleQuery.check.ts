// Self-check for what GET /api/perps/candles accepts (candleQuery.ts). Pure.
//   npx tsx src/features/perps/candleQuery.check.ts
import { CANDLE_QUERY_MAX, candleQueryString, parseCandleQuery } from "./candleQuery";

let failed = 0;
const eq = (name: string, got: unknown, want: unknown) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) failed++;
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${ok ? "" : ` — got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`}`);
};
const parse = (query: string) => parseCandleQuery(new URLSearchParams(query));

// What the page sends is accepted, and comes back as it was sent.
const sent = { net: "testnet" as const, coin: "BTC", interval: "5m" as const, count: 240 };
eq("the page's own query is read back as the same read", parse(candleQueryString(sent)), sent);
eq("a builder venue's market, from mainnet", parse(candleQueryString({ net: "mainnet", coin: "xyz:NVDA", interval: "1h", count: 240 })), {
  net: "mainnet",
  coin: "xyz:NVDA",
  interval: "1h",
  count: 240,
});
eq("a main-venue coin the test network does not list, from mainnet", parse("net=mainnet&coin=kPEPE&interval=1d&count=31")?.coin, "kPEPE");
eq("the month is not the minute", [parse("net=testnet&coin=BTC&interval=1M&count=12")?.interval, parse("net=testnet&coin=BTC&interval=1m&count=12")?.interval], ["1M", "1m"]);
eq("every candle length the app reads", ["1m", "5m", "15m", "1h", "4h", "1d", "1w", "1M"].map((i) => parse(`net=testnet&coin=BTC&interval=${i}&count=1`)?.interval), ["1m", "5m", "15m", "1h", "4h", "1d", "1w", "1M"]);
eq("the most candles one request may ask for", [parse(`net=testnet&coin=BTC&interval=5m&count=${CANDLE_QUERY_MAX}`)?.count, parse(`net=testnet&coin=BTC&interval=5m&count=${CANDLE_QUERY_MAX + 1}`)], [CANDLE_QUERY_MAX, null]);

// Anything else is refused, never repaired.
const refused = [
  "",
  "coin=BTC&interval=5m&count=240",
  "net=testnet&interval=5m&count=240",
  "net=testnet&coin=BTC&count=240",
  "net=testnet&coin=BTC&interval=5m",
  "net=devnet&coin=BTC&interval=5m&count=240",
  "net=https://example.com/info&coin=BTC&interval=5m&count=240",
  "net=TESTNET&coin=BTC&interval=5m&count=240",
  "net=testnet&coin=&interval=5m&count=240",
  "net=testnet&coin=BTC/USD&interval=5m&count=240",
  "net=testnet&coin=BTC%20&interval=5m&count=240",
  "net=testnet&coin=../../x&interval=5m&count=240",
  "net=testnet&coin=ABCDEFGHIJKLMNOPQ&interval=5m&count=240",
  "net=testnet&coin=a:b:c&interval=5m&count=240",
  "net=testnet&coin=XYZ:NVDA&interval=5m&count=240",
  "net=testnet&coin=BTC&interval=2m&count=240",
  "net=testnet&coin=BTC&interval=5M&count=240",
  "net=testnet&coin=BTC&interval=toString&count=240",
  "net=testnet&coin=BTC&interval=__proto__&count=240",
  "net=testnet&coin=BTC&interval=5m&count=0",
  "net=testnet&coin=BTC&interval=5m&count=-5",
  "net=testnet&coin=BTC&interval=5m&count=2.5",
  "net=testnet&coin=BTC&interval=5m&count=1e3",
  "net=testnet&coin=BTC&interval=5m&count=0240",
  "net=testnet&coin=BTC&interval=5m&count=99999",
  "net=testnet&coin=BTC&interval=5m&count=abc",
];
eq("everything else is refused", refused.filter((q) => parse(q) !== null), []);
eq("a builder venue's market is not on the test network", parse("net=testnet&coin=xyz:NVDA&interval=5m&count=240"), null);
eq("extra parameters change nothing", parse("net=testnet&coin=BTC&interval=5m&count=240&url=https://example.com&user=0xabc"), sent);
eq("the first of a repeated parameter is the one read", parse("net=testnet&net=mainnet&coin=BTC&interval=5m&count=240")?.net, "testnet");

console.log(failed ? `\n${failed} FAILED` : "\nall pass");
process.exitCode = failed ? 1 : 0;
