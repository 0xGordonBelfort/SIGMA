// Runs every rule of fee.ts: npx tsx src/lib/thesis/fee.check.ts

import assert from "node:assert/strict";
import { rk, seedSize } from "./book/math";
import { CREATOR_IS_AUTHOR, THESIS_DEPLOY_LIMITS, THREE_ONE_ONE } from "./book/types";
import { THESIS_FEE_PCT, THESIS_FEE_ROW, feeLegs, feeOf, thesisShares } from "./fee";

let n = 0;
const ok = (name: string, run: () => void) => {
  run();
  n += 1;
  console.log(`  ✓ ${name}`);
};

ok("five percent in all: three to Sigma, one to the author, one to whoever opened the market", () => {
  assert.equal(THESIS_FEE_PCT, 5);
  assert.deepEqual(THESIS_FEE_ROW, { platformFeeBps: 300, creatorFeeBps: 200 });
  const { value, fee } = feeOf(105);
  assert.equal(value, 100_000_000n);
  assert.equal(fee, 5_000_000n);
  assert.deepEqual(feeLegs(fee, false), { sigma: 3_000_000n, author: 1_000_000n, creator: 1_000_000n });
});

ok("one person who wrote the thesis and opened its market has both ones", () => {
  assert.deepEqual(feeLegs(5_000_000n, true), { sigma: 3_000_000n, author: 2_000_000n, creator: 0n });
});

ok("the rates are the ones both contracts are set up with", () => {
  const { sigmaBps, authorBps, creatorBps } = THESIS_DEPLOY_LIMITS;
  assert.equal(sigmaBps, THESIS_FEE_ROW.platformFeeBps);
  assert.equal(authorBps + creatorBps, THESIS_FEE_ROW.creatorFeeBps);
  assert.equal(sigmaBps + authorBps + creatorBps, THREE_ONE_ONE.rakeBps);
  assert.equal(CREATOR_IS_AUTHOR.rakeBps, THREE_ONE_ONE.rakeBps);
});

ok("nothing is lost: what was put in is the shares' cost and the fee, and the legs are the fee", () => {
  for (let cents = 100; cents < 1_000_000; cents += 977) {
    const paid = BigInt(cents) * 10_000n;
    const { value, fee } = feeOf(cents / 100);
    assert.equal(value + fee, paid, `at $${cents / 100}`);
    // Never less than the book's own fee on that value, nor a millionth of a
    // dollar more than it.
    const own = rk(value, THREE_ONE_ONE.rakeBps);
    assert.ok(fee === own || fee === own + 1n, `at $${cents / 100}: ${fee} beside ${own}`);
    for (const both of [true, false]) {
      const legs = feeLegs(fee, both);
      assert.equal(legs.sigma + legs.author + legs.creator, fee);
      if (!both) assert.equal(legs.author, legs.creator);
    }
  }
});

ok("a buy comes to the shares the book would give it, to a hundredth of one", () => {
  for (const usd of [100, 137.25, 1_000, 9_999.99]) {
    for (const cents of [1, 7, 33, 50, 64, 99]) {
      const book = seedSize(BigInt(Math.round(usd * 1e6)), cents, 0n, 0n, THREE_ONE_ONE);
      const here = thesisShares(usd, cents / 100);
      const there = Number(book.qty) / 1e6;
      assert.ok(here >= there - 1e-9 && here - there <= 0.0101, `$${usd} at ${cents}c: ${here} beside ${there}`);
    }
  }
});

ok("a hundred dollars at even odds pays $190.48 if it is right", () => {
  assert.equal(Math.round(thesisShares(100, 0.5) * 100) / 100, 190.48);
  assert.equal(thesisShares(0, 0.5), 0);
  assert.equal(thesisShares(100, 0), 0);
  assert.equal(thesisShares(100, 1), 0);
});

console.log(`fee: ${n} rules hold`);
