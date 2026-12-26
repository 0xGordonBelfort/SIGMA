// npx tsx src/lib/portfolio/closedTrades.check.ts
import assert from "node:assert/strict";
import type { EntryFill } from "./averageEntry";
import { closedTrades, roundTrips } from "./closedTrades";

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
ok("each time in and out is a trip of its own, with when it began", () => {
  const { closed, openedAt } = roundTrips([buy(100, 10, 1), buy(50, 5, 2), sell(300, 15, 4), buy(200, 10, 6), sell(190, 10, 9)]);
  assert.deepEqual(closed, [
    { tokens: 15, cost: 150, proceeds: 300, openedAt: 1, closedAt: 4 },
    { tokens: 10, cost: 200, proceeds: 190, openedAt: 6, closedAt: 9 },
  ]);
  assert.equal(openedAt, null);
});
ok("the position under way began at its first buy, also after an earlier one was closed", () => {
  assert.equal(roundTrips([buy(100, 10, 3), buy(100, 10, 5), sell(50, 4, 7)]).openedAt, 3);
  assert.equal(roundTrips([buy(100, 10, 1), sell(150, 10, 2), buy(10, 1, 8), buy(10, 1, 9)]).openedAt, 8);
  assert.equal(roundTrips([sell(100, 10, 1)]).openedAt, null);
});
ok("a trip that cost nothing is kept apart, and no part of the one row's gain", () => {
  assert.deepEqual(roundTrips([buy(0, 10, 1), sell(50, 10, 2)]).closed, [{ tokens: 10, cost: 0, proceeds: 50, openedAt: 1, closedAt: 2 }]);
});
ok("the trips add up to the one row, over many tapes", () => {
  // The same numbers on every run.
  let seed = 7;
  const roll = () => (seed = (seed * 48271) % 2147483647) / 2147483647;
  for (let run = 0; run < 400; run += 1) {
    const fills = Array.from({ length: 1 + Math.floor(roll() * 24) }, (_, i) => (roll() < 0.55 ? buy : sell)(Math.floor(roll() * 900), 1 + Math.floor(roll() * 40), i));
    const { closed } = roundTrips(fills);
    const sum = closed.reduce((s, t) => ({ tokens: s.tokens + t.tokens, cost: s.cost + t.cost, proceeds: s.proceeds + t.proceeds }), { tokens: 0, cost: 0, proceeds: 0 });
    const one = closedTrades(fills);
    if (sum.cost > 0) assert.deepEqual(one, { ...sum, closedAt: closed[closed.length - 1].closedAt });
    else assert.equal(one, null);
    assert.ok(closed.every((t, i) => t.openedAt <= t.closedAt && (i === 0 || closed[i - 1].closedAt < t.openedAt)));
  }
});
console.log(`closedTrades: ${n} checks passed`);
