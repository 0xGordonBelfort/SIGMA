// Runs perpMath.ts on the figures of the drawings the founder approved
// (2026-12-24): npx tsx src/features/perps/phone/perpMath.check.ts
import assert from "node:assert/strict";
import {
  axisPrice,
  backToBalance,
  closedPart,
  gainOnMargin,
  liqAhead,
  liqPrice,
  marginOf,
  marginWaiting,
  priceAtGain,
  profitAt,
  sideOfSize,
  signOf,
  tradeResult,
  withTrade,
  type PerpHeld,
} from "./perpMath";

const near = (got: number | null, want: number, within: number, what: string) => {
  assert.ok(got !== null && Math.abs(got - want) <= within, `${what}: got ${got}, want ${want}`);
};

// ── the trade being typed: $5,000 of BTC at $49,316, $1,240 in the account,
//    a market that goes to 40x ─────────────────────────────────────────────
const PRICE = 49_316;
const coins = 5_000 / PRICE;
assert.equal(marginOf(5_000, 10), 500);
assert.equal(marginOf(5_000, 0), 5_000, "no leverage puts the whole amount up");
near(liqPrice({ side: "long", price: PRICE, coins, accountValue: 1_240, maxLeverage: 40 }), 37_555, 1, "a long's liquidation");
near(liqPrice({ side: "short", price: PRICE, coins, accountValue: 1_240, maxLeverage: 40 }), 60_787, 1, "a short's liquidation");

// The leverage picked does not come into it (cross margin); the market's own
// maximum, the account and its other trades do.
const lower = liqPrice({ side: "long", price: PRICE, coins, accountValue: 1_240, maxLeverage: 40, otherMaintenance: 100 });
assert.ok(lower !== null && lower > 37_555, "other trades bring a long's liquidation nearer");
assert.equal(liqPrice({ side: "long", price: PRICE, coins: coins / 100, accountValue: 1_240, maxLeverage: 40 }), null, "a long its account can carry to nothing has none");
assert.ok(liqPrice({ side: "short", price: PRICE, coins: coins / 100, accountValue: 1_240, maxLeverage: 40 }) !== null, "a short always has one");
assert.equal(liqPrice({ side: "long", price: PRICE, coins, accountValue: 0, maxLeverage: 40 }), null, "an empty account has none");
assert.equal(liqPrice({ side: "long", price: PRICE, coins, accountValue: 40, maxLeverage: 40 }), null, "one already short of its maintenance has none ahead");
assert.equal(liqPrice({ side: "long", price: Number.NaN, coins, accountValue: 1_240, maxLeverage: 40 }), null);

// ── the open trade: bought at $49,133, now $49,316 ─────────────────────────
const ENTRY = 49_133;
const held: PerpHeld = { coins: 5_000 / ENTRY, entry: ENTRY, leverage: 10 };
const value = held.coins * PRICE;
const profit = profitAt(held.coins, ENTRY, PRICE);
near(value, 5_018.62, 0.01, "its value");
near(profit, 18.62, 0.01, "its profit");
near((profit / 500) * 100, 3.72, 0.01, "its profit on the margin");
near(gainOnMargin("long", ENTRY, PRICE, 10), 3.72, 0.01, "the same, from the two prices");
near(liqPrice({ side: "long", price: PRICE, coins: held.coins, accountValue: 1_240 + profit, maxLeverage: 40 }), 37_416, 1, "its liquidation");
near(priceAtGain("long", ENTRY, 100, 10), 54_046, 1, "a take profit of 100% on the margin");
near(priceAtGain("long", ENTRY, -50, 10), 46_676, 1, "a stop loss of 50% on the margin");
near(backToBalance(500, profit, 1), 518.62, 0.01, "what closing it gives back");
near(backToBalance(500, profit, 0.5), 259.31, 0.01, "and closing half");
assert.equal(backToBalance(500, -900, 1), 0, "never under nothing");

// A short is the other way round, and the two writers undo each other.
near(gainOnMargin("short", ENTRY, PRICE, 10), -3.72, 0.01, "a short loses what a long makes");
for (const side of ["long", "short"] as const)
  for (const pct of [-60, -5, 0, 12.5, 100, 240])
    near(gainOnMargin(side, ENTRY, priceAtGain(side, ENTRY, pct, 7), 7), pct, 1e-6, `${side} ${pct}% there and back`);
assert.equal(gainOnMargin("long", 0, 5, 10), 0);
assert.equal(signOf("long"), 1);
assert.equal(signOf("short"), -1);
assert.equal(sideOfSize(-0.2), "short");
assert.equal(sideOfSize(0.2), "long");

// ── what a trade does to one that is open ──────────────────────────────────
const opened = withTrade(null, { side: "long", usd: 1_000, price: 100, leverage: 10 });
assert.deepEqual(opened, { held: { coins: 10, entry: 100, leverage: 10 }, realized: 0 });

const more = withTrade(opened.held, { side: "long", usd: 1_200, price: 120, leverage: 5 });
near(more.held?.coins ?? null, 20, 1e-9, "adding adds the coins");
near(more.held?.entry ?? null, 110, 1e-9, "and averages the entry");
assert.equal(more.held?.leverage, 5, "at the leverage of the trade just made");
assert.equal(more.realized, 0);

