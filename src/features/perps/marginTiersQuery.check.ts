// Self-check for what GET /api/perps/margin-tiers accepts
// (marginTiersQuery.ts). Pure.
//   npx tsx src/features/perps/marginTiersQuery.check.ts
import { marginTiersQueryString, parseMarginTiersQuery } from "./marginTiersQuery";

let failed = 0;
const eq = (name: string, got: unknown, want: unknown) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) failed++;
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${ok ? "" : ` — got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`}`);
};
const parse = (query: string) => parseMarginTiersQuery(new URLSearchParams(query));

// What the page sends is accepted, and comes back as it was sent.
const sent = { net: "testnet" as const, dex: "", id: 54 };
eq("the page's own query is read back as the same read", parse(marginTiersQueryString(sent)), sent);
eq("the main venue's query names no builder venue", marginTiersQueryString(sent), "net=testnet&id=54");
const builder = { net: "mainnet" as const, dex: "xyz", id: 10 };
eq("a builder venue's table, from mainnet", parse(marginTiersQueryString(builder)), builder);
eq("table 0 is a table", parse("net=mainnet&id=0"), { net: "mainnet", dex: "", id: 0 });
eq("an empty builder venue is the main venue", parse("net=testnet&dex=&id=3"), { net: "testnet", dex: "", id: 3 });
eq("what else is in the query is not read", parse("net=testnet&id=54&url=https://example.com&coin=BTC"), sent);

// Anything else is refused, never repaired.
const refused = [
  "",
  "id=54",
  "net=testnet",
  "net=devnet&id=54",
  "net=https://example.com/info&id=54",
  "net=TESTNET&id=54",
  "net=testnet&id=",
  "net=testnet&id=-1",
  "net=testnet&id=5.4",
  "net=testnet&id=4e1",
  "net=testnet&id=054",
  "net=testnet&id=0x36",
  "net=testnet&id=54%20",
  "net=testnet&id=1234567",
  "net=testnet&id=54;drop",
  // A builder venue's markets exist on mainnet only.
  "net=testnet&dex=xyz&id=10",
  "net=mainnet&dex=XYZ&id=10",
  "net=mainnet&dex=xyz:&id=10",
  "net=mainnet&dex=../x&id=10",
  "net=mainnet&dex=" + "a".repeat(13) + "&id=10",
];
eq("every query that is not one table is refused", refused.map(parse), refused.map(() => null));

console.log(failed ? `\n${failed} FAILED` : "\nall pass");
process.exitCode = failed ? 1 : 0;
