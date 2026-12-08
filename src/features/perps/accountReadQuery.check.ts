// Self-check for what GET /api/perps/account accepts, and for what the page
// takes as an account from it (accountReadQuery.ts). Pure.
//   npx tsx src/features/perps/accountReadQuery.check.ts
import { accountReadQueryString, isAccountState, parseAccountReadQuery, sameAccount } from "./accountReadQuery";

let failed = 0;
const eq = (name: string, got: unknown, want: unknown) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) failed++;
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${ok ? "" : ` — got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`}`);
};
const parse = (query: string) => parseAccountReadQuery(new URLSearchParams(query));

// The two reads, and nothing else.
eq("the page's own queries are read back", [parse(accountReadQueryString("state")), parse(accountReadQueryString("orders"))], ["state", "orders"]);
eq("the query is one word", [accountReadQueryString("state"), accountReadQueryString("orders")], ["what=state", "what=orders"]);
// An address in the query changes nothing: it is not read. Whose account is
// read is the server's to say (server/venueAccount.ts).
eq("an address in the query is not read", parse("what=state&user=0x1111111111111111111111111111111111111111&address=0x2222222222222222222222222222222222222222"), "state");
const refused = ["", "what=", "what=STATE", "what=fills", "what=state,orders", "what=agents", "user=0x1111111111111111111111111111111111111111", "what=state%20"];
eq("anything else is refused", refused.map(parse), refused.map(() => null));

// What the page takes as an account's state.
const state = { marginSummary: { accountValue: "413.55", totalRawUsd: "413.55" }, crossMarginSummary: {}, assetPositions: [], withdrawable: "413.55", time: 1 };
eq("the venue's state is one", isAccountState(state), true);
eq(
  "what is not the venue's state is not",
  [null, undefined, "state", 5, [], {}, { ...state, withdrawable: 413.55 }, { ...state, assetPositions: null }, { ...state, marginSummary: null }, { error: "signed-out" }].map(isAccountState),
  Array(10).fill(false)
);

// Whose account an answer is for.
const a = "0xAbCdEf0123456789abcdef0123456789ABCDEF01";
eq("the same address in another case is the same account", sameAccount(a, a.toLowerCase()), true);
eq(
  "anything else is not",
  [sameAccount(a, "0x" + "1".repeat(40)), sameAccount(a, undefined), sameAccount(undefined, a), sameAccount("", ""), sameAccount("0x12", "0x12"), sameAccount(a + "00", a + "00"), sameAccount(null, null)],
  Array(7).fill(false)
);

console.log(failed ? `\n${failed} FAILED` : "\nall pass");
process.exitCode = failed ? 1 : 0;
