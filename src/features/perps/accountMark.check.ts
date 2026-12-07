// Self-check for the mark that shows a perps account has changed
// (accountMark.ts). Pure. The figures are made up, in the venue's own shape.
//   npx tsx src/features/perps/accountMark.check.ts
import { accountMark, type MarkedState } from "./accountMark";

let failed = 0;
const eq = (name: string, got: unknown, want: unknown) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) failed++;
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${ok ? "" : ` — got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`}`);
};

/** One balance read, as the venue sends it: the fields the mark is made of,
 *  and the ones that follow the price, which it must not read. */
const read = (o: {
  cash?: string;
  crossCash?: string;
  value?: string;
  positions?: { coin: string; szi: string; entryPx?: string | null; unrealizedPnl?: string; marginUsed?: string }[];
}) => ({
  marginSummary: { accountValue: o.value ?? "120.50", totalNtlPos: "20.5", totalRawUsd: o.cash ?? "100.0", totalMarginUsed: "2.05" },
  crossMarginSummary: { accountValue: o.value ?? "120.50", totalNtlPos: "20.5", totalRawUsd: o.crossCash ?? o.cash ?? "100.0", totalMarginUsed: "2.05" },
  crossMaintenanceMarginUsed: "0.25",
  withdrawable: "118.4",
  assetPositions: (o.positions ?? [{ coin: "BTC", szi: "0.0004", entryPx: "51250.0" }]).map((position) => ({ type: "oneWay", position })),
  time: 1,
});
const base = accountMark(read({}));
const moved = (state: MarkedState) => accountMark(state) !== base;

// The price alone never moves it.
eq(
  "the same account at another price has the same mark",
  moved(read({ value: "131.75", positions: [{ coin: "BTC", szi: "0.0004", entryPx: "51250.0", unrealizedPnl: "11.25", marginUsed: "2.31" }] })),
  false
);
eq("the same read twice has the same mark", moved(read({})), false);

// Everything a trade does moves it.
eq("a position that grows", moved(read({ positions: [{ coin: "BTC", szi: "0.0006", entryPx: "51250.0" }] })), true);
eq("a position that flips", moved(read({ positions: [{ coin: "BTC", szi: "-0.0004", entryPx: "51250.0" }] })), true);
eq("a new entry price at the same size", moved(read({ positions: [{ coin: "BTC", szi: "0.0004", entryPx: "51300.0" }] })), true);
eq("a position that closes", moved(read({ positions: [] })), true);
eq("a second position", moved(read({ positions: [{ coin: "BTC", szi: "0.0004", entryPx: "51250.0" }, { coin: "ETH", szi: "0.01", entryPx: "2500.0" }] })), true);
eq("cash that moved with every position as it was (opened and closed between two reads, a fee, funding)", moved(read({ cash: "99.97" })), true);
eq("the cross account's cash on its own", moved(read({ crossCash: "99.97" })), true);

// The venue's order of the rows is not a change.
const two = [
  { coin: "BTC", szi: "0.0004", entryPx: "51250.0" },
  { coin: "ETH", szi: "0.01", entryPx: "2500.0" },
];
eq("the same positions in another order have the same mark", accountMark(read({ positions: two })) === accountMark(read({ positions: [two[1], two[0]] })), true);

// A row without an entry price still reads.
eq(
  "a missing entry price is not a crash, and is not the same as a price",
  [
    accountMark(read({ positions: [{ coin: "BTC", szi: "0.0004", entryPx: null }] })) === accountMark(read({ positions: [{ coin: "BTC", szi: "0.0004" }] })),
    moved(read({ positions: [{ coin: "BTC", szi: "0.0004", entryPx: null }] })),
  ],
  [true, true]
);
eq("an account with nothing in it has a mark", accountMark(read({ cash: "0.0", positions: [] })), "0.0|0.0|");

console.log(failed ? `\n${failed} FAILED` : "\nall pass");
process.exitCode = failed ? 1 : 0;
