// npx tsx --tsconfig tsconfig.json src/components/pools/phone/payWith.check.ts

import assert from "node:assert/strict";
import { CASH, firstPay, payMost, payPlan, type PayPart, type Purse } from "./payWith";

const GOAT = "goat";
const WIF = "wif";
const purse = (cashUsd: number, heldUsd: Record<string, number> = {}): Purse => ({ cashUsd, heldUsd });
const sum = (parts: readonly PayPart[]) => parts.reduce((all, one) => all + one.usd, 0);
const near = (a: number, b: number) => assert.ok(Math.abs(a - b) < 0.011, `${a} is not ${b}`);
let count = 0;
const check = (name: string, run: () => void) => {
  run();
  count++;
  console.log(`ok  ${name}`);
};

check("both sides held: nothing is swapped", () => {
  const mine = purse(1_040, { [GOAT]: 640.25 });
  const plan = payPlan(200, GOAT, mine, firstPay(GOAT, mine));
  assert.deepEqual(plan, { coin: [{ from: GOAT, usd: 100 }], native: [{ from: CASH, usd: 100 }], short: false, swaps: false });
});
check("none of the coin held: its half is swapped from cash", () => {
  const mine = purse(1_040);
  const plan = payPlan(200, GOAT, mine, firstPay(GOAT, mine));
  assert.deepEqual(plan, { coin: [{ from: CASH, usd: 100 }], native: [{ from: CASH, usd: 100 }], short: false, swaps: true });
});
check("some of the coin held: only what is short is swapped", () => {
  const mine = purse(1_040, { [GOAT]: 60 });
  const plan = payPlan(200, GOAT, mine, firstPay(GOAT, mine));
  assert.deepEqual(plan.coin, [{ from: GOAT, usd: 60 }, { from: CASH, usd: 40 }]);
  assert.equal(plan.swaps, true);
});
check("no cash: the coin pays for both sides", () => {
  const mine = purse(0, { [GOAT]: 640.25 });
  const plan = payPlan(200, GOAT, mine, firstPay(GOAT, mine));
  assert.deepEqual(plan.native, [{ from: GOAT, usd: 100 }]);
  assert.equal(plan.short, false);
});
check("cash picked for the coin: what is held of it is left alone", () => {
  const mine = purse(1_040, { [GOAT]: 640.25 });
  assert.deepEqual(payPlan(200, GOAT, mine, { coin: CASH, native: CASH }).coin, [{ from: CASH, usd: 100 }]);
});
check("cash picked for the coin and too little of it: SOL keeps its half, the coin's own pays the rest", () => {
  const mine = purse(130, { [GOAT]: 640.25 });
  const plan = payPlan(200, GOAT, mine, { coin: CASH, native: CASH });
  assert.deepEqual(plan.native, [{ from: CASH, usd: 100 }]);
  assert.deepEqual(plan.coin, [{ from: CASH, usd: 30 }, { from: GOAT, usd: 70 }]);
});
check("another coin is used only when it is picked", () => {
  const mine = purse(50, { [GOAT]: 20, [WIF]: 1_204 });
  assert.equal(payPlan(200, GOAT, mine, firstPay(GOAT, mine)).short, true);
  const picked = payPlan(200, GOAT, mine, { coin: WIF, native: WIF });
  assert.equal(picked.short, false);
  assert.deepEqual(picked.coin, [{ from: WIF, usd: 100 }]);
  assert.deepEqual(picked.native, [{ from: WIF, usd: 100 }]);
});
check("the most that can be added always can be, and a dollar more cannot", () => {
  let seed = 7;
  const rand = () => (seed = (seed * 1_664_525 + 1_013_904_223) >>> 0) / 0xffffffff;
  const from = [CASH, GOAT, WIF];
  for (let i = 0; i < 20_000; i++) {
    const some = () => (rand() < 0.25 ? 0 : Math.round(rand() * 200_000) / 100);
    const mine = purse(some(), { [GOAT]: some(), [WIF]: some() });
    const pay = { coin: from[Math.floor(rand() * 3)], native: from[Math.floor(rand() * 3)] };
    const most = payMost(GOAT, mine, pay);
    const all = payPlan(most, GOAT, mine, pay);
    assert.equal(all.short, false, JSON.stringify({ mine, pay, most, all }));
    near(sum(all.coin), most / 2);
    near(sum(all.native), most / 2);
    assert.equal(payPlan(most + 1, GOAT, mine, pay).short, true, JSON.stringify({ mine, pay, most }));
    const usd = rand() * most;
    const plan = payPlan(usd, GOAT, mine, pay);
    const spent: Record<string, number> = {};
    for (const part of [...plan.coin, ...plan.native]) spent[part.from] = (spent[part.from] ?? 0) + part.usd;
    for (const [key, spend] of Object.entries(spent)) assert.ok(spend <= (key === CASH ? mine.cashUsd : mine.heldUsd[key]) + 1e-6);
    // Never the same coin swapped both ways.
    assert.ok(!(plan.coin.some((x) => x.from === CASH) && plan.native.some((x) => x.from === GOAT)), JSON.stringify({ mine, pay, usd, plan }));
  }
});
console.log(`${count} checks`);
