// Runs perpTicks.ts on the shape of the market's own trade feed:
// npx tsx src/features/perps/phone/perpTicks.check.ts
import assert from "node:assert/strict";
import { ticksOf } from "./perpTicks";

const A = `0x${"a".repeat(40)}`;
const B = `0x${"b".repeat(40)}`;
const trade = (tid: number, side: "B" | "A", px: string, sz: string, time: number, users?: unknown) => ({ coin: "SOL", side, px, sz, time, tid, hash: "0x0", users });

const rows = ticksOf([
  trade(1, "B", "60", "1", 100, [A, B]),
  trade(2, "B", "61", "2", 100, [A, B]),
  trade(3, "A", "59", "4", 200, [A, B]),
  trade(4, "B", "60", "1", 50),
]);
assert.equal(rows.length, 3, "one order's fills are one row");
assert.deepEqual([rows[0].side, rows[0].taker, rows[0].usd], ["sell", B, 236], "newest first; a sale is its seller's");
assert.deepEqual([rows[1].side, rows[1].taker, rows[1].usd, rows[1].coins], ["buy", A, 182, 3], "a buy is its buyer's, its fills added up");
assert.deepEqual([rows[2].taker, rows[2].key], [null, "4"], "nobody named: no wallet, and its own row");
assert.equal(ticksOf([trade(5, "B", "60", "1", 1, ["<b>", 7])])[0].taker, null, "what is not a wallet is not shown as one");
assert.deepEqual([ticksOf(null).length, ticksOf([]).length, ticksOf([null, 7, {}]).length], [0, 0, 0]);

console.log("perpTicks: ok");
