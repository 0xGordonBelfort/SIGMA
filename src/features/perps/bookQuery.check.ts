// Self-check for what GET /api/perps/book accepts (bookQuery.ts). Pure.
//   npx tsx src/features/perps/bookQuery.check.ts
import { bookQueryString, parseBookQuery } from "./bookQuery";

let failed = 0;
const eq = (name: string, got: unknown, want: unknown) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) failed++;
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${ok ? "" : ` — got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`}`);
};
const parse = (query: string) => parseBookQuery(new URLSearchParams(query));

// What the page sends is accepted, and comes back as it was sent.
const sent = { net: "testnet" as const, coin: "BTC" };
eq("the page's own query is read back as the same read", parse(bookQueryString(sent)), sent);
eq("a builder venue's market, from mainnet", parse(bookQueryString({ net: "mainnet", coin: "xyz:NVDA" })), { net: "mainnet", coin: "xyz:NVDA" });
eq("a main-venue coin the test network does not list, from mainnet", parse("net=mainnet&coin=kPEPE"), { net: "mainnet", coin: "kPEPE" });
eq("what else is in the query is not read", parse("net=testnet&coin=ETH&url=https://example.com&depth=9999"), { net: "testnet", coin: "ETH" });

// Anything else is refused, never repaired.
const refused = [
  "",
  "coin=BTC",
  "net=testnet",
  "net=devnet&coin=BTC",
  "net=https://example.com/info&coin=BTC",
  "net=TESTNET&coin=BTC",
  "net=testnet&coin=",
  "net=testnet&coin=BTC/USD",
  "net=testnet&coin=BTC%20",
  "net=testnet&coin=../../x",
  "net=testnet&coin=BTC%0Ahost:evil",
  "net=testnet&coin=" + "A".repeat(17),
  // A builder venue's markets exist on mainnet only.
  "net=testnet&coin=xyz:NVDA",
  "net=mainnet&coin=XYZ:NVDA",
  "net=mainnet&coin=xyz:",
  "net=mainnet&coin=:NVDA",
  "net=mainnet&coin=a:b:c",
];
eq("every query that is not one book is refused", refused.map(parse), refused.map(() => null));

console.log(failed ? `\n${failed} FAILED` : "\nall pass");
process.exitCode = failed ? 1 : 0;
