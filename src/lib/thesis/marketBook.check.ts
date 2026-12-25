// Runs every rule of marketBook.ts: npx tsx src/lib/thesis/marketBook.check.ts

import assert from "node:assert/strict";
import { thesisShares } from "./fee";
import { historyOf, holdsOf, tradesOf, type BetRow } from "./marketBook";

let n = 0;
const ok = (name: string, run: () => void) => {
  run();
  n += 1;
  console.log(`  ✓ ${name}`);
};
const bet = (id: string, handle: string, side: "Yes" | "No", usd: number, price: number, at = 0): BetRow => ({
  id,
  handle,
  avatarUrl: null,
  side,
  usd,
  price,
  shares: thesisShares(usd, price),
  at,
});

ok("every bet is a buy at the price it was made at", () => {
  const [t] = tradesOf([bet("b1", "rook", "No", 25, 0.4, 7)]);
  assert.deepEqual(t, { key: "b1", handle: "rook", avatarUrl: null, side: "No", act: "buy", usd: 25, price: 0.4, at: 7 });
});

ok("two buys of a side are one holding at what they cost on average", () => {
  const [h] = holdsOf([bet("b1", "rook", "Yes", 52.5, 0.5), bet("b2", "rook", "Yes", 63, 0.6)]);
  assert.ok(Math.abs(h.shares - 200) < 1e-9);
  assert.ok(Math.abs(h.entry - 0.55) < 1e-12);
  assert.equal(h.sold, null);
});

ok("a holding stands level the moment it is bought: the fee is not a fall in its price", () => {
  const [h] = holdsOf([bet("b1", "rook", "No", 100, 0.4)]);
  assert.ok(Math.abs(h.entry - 0.4) < 1e-12);
  assert.equal(Math.round(h.shares * 100) / 100, 238.1);
});

ok("a person on both sides holds two things", () => {
  const holds = holdsOf([bet("b1", "rook", "Yes", 10, 0.5), bet("b2", "rook", "No", 30, 0.5)]);
  assert.deepEqual(
    holds.map((h) => h.side),
    ["No", "Yes"]
  );
  assert.equal(new Set(holds.map((h) => h.key)).size, 2);
});

ok("the most dollars in stand first, whatever a share cost", () => {
  const holds = holdsOf([bet("b1", "a", "No", 40, 0.1), bet("b2", "b", "Yes", 90, 0.9), bet("b3", "a", "No", 60, 0.2)]);
  assert.deepEqual(
    holds.map((h) => h.handle),
    ["a", "b"]
  );
});

ok("a row with nothing in it is nobody's holding", () => {
  assert.equal(holdsOf([{ ...bet("b1", "a", "Yes", 0, 0.5), shares: 0 }, { ...bet("b2", "b", "Yes", 5, 0.5), shares: 0 }]).length, 0);
});

ok("a market opens level and then stands where each trade left it", () => {
  assert.deepEqual(historyOf(100, [{ t: 300, yes: 0.6 }, { t: 200, yes: 0.545 }]), [
    { t: 100, yes: 0.5 },
    { t: 200, yes: 0.545 },
    { t: 300, yes: 0.6 },
  ]);
  assert.deepEqual(historyOf(100, []), [{ t: 100, yes: 0.5 }]);
});

ok("a price read a moment before the market's own clock does not open it twice", () => {
  assert.deepEqual(historyOf(100, [{ t: 98, yes: 0.545 }]), [
    { t: 98, yes: 0.5 },
    { t: 98, yes: 0.545 },
  ]);
});

ok("a busy market is thinned at its old end only", () => {
  const points = Array.from({ length: 5_000 }, (_, i) => ({ t: i + 1, yes: 0.5 + (i % 40) / 100 }));
  const out = historyOf(0, points, 800, 300);
  assert.ok(out.length <= 802, String(out.length));
  assert.deepEqual(out[0], { t: 0, yes: 0.5 });
  assert.deepEqual(out.slice(-300), points.slice(-300));
  assert.ok(out.every((o, i) => i === 0 || o.t > out[i - 1].t));
});

ok("a price that is not one is left out", () => {
  assert.equal(historyOf(0, [{ t: 1, yes: 0 }, { t: 2, yes: Number.NaN }, { t: 3, yes: 1 }]).length, 1);
});

console.log(`marketBook: ${n} rules hold`);
