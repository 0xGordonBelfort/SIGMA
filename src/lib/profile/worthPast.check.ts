// Runs with: npx tsx --tsconfig tsconfig.json src/lib/profile/worthPast.check.ts
//
// What an account was worth, from records small enough to add up by hand.

import assert from "node:assert/strict";
import { cashPart, coinPast, lastBy, linesOf, NONE, perpsPart, POINTS, readsFor, through, togetherOf, UNREAD, walletPart, windowsOf, type Part } from "./worthPast";

let n = 0;
const ok = (name: string, run: () => void) => {
  run();
  n += 1;
  console.log(`  ok  ${name}`);
};
const near = (got: number | null | undefined, want: number, what = "") => assert.ok(typeof got === "number" && Math.abs(got - want) <= Math.max(1, Math.abs(want)) * 1e-9, `${what} ${got} is not ${want}`);

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const now = 1_000 * DAY;
const ago = (days: number) => now - days * DAY;
const usd = (dollars: number) => BigInt(dollars * 1e6);
const bar = (at: number, close: number) => ({ time: at / 1000, open: close, high: close, low: close, close, volume: 1 });
const all = (part: Part, since: number) => linesOf([part], windowsOf(now, since));

ok("the last by a time, and none before the first", () => {
  assert.deepEqual([0, 1, 2, 3, 9].map((t) => lastBy([1, 2, 2, 5], t)), [-1, 0, 2, 2, 3]);
  assert.equal(lastBy([], 5), -1);
});
ok("between two reads it is on the way, before the first nothing is known, after the last it stands", () => {
  const was = through([
    { at: 10, value: 100 },
    { at: 20, value: 200 },
  ]);
  assert.deepEqual([9, 10, 15, 20, 99].map(was), [null, 100, 150, 200, 200]);
});

// ── cash ──
ok("cash is what its entries leave: a deposit, a part of it locked, a part of that back", () => {
  const part = cashPart(usd(70), [{ at: ago(1), micro: usd(20) }, { at: ago(5), micro: -usd(50) }, { at: ago(9), micro: usd(100) }], true);
  assert.deepEqual([ago(10), ago(9), ago(6), ago(5), ago(2), ago(1), now].map(part.at), [0, 100, 100, 50, 50, 70, 70]);
  assert.deepEqual([part.now, part.since], [70, ago(9)]);
});
ok("two entries of one moment are both in it, in whichever order they came", () => {
  const legs = [{ at: ago(3), micro: usd(30) }, { at: ago(3), micro: -usd(10) }];
  for (const changes of [legs, [...legs].reverse()]) assert.deepEqual([ago(4), ago(3)].map(cashPart(usd(20), changes, true).at), [0, 20]);
});
ok("a record cut short says nothing of the time before it", () => {
  assert.deepEqual([ago(4), ago(3)].map(cashPart(usd(20), [{ at: ago(3), micro: usd(5) }], false).at), [null, 20]);
});
ok("cash on its way in is cash from the moment it is seen, and becoming spendable changes nothing", () => {
  const pending = [{ at: ago(2), micro: -usd(40) }, { at: ago(3), micro: usd(40) }];
  const spendable = [{ at: ago(1), micro: -usd(15) }, { at: ago(2), micro: usd(40) }, { at: ago(5), micro: usd(10) }];
  for (const lists of [[pending, spendable], [spendable, pending]]) {
    const part = cashPart(usd(35), ...togetherOf(lists, 100));
    assert.deepEqual([ago(6), ago(5), ago(3), ago(2.5), ago(2), ago(1)].map(part.at), [0, 10, 50, 50, 50, 35]);
    assert.equal(part.since, ago(5));
  }
});
ok("one of two accounts cut short: nothing is said of the time before its oldest change", () => {
  const long = [{ at: ago(1), micro: usd(1) }, { at: ago(4), micro: usd(2) }];
  const short = [{ at: ago(2), micro: usd(5) }, { at: ago(9), micro: usd(7) }];
  const [changes, whole] = togetherOf([long, short.slice(0, 1)], 2);
  assert.deepEqual([changes.map((c) => c.at), whole], [[ago(1), ago(2), ago(4)], false]);
  assert.deepEqual([togetherOf([long, short], 3)[1], togetherOf([[], []], 3)], [true, [[], true]]);
  assert.deepEqual(togetherOf([long, [...short, { at: ago(20), micro: usd(1) }]], 2)[0].map((c) => c.at), [ago(1), ago(2), ago(4)]);
});
ok("no entry at all: no cash, ever", () => {
  const part = cashPart(0n, [], true);
  assert.deepEqual([part.now, part.at(ago(9)), part.since], [0, 0, null]);
});

