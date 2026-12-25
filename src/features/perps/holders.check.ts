// Runs holders.ts on recorded fills: npx tsx src/features/perps/holders.check.ts
import assert from "node:assert/strict";
import { closedBy, closedTotals, type ClosingFill } from "./holders";

const fill = (dir: string, px: string, sz: string, closedPnl: string | null, over: Partial<ClosingFill> & { startPosition?: string } = {}): ClosingFill => ({
  userId: over.userId ?? "a",
  px,
  sz,
  dir,
  at: over.at ?? 1,
  row: "row" in over ? over.row : { closedPnl, startPosition: over.startPosition },
});

// ── what one fill closed ───────────────────────────────────────────────────
assert.deepEqual(closedBy(fill("Close Long", "110", "2", "20")), { side: "long", coins: 2, px: 110, profitUsd: 20 });
assert.deepEqual(closedBy(fill("Close Short", "90", "2", "20")), { side: "short", coins: 2, px: 90, profitUsd: 20 });
assert.deepEqual(
  closedBy(fill("Long > Short", "110", "5", "20", { startPosition: "2" })),
  { side: "long", coins: 2, px: 110, profitUsd: 20 },
  "one that turned round closed what there was, and no more"
);
assert.deepEqual(closedBy(fill("Short > Long", "90", "5", "20", { startPosition: "-2" }))?.side, "short");
assert.equal(closedBy(fill("Open Long", "110", "2", "0")), null, "opening closes nothing");
assert.equal(closedBy(fill("Buy", "110", "2", "0")), null, "nor does a spot trade");
assert.equal(closedBy(fill("Close Long", "110", "2", null)), null, "a record without its profit is left out");
assert.equal(closedBy(fill("Close Long", "110", "2", null, { row: null })), null);
assert.equal(closedBy(fill("Close Long", "", "2", "1")), null);
assert.equal(closedBy(fill("Long > Short", "110", "5", "20")), null, "turned round, from nothing known");

// ── a member's closed trades, added up ─────────────────────────────────────
const near = (a: number, b: number) => Math.abs(a - b) < 1e-9;
const [first, second, third] = closedTotals([
  fill("Close Long", "110", "1", "10", { at: 5 }),
  fill("Close Long", "130", "3", "90", { at: 9 }),
  fill("Close Short", "90", "2", "20", { at: 7 }),
  fill("Close Long", "80", "1", "-20", { userId: "b", at: 3 }),
  fill("Open Long", "100", "9", "0", { userId: "c" }),
]);
assert.ok(first.userId === "a" && first.side === "long" && first.coins === 4 && near(first.exitUsd, 125) && near(first.entryUsd, 100) && first.closedAt === 9, "one side together: average exit, the entry its profit says, the last time");
assert.ok(second.userId === "a" && second.side === "short" && near(second.exitUsd, 90) && near(second.entryUsd, 100), "a short made money going down");
assert.ok(third.userId === "b" && near(third.entryUsd, 100) && third.profitUsd === -20, "best first, a loss last");
assert.equal(closedTotals([]).length, 0);
assert.equal(closedTotals([fill("Close Long", "10", "1", "10")]).length, 0, "a profit that leaves no entry is not one to show");

console.log("holders: ok");
