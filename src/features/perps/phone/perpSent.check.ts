// npx tsx src/features/perps/phone/perpSent.check.ts
import assert from "node:assert/strict";
import type { TestnetAccount } from "../useTestnet";
import {
  filledAs,
  fillsIn,
  fillsOf,
  heldIn,
  levelsMissing,
  limitOf,
  looseLevels,
  positionIn,
  restingSince,
  resultOf,
  sameLevel,
  tradedSince,
  waitingIn,
  withoutCarried,
  type LimitSent,
  type Sent,
} from "./perpSent";

let ran = 0;
const ok = (yes: boolean, what: string, got?: unknown) => {
  assert.ok(yes, `${what}${got === undefined ? "" : `: ${JSON.stringify(got)}`}`);
  ran += 1;
};
const near = (a: number, b: number, what: string, within = 1e-9) => ok(Math.abs(a - b) <= within, what, [a, b]);

type Position = TestnetAccount["positions"][number];
type Fill = TestnetAccount["fills"][number];
type Order = TestnetAccount["orders"][number];
const open = (size: number, entryPx: number, coin = "SOL") => ({ coin, size, entryPx, leverage: { type: "cross", value: 10 } }) as Position;
const fill = (tid: number, side: "buy" | "sell", size: number, price: number, oid = tid, coin = "SOL") => ({ coin, side, size, price, at: tid, tid, oid, builderFee: null }) as Fill;
const level = (oid: number, kind: "tp" | "sl", price: number, side: "buy" | "sell", own = true, coin = "SOL") =>
  ({ coin, oid, side, price, size: 1, at: oid, trigger: { kind, price }, reduceOnly: true, positionTpsl: own }) as Order;
const of = (positions: Position[], fills: Fill[] = [], orders: Order[] = []) => ({ positions, fills, orders, fillsKnown: true });
const sent = (over: Partial<Sent> = {}): Sent => ({ buy: true, closes: false, leverage: 10, held: null, seen: new Set(), told: new Set(), at: 0, ...over });
const long = { coins: 10, entry: 55, leverage: 10 };
const short = { coins: -10, entry: 55, leverage: 10 };

// ── what is open ──
ok(positionIn(null, "SOL") === null && positionIn(of([open(0, 55)]), "SOL") === null, "nothing open is nothing");
ok(positionIn(of([open(3, 55, "BTC")]), "SOL") === null, "another market's is not this one's");
assert.deepEqual(heldIn(of([open(-10, 55)]), "SOL"), short);
assert.deepEqual([...(fillsIn(of([], [fill(1, "buy", 1, 1), fill(2, "buy", 1, 1, 2, "BTC")]), "SOL") ?? [])], [1]);
ok(fillsIn({ fills: [], fillsKnown: false }, "SOL") === null && fillsIn(null, "SOL") === null, "a list not read is not an empty one");

// ── what an account read afterwards shows ──
ok(tradedSince(sent(), "SOL", of([]), 60) === null, "nothing moved, nothing listed: no trade");
ok(tradedSince(sent({ held: long }), "SOL", of([open(10, 55)]), 60) === null, "what was open still is, and no more: no trade");
{
  const t = tradedSince(sent({ seen: new Set([1]) }), "SOL", of([open(8, 60.375)], [fill(3, "buy", 3, 61, 9), fill(2, "buy", 5, 60, 9), fill(1, "buy", 4, 50)]), 70);
  ok(t !== null && t.coins === 8 && t.oid === 9, "its fills, and only its own", t);
  near(t?.priceUsd ?? 0, (5 * 60 + 3 * 61) / 8, "at their price");
}
{
  // The position shows it before the fills are listed.
  const t = tradedSince(sent({ held: long }), "SOL", of([open(15, 57)]), 70);
  ok(t !== null && t.coins === 5 && t.oid === 0, "the position moved: it traded", t);
  near(t?.priceUsd ?? 0, 61, "at the price that makes its average", 1e-9);
}
{
  // More fills than the list is long: what is open has the rest.
  const t = tradedSince(sent(), "SOL", of([open(20, 60)], [fill(2, "buy", 4, 62, 9)]), 70);
  ok(t !== null && t.coins === 20 && t.oid === 9 && Math.abs(t.priceUsd - 60) < 1e-9, "a short list is not the size of it", t);
}
{
  const t = tradedSince(sent({ buy: false, closes: true, held: long }), "SOL", of([open(6, 55)]), 70);
  ok(t !== null && t.coins === 4 && t.priceUsd === 70 && t.oid === 0, "a close not listed yet: at the price now", t);
}
ok(tradedSince(sent(), "SOL", of([], [fill(5, "sell", 3, 60)]), 60) === null, "a fill on the other side is not this order's");
ok(tradedSince(sent({ told: new Set([7]) }), "SOL", of([], [fill(5, "buy", 3, 60, 7)]), 60) === null, "nor one of an order already told");
ok(tradedSince(sent(), "SOL", of([], [fill(5, "buy", 3, 60, 7, "BTC")]), 60) === null, "nor another market's");
ok(tradedSince(sent({ seen: null }), "SOL", of([], [fill(5, "buy", 3, 60)]), 60) === null, "with no list read before it, a listed fill may be an old one");
ok(tradedSince(sent({ seen: null }), "SOL", of([open(3, 60)], [fill(5, "buy", 3, 60)]), 60)?.coins === 3, "and what is open still says it");