// ── the perps account ──
ok("the venue's lists make one record, in any order, and it ends on what the account is worth now", () => {
  const part = perpsPart(52, [{ at: ago(1), value: 50 }, { at: ago(30), value: 0 }, { at: ago(29), value: 40 }, { at: ago(3), value: 44 }], now);
  assert.deepEqual([ago(31), ago(30), ago(29), ago(3), ago(2), ago(1)].map(part.at), [0, 0, 40, 44, 47, 50]);
  near(part.at(now - 12 * HOUR), 51);
  assert.deepEqual([part.now, part.since], [52, ago(29)]);
});
ok("one that opens on something does not say what was before it", () => {
  assert.deepEqual([ago(9), ago(8)].map(perpsPart(10, [{ at: ago(8), value: 7 }], now).at), [null, 7]);
});
ok("nobody's account is nothing all along; one whose record could not be read is not known", () => {
  const nobody = perpsPart(0, [{ at: ago(1), value: 0 }, { at: now + 5, value: 0 }], now);
  assert.deepEqual([nobody.now, nobody.at(ago(400)), nobody.since], [0, 0, null]);
  assert.deepEqual([perpsPart(9, null, now).at(ago(1)), perpsPart(0, null, now).at(ago(1))], [null, null]);
  assert.equal(perpsPart(null, null, now).now, null);
  assert.equal(perpsPart(null, [{ at: ago(1), value: 6 }], now).now, 6);
});

// ── what a coin cost ──
ok("a candle is its close, at its end; the one still open is the price now; all of it is held to the balance's price", () => {
  const days = { stepMs: DAY, bars: [bar(ago(3), 90), bar(ago(2), 95), bar(ago(1), 100)] };
  const hours = { stepMs: HOUR, bars: [bar(now - 2 * HOUR, 99), bar(now - HOUR / 2, 100)] };
  const cost = through(coinPast([days, hours], 200, now));
  assert.deepEqual([ago(3), ago(2), ago(1), now - HOUR, now].map(cost), [null, 180, 190, 198, 200]);
  assert.deepEqual([coinPast([{ stepMs: DAY, bars: [] }], 200, now), coinPast([days], null, now).map((p) => p.value)], [[], [90, 95, 100]]);
});

// ── the wallet ──
const times = [ago(20), ago(10), ago(9), ago(2)];
const moves = [
  [0, 5],
  [5, 3],
  [3, 4],
  [4, 1],
] as const;
const wallet = (over: Partial<Parameters<typeof walletPart>[0]> = {}) => walletPart({ coins: 1, times, whole: true, told: (i) => moves[i], ...over }, 10, () => 10);
ok("only the transactions that say it are read: each says two times, and what is held now needs none", () => {
  assert.deepEqual(readsFor(times, [ago(1), ago(1.5)]), []);
  assert.deepEqual(readsFor(times, [ago(25), ago(15), ago(9.5), ago(5), ago(1)]), [2, 0]);
  assert.deepEqual(readsFor(times, [ago(9.5)]), [1]);
  assert.deepEqual([readsFor([], [ago(1)]), readsFor(times, [ago(30)])], [[], [0]]);
});
ok("what it held then, at what the coin cost then", () => {
  const part = walletPart({ coins: 1, times, whole: true, told: (i) => moves[i] }, 10, (t) => (t < ago(5) ? 20 : 10));
  assert.deepEqual([ago(30), ago(20), ago(10), ago(9), ago(4), ago(2), ago(1)].map(part.at), [0, 100, 60, 80, 40, 10, 10]);
  assert.deepEqual([part.now, part.since], [10, ago(20)]);
});
ok("one that was read stands in for the one before it", () => {
  const some = wallet({ told: (i) => (i === 2 ? moves[2] : undefined) });
  assert.deepEqual([ago(15), ago(9.5), ago(5), ago(1)].map(some.at), [null, 30, 40, 10]);
});
ok("before the first of a list cut short nothing is known, nor where the first found coins there", () => {
  assert.deepEqual([wallet({ whole: false }).at(ago(30)), wallet({ told: () => [2, 5] }).at(ago(30))], [null, null]);
  assert.equal(wallet({ whole: false }).at(ago(20)), 50);
});
ok("an empty wallet needs no price; one that could not be listed is not known", () => {
  assert.deepEqual([walletPart({ coins: 0, times: [], whole: true, told: () => undefined }, null, () => null)].map((p) => [p.now, p.at(ago(9)), p.since]), [[0, 0, null]]);
  assert.deepEqual([wallet({ times: [], whole: false }).at(ago(1)), wallet({ coins: 0, times: [], whole: false }).at(ago(1))], [null, null]);
  assert.equal(walletPart({ coins: 2, times, whole: true, told: () => undefined }, null, () => null).now, null);
});

