// npx tsx src/features/perps/phone/perpSent.check.ts
import assert from "node:assert/strict";
import type { TestnetAccount } from "../useTestnet";
import { fillsIn, heldIn, levelsMissing, looseLevels, positionIn, resultOf, sameLevel, tradedSince, type Sent } from "./perpSent";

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

console.log(`perpSent: ${ran} checks ok`);