// ── what the trade made of it ──
{
  const r = resultOf(sent({ held: long, buy: false }), { coins: 4, priceUsd: 60 });
  ok(r.closed !== null && !r.closed.whole && r.closed.side === "long" && !r.turned && r.openedUsd === 0 && r.held?.coins === 6, "less of it", r);
  near(r.closed?.profitUsd ?? 0, 20, "and its profit");
  near(r.closed?.backUsd ?? 0, 42, "with its share of the margin");
}
{
  const r = resultOf(sent({ held: long, buy: false }), { coins: 10, priceUsd: 60 });
  ok(r.closed?.whole === true && r.held === null, "all of it", r);
}
{
  const r = resultOf(sent({ held: long, buy: false }), { coins: 12, priceUsd: 60 });
  ok(r.turned && r.closed === null && r.held?.coins === -2 && Math.abs(r.openedUsd - 120) < 1e-9, "turned round: only what is over is the new trade", r);
}
{
  const r = resultOf(sent({ held: long, buy: false }), { coins: 9.998, priceUsd: 60 });
  ok(r.closed !== null && !r.closed.whole && r.held !== null, "a crumb left open is left open", r);
}
{
  const r = resultOf(sent({ held: short, buy: true, closes: true }), { coins: 12, priceUsd: 50 });
  ok(r.closed?.whole === true && r.closed.side === "short" && r.held === null && !r.turned, "a close never opens anything", r);
}
{
  const r = resultOf(sent({ held: long }), { coins: 5, priceUsd: 61 });
  ok(r.closed === null && !r.turned && r.openedUsd === 305 && r.held?.coins === 15, "the same side adds", r);
}

// ── levels ──
{
  const account = of([open(10, 55)], [], [level(1, "tp", 70, "sell"), level(2, "sl", 52, "sell", false), level(3, "tp", 40, "buy", false), level(4, "sl", 50, "sell", false, "BTC")]);
  assert.deepEqual(looseLevels(account, "SOL", long), [2]);
  assert.deepEqual(looseLevels(account, "SOL", short), [3]);
  assert.deepEqual(looseLevels(account, "SOL", null), []);
  assert.deepEqual(levelsMissing({ buy: true, takeProfit: 70, stopLoss: 52 }, "SOL", account), []);
  assert.deepEqual(levelsMissing({ buy: true, takeProfit: 71, stopLoss: 52 }, "SOL", account), ["tp"]);
  assert.deepEqual(levelsMissing({ buy: false, takeProfit: 70, stopLoss: 52 }, "SOL", account), ["tp", "sl"]);
  assert.deepEqual(levelsMissing({ buy: true }, "SOL", null), []);
  assert.deepEqual(levelsMissing({ buy: true, stopLoss: 1 }, "SOL", null), ["sl"]);
}
ok(sameLevel(null, null) && !sameLevel(null, 1) && sameLevel(60.001, 60.0011) && !sameLevel(60, 60.1), "levels agree to the venue's figures");