// ── the lines ──
ok("four windows of as many points, evenly apart, each ending now; all of it opens on the first thing on record", () => {
  const w = windowsOf(now, ago(47));
  for (const t of Object.values(w)) assert.deepEqual([t.length, t[POINTS - 1]], [POINTS, now]);
  assert.deepEqual([w["24h"][0], w["7d"][0], w["30d"][0], w.all[0]], [ago(1), ago(7), ago(30), ago(47)]);
  near(w.all[1], ago(46));
  assert.equal(windowsOf(now, now - 5)["all"][0], now - HOUR);
});
ok("a line is the sum of the parts at each time, and ends on the balance", () => {
  const cash = cashPart(usd(30), [{ at: ago(3), micro: usd(30) }], true);
  const { lines, partial, short } = linesOf([wallet(), cash, NONE], windowsOf(now, ago(20)));
  assert.deepEqual([lines["24h"].points[0], lines["24h"].points[POINTS - 1]], [40, 40]);
  assert.deepEqual([lines["7d"].points[0], lines["30d"].points[0], lines.all.points[0]], [40, 0, 50]);
  assert.deepEqual([partial, short, lines.all.unsure, lines["7d"].spanMs], [undefined, undefined, undefined, 7 * DAY]);
});
ok("an account that holds nothing, and one that never moved, are level", () => {
  assert.ok(Object.values(linesOf([NONE, NONE, NONE], windowsOf(now, ago(9))).lines).every((l) => l.points.every((p) => p === 0) && !l.unsure));
  assert.ok(all(cashPart(usd(12), [{ at: ago(40), micro: usd(12) }], true), ago(40)).lines["30d"].points.every((p) => p === 12));
});
ok("a part whose past is not known is drawn as it is now, in every line, and says so", () => {
  const { lines, partial, short } = linesOf([wallet(), perpsPart(9, null, now)], windowsOf(now, ago(20)));
  assert.deepEqual([lines["24h"].points[0], lines["7d"].points[0], lines["7d"].points[POINTS - 1]], [19, 49, 19]);
  assert.ok(Object.values(lines).every((l) => l.unsure) && partial && !short);
});
ok("a hole in what is known is no jump: it stands as after it, and only the lines that reach it say so", () => {
  const { lines, partial } = all(wallet({ told: (i) => (i === 3 ? moves[3] : undefined) }), ago(20));
  assert.deepEqual([lines["24h"].unsure, lines["7d"].unsure, lines["30d"].unsure, partial], [undefined, undefined, true, true]);
  // Four coins since the ninth day before, and not known earlier.
  assert.deepEqual([lines["30d"].points[0], lines["30d"].points[40]], [40, 40]);
});
ok("a part that is not known now is in none of it, and the answer is short", () => {
  const { lines, partial, short } = linesOf([wallet(), UNREAD], windowsOf(now, ago(20)));
  assert.deepEqual([lines["24h"].points[0], partial, short], [10, true, true]);
  assert.ok(Object.values(lines).every((l) => l.unsure));
});

console.log(`\n${n} passed`);
