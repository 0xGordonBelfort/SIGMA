// npx tsx src/lib/portfolio/closedTrades.check.ts
import assert from "node:assert/strict";
import type { EntryFill } from "./averageEntry";
import { closedTrades } from "./closedTrades";

let n = 0;
const ok = (name: string, run: () => void) => {
  run();
  n += 1;
  console.log(`  ok  ${name}`);
};
const buy = (quote: number, tokens: number, at: number): EntryFill => ({ side: "buy", quote, tokens, at });
const sell = (quote: number, tokens: number, at: number): EntryFill => ({ side: "sell", quote, tokens, at });

ok("bought and sold out: its cost, what it brought in, and when", () => {
  assert.deepEqual(closedTrades([buy(100, 1000, 1), sell(250, 1000, 9)]), { tokens: 1000, cost: 100, proceeds: 250, closedAt: 9 });
});
ok("a loss is a loss", () => {
  const t = closedTrades([buy(100, 10, 1), sell(40, 10, 2)]);
  assert.ok(t && t.proceeds - t.cost === -60);
});
ok("sold in parts: every part counts, the close is the last one", () => {
  assert.deepEqual(closedTrades([buy(100, 10, 1), sell(60, 5, 2), sell(80, 5, 3)]), { tokens: 10, cost: 100, proceeds: 140, closedAt: 3 });
});
ok("still holding some: not closed", () => {
  assert.equal(closedTrades([buy(100, 10, 1), sell(500, 9, 2)]), null);
});
ok("never sold, never bought: nothing", () => {
  assert.equal(closedTrades([buy(100, 10, 1)]), null);
  assert.equal(closedTrades([sell(100, 10, 1)]), null);
  assert.equal(closedTrades([]), null);
});
ok("two round trips are one row, added up", () => {
  assert.deepEqual(closedTrades([buy(100, 10, 1), sell(150, 10, 2), buy(200, 10, 3), sell(190, 10, 4)]), {
    tokens: 20,
    cost: 300,
    proceeds: 340,
    closedAt: 4,
  });
});
ok("closed once and in again: only the closed one counts", () => {
  assert.deepEqual(closedTrades([buy(100, 10, 1), sell(150, 10, 2), buy(200, 10, 3), sell(400, 5, 4)]), {
    tokens: 10,
    cost: 100,
    proceeds: 150,
    closedAt: 2,
  });
});
ok("tokens sent in are not sold for a gain: only the share bought here is", () => {
  // 10 bought here, 40 sold: a quarter of the sale is the trade's.
  assert.deepEqual(closedTrades([buy(100, 10, 1), sell(800, 40, 2)]), { tokens: 10, cost: 100, proceeds: 200, closedAt: 2 });
});
ok("a few raw units left behind are a close", () => {
  const t = closedTrades([buy(100, 1e15, 1), sell(150, 1e15 - 100, 2)]);
  assert.ok(t && t.closedAt === 2);
});
ok("out of order on the tape: oldest first all the same", () => {
  assert.deepEqual(closedTrades([sell(150, 10, 5), buy(100, 10, 1)]), { tokens: 10, cost: 100, proceeds: 150, closedAt: 5 });
});
ok("free tokens have no gain to state; broken rows are skipped", () => {
  assert.equal(closedTrades([buy(0, 10, 1), sell(50, 10, 2)]), null);
  assert.equal(closedTrades([buy(NaN, 10, 1), sell(50, 10, 2)]), null);
});
console.log(`closedTrades: ${n} checks passed`);