// ── a limit order that waits ──
const resting = (oid: number, side: "buy" | "sell", price: number, size = 2, over: Partial<Order> = {}) => ({ coin: "SOL", oid, side, price, size, at: oid, ...over }) as Order;
{
  const account = of(
    [],
    [],
    [
      resting(1, "buy", 50),
      resting(4, "sell", 70),
      resting(2, "buy", 40, 1, { coin: "BTC" }),
      resting(3, "sell", 80, 1, { reduceOnly: true }),
      level(5, "tp", 90, "sell"),
    ]
  );
  ok(waitingIn(account, "SOL").map((o) => o.oid).join() === "4,1", "only what waits to trade, and the newest first", waitingIn(account, "SOL"));
  ok(waitingIn(null, "SOL").length === 0, "nothing read is nothing waiting");
}
{
  const plain = limitOf(resting(7, "sell", 70, 3), 4);
  ok(plain.side === "short" && plain.usd === 210 && plain.leverage === 4 && plain.takeProfitUsd === null && plain.stopLossUsd === null, "its way and its size in dollars", plain);
  const carries = limitOf(resting(8, "buy", 50, 2, { attached: [{ kind: "sl", price: 47.5 }, { kind: "tp", price: 55 }] }), 10);
  ok(carries.side === "long" && carries.takeProfitUsd === 55 && carries.stopLossUsd === 47.5, "and the levels it carries", carries);
}
{
  const out: LimitSent = { ...sent(), priceUsd: 50, resting: new Set([1]) };
  const found = (orders: Order[]) => restingSince(out, "SOL", of([], [], orders))?.oid ?? null;
  ok(found([resting(1, "buy", 50)]) === null, "one that was there before is not it");
  ok(found([resting(1, "buy", 50), resting(9, "buy", 50.0004)]) === 9, "a new one the same way at its price is");
  ok(found([resting(9, "sell", 50), resting(10, "buy", 51), resting(11, "buy", 50, 1, { coin: "BTC" })]) === null, "none of another way, price or market");
}
{
  const fills = [fill(1, "buy", 3, 50, 9), fill(2, "buy", 1, 54, 9), fill(3, "buy", 5, 40, 8), fill(4, "buy", 5, 40, 9, "BTC")];
  const got = fillsOf({ fills }, "SOL", 9);
  ok(got !== null && got.coins === 4 && got.oid === 9, "its own fills and nobody else's", got);
  near(got?.priceUsd ?? 0, 51, "at the price they came to");
  ok(fillsOf({ fills }, "SOL", 7) === null, "an order with none has not filled");
  const waited = limitOf(resting(9, "buy", 51, 6), 10);
  const is = filledAs(waited, "SOL", { fills });
  ok(is !== null && is.coins === 4 && is.usd === 204 && is.priceUsd === 51 && is.leverage === 10, "what filled of it, at its price", is);
  ok(filledAs({ ...waited, oid: 7 }, "SOL", { fills }) === null, "none of it: it did not fill");
  const short = fills.slice(0, 2);
  ok(filledAs(waited, "SOL", { fills: short })?.coins === 6, "a list with nothing but its own is cut short: all of it filled");
}
{
  // The venue lists a waiting order's levels under it and beside it, as the same two.
  const attached: Order["attached"] = [
    { kind: "tp", price: 55, oid: 81 },
    { kind: "sl", price: 47.5, oid: 82 },
  ];
  const account = of([open(10, 55)], [], [resting(80, "buy", 50, 2, { attached }), level(81, "tp", 55, "sell", false), level(82, "sl", 47.5, "sell", false), level(70, "sl", 52, "sell", false)]);
  ok(withoutCarried(account.orders).map((o) => o.oid).join() === "80,70", "what an order carries is not counted beside it", withoutCarried(account.orders));
  assert.deepEqual(looseLevels(account, "SOL", long), [70], "nor taken for a level of what is open");
  assert.deepEqual(levelsMissing({ buy: true, takeProfit: 55, stopLoss: 52 }, "SOL", account), ["tp"], "nor for one that was wanted with a trade");
  ok(waitingIn(account, "SOL").length === 1 && limitOf(waitingIn(account, "SOL")[0], 10).stopLossUsd === 47.5, "and the order has them");
}

console.log(`perpSent: ${ran} checks ok`);