const part = withTrade(more.held, { side: "short", usd: 5 * 130, price: 130, leverage: 5 });
near(part.held?.coins ?? null, 15, 1e-9, "the other side takes away");
near(part.held?.entry ?? null, 110, 1e-9, "and leaves the entry alone");
near(part.realized, 100, 1e-9, "taking the profit on what it closed");

const gone = withTrade(part.held, { side: "short", usd: 15 * 100, price: 100, leverage: 5 });
assert.equal(gone.held, null, "closed to nothing");
near(gone.realized, -150, 1e-9, "at a loss");

const flipped = withTrade(opened.held, { side: "short", usd: 2_500, price: 100, leverage: 3 });
near(flipped.held?.coins ?? null, -15, 1e-9, "what is left over opens the other way");
assert.equal(flipped.held?.entry, 100);
assert.equal(flipped.held?.leverage, 3);

const short = withTrade(null, { side: "short", usd: 1_000, price: 100, leverage: 10 });
near(short.held?.coins ?? null, -10, 1e-9, "a short is held as less than nothing");
near(withTrade(short.held, { side: "long", usd: 800, price: 80, leverage: 10 }).realized, 200, 1e-9, "and makes money going down");
assert.deepEqual(withTrade(opened.held, { side: "long", usd: 0, price: 100, leverage: 10 }), { held: opened.held, realized: 0 }, "nothing traded, nothing changed");

// ── what a trade is told as ────────────────────────────────────────────────
const was: PerpHeld = { coins: 10, entry: 100, leverage: 10 };
const half = closedPart(was, 5, 110);
near(half.profitUsd, 50, 1e-9, "half of it closed makes half its profit");
near(half.backUsd, 100, 1e-9, "and gives back half its margin with it");
assert.ok(!half.whole && half.side === "long" && closedPart(was, 10, 110).whole && closedPart(was, 12, 110).whole, "some of it, and all of it");
near(closedPart(was, 12, 110).profitUsd, 100, 1e-9, "never more than was open");
const adds = tradeResult(was, { side: "long", coins: 5, price: 130, leverage: 10 });
assert.ok(adds.closed === null && !adds.turned && adds.openedUsd === 650, "the same way adds");
near(adds.held?.entry ?? null, 110, 1e-9, "at the average of the two");
const less = tradeResult(was, { side: "short", coins: 4, price: 110, leverage: 10 });
assert.ok(less.closed !== null && !less.closed.whole && less.openedUsd === 0 && !less.turned, "against it takes some off, and opens nothing");
near(less.held?.coins ?? null, 6, 1e-9, "and leaves the rest");
const all = tradeResult(was, { side: "short", coins: 10, price: 110, leverage: 10 });
assert.ok(all.closed?.whole === true && all.held === null, "all of it");
const round = tradeResult(was, { side: "short", coins: 12, price: 110, leverage: 5 });
assert.ok(round.turned && round.closed === null && round.held?.leverage === 5, "more than all of it turns it round");
near(round.openedUsd, 220, 1e-9, "and only what is over is the new trade");
near(round.held?.coins ?? null, -2, 1e-9, "the other way");
assert.ok(tradeResult(null, { side: "short", coins: 1, price: 50, leverage: 2 }).openedUsd === 50, "with nothing open it is a trade of its size");

// ── a limit order: the trade it will be once its price is reached ──────────
const ahead = { side: "long" as const, price: 100, usd: 1_000, open: null, mark: 110, accountValue: 500, maxLeverage: 10 };
const at100 = (coins: number, accountValue: number) => liqPrice({ side: "long", price: 100, coins, accountValue, maxLeverage: 10 }) ?? NaN;
near(liqAhead(ahead), at100(10, 500), 1e-9, "with nothing open it is a trade made at its own price");
near(liqAhead({ ...ahead, open: { side: "long", coins: 5 } }), at100(15, 450), 1e-9, "one that adds: the whole trade, on what the account has left there");
near(
  liqAhead({ ...ahead, side: "short", price: 120, usd: 1_200, open: { side: "long", coins: 5 } }),
  liqPrice({ side: "short", price: 120, coins: 5, accountValue: 550, maxLeverage: 10 }) ?? NaN,
  1e-9,
  "one against it: what is left over of it, on what the account has gained by there"
);
assert.equal(liqAhead({ ...ahead, side: "short", price: 120, usd: 360, open: { side: "long", coins: 5 } }), null, "one that only takes from what is open has none");
assert.equal(liqAhead({ ...ahead, accountValue: null }), null, "nor one on an account not known");
assert.equal(marginWaiting({ side: "long", usd: 5_000, leverage: 10 }, null), 500, "its margin is kept back while it waits");
assert.equal(marginWaiting({ side: "long", usd: 5_000, leverage: 10 }, { side: "long" }), 500);
assert.equal(marginWaiting({ side: "short", usd: 5_000, leverage: 10 }, { side: "long" }), 0, "not for one against what is open");

// ── the chart's own price scale ────────────────────────────────────────────
assert.equal(axisPrice(49_400, 200), "$49,400", "whole dollars where the steps are");
assert.equal(axisPrice(61.25, 0.25), "$61.25", "a quarter needs both cents");
assert.equal(axisPrice(1_572.5, 0.5), "$1,572.5");
assert.equal(axisPrice(0.0125, 0.0025), "$0.0125");
assert.equal(axisPrice(2, 0), "$2", "one label alone");

console.log("perpMath: ok");
