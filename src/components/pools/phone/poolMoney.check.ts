// npx tsx --tsconfig tsconfig.json src/components/pools/phone/poolMoney.check.ts
//
// The steps of an add and a take-out on pools in memory, still ones and ones that
// other people's trades keep moving, from thousands of starting points.

import assert from "node:assert/strict";
import { afterBuy, afterSell, plain, units, type PoolSides } from "./poolMath";
import { Stopped, addToPool, takeFromPool, type Deposit, type PoolStep } from "./poolMoney";
import { Slipped, pretendPool } from "./pretendPool";

let seed = 11;
const rand = () => (seed = (seed * 1_664_525 + 1_013_904_223) >>> 0) / 0xffffffff;
const between = (low: number, high: number) => Math.exp(Math.log(low) + rand() * (Math.log(high) - Math.log(low)));
const part = (of: bigint, share: number) => (of * BigInt(Math.floor(share * 1e12))) / 1_000_000_000_000n;
const somePool = (): PoolSides =>
  rand() < 0.5
    ? { native: units(between(1, 9_000), 18), coin: units(between(1e6, 900e6), 18), shares: units(between(1e3, 1e6), 18), feeBps: 130 }
    : { native: units(between(20, 60_000), 9), coin: units(between(1e6, 900e6), 6), shares: BigInt(Math.floor(between(1e9, 900e12))), feeBps: rand() < 0.3 ? 30 : 130 };

let ran = 0;
const check = async (name: string, run: () => Promise<void>) => {
  await run();
  ran++;
  console.log(`  ok  ${name}`);
};
const none: Omit<Deposit, "native" | "coin"> = { spare: 0n, swaps: true, others: [] };
const quiet = () => {};
/** A deposit's worth in the pool's own coin. */
const all = (pool: PoolSides, native: bigint, coin: bigint) => Number(native) + (Number(coin) * Number(pool.native)) / Number(pool.coin);

async function main() {
  await check("a deposit goes in whole, less the fee on what is swapped, and never costs more than was put up", async () => {
    for (let i = 0; i < 3_000; i++) {
      const pool = somePool();
      const size = between(1e-5, 0.05);
      const lean = rand();
      const native = lean < 0.2 ? 0n : part(pool.native, size * (lean < 0.5 ? 1 : rand()));
      const coin = lean >= 0.2 && lean < 0.5 ? 0n : part(pool.coin, size * (lean < 0.2 ? 1 : rand()));
      const start = all(pool, native, coin);
      const hands = pretendPool(pool, 0n);
      const steps: PoolStep[] = [];
      const added = await addToPool({ native, coin, ...none }, hands, (step) => steps.push(step));
      assert.equal(steps.at(-1), "adding");
      assert.ok(hands.now.mine > 0n);
      assert.ok(added.native > 0n && added.native <= native + pool.native);
      // Both halves, at the price they went in at, against what was put up.
      const went = Number(added.native) * 2 * (Number(pool.native) / Number(pool.coin)) / (Number(hands.now.pool.native) / Number(hands.now.pool.coin)) ** 0.5 / (Number(pool.native) / Number(pool.coin)) ** 0.5;
      assert.ok(went <= start * 1.0005, `${i}: ${went} of ${start}`);
      assert.ok(went >= start * (1 - pool.feeBps / 10_000 - size - 0.012), `${i}: only ${went} of ${start}, size ${size}`);
    }
  });

  await check("both sides held: one step, nothing swapped, and the whole of it goes in", async () => {
    for (let i = 0; i < 1_000; i++) {
      const pool = somePool();
      const size = between(1e-6, 0.2);
      const native = part(pool.native, size);
      const coin = part(pool.coin, size);
      const hands = pretendPool(pool, 0n);
      const steps: PoolStep[] = [];
      const added = await addToPool({ native, coin, spare: coin, swaps: false, others: [] }, hands, (step) => steps.push(step));
      assert.deepEqual(steps, ["adding"]);
      assert.equal(added.native, native);
      assert.ok(added.mostCoin <= coin + (coin * 100n) / 10_000n + 1n);
    }
  });

  await check("other coins are sold first, and what came for them goes in", async () => {
    const pool: PoolSides = { native: units(1_000, 9), coin: units(5e8, 6), shares: units(700, 9), feeBps: 130 };
    const hands = pretendPool(pool, 0n);
    const real = hands.moved;
    hands.moved = async (id) => (id === "sale" ? { native: units(4, 9), coin: 0n } : real(id));
    const steps: PoolStep[] = [];
    const added = await addToPool({ native: 0n, coin: 0n, spare: 0n, swaps: true, others: [{ ticker: "WIF", sell: async () => "sale" }] }, hands, (step) => steps.push(step));
    assert.deepEqual(steps, ["swapping", "adding"]);
    assert.ok(plain(added.native, 9) > 1.96 && plain(added.native, 9) < 2.02, String(plain(added.native, 9)));
  });

  await check("on a pool that others keep trading it still goes in, or stops and says what was swapped; nothing twice", async () => {
    const stopped = { busy: 0, wild: 0 };
    for (let i = 0; i < 3_000; i++) {
      const pool = somePool();
      const size = between(1e-5, 0.02);
      const native = part(pool.native, size);
      // Up to 1% of price between a read and what is sent on it, or up to 6%.
      const kind = i % 2 === 0 ? "busy" : "wild";
      const drift = kind === "busy" ? 0.005 : 0.03;
      const hands = pretendPool(pool, 0n, async () => {
        const by = part(hands.now.pool.native, rand() * drift);
        hands.now.pool = rand() < 0.5 ? afterBuy(hands.now.pool, by).pool : afterSell(hands.now.pool, part(hands.now.pool.coin, rand() * drift)).pool;
      });
      let swaps = 0;
      const swap = hands.swap;
      hands.swap = async (...how) => {
        const id = await swap(...how);
        swaps++;
        return id;
      };
      try {
        await addToPool({ native, coin: 0n, ...none }, hands, quiet);
        assert.ok(hands.now.mine > 0n);
        assert.equal(swaps, 1);
      } catch (e) {
        assert.ok(e instanceof Stopped && e.why instanceof Slipped, String(e));
        assert.equal(e.evened, swaps === 1 ? "bought" : null);
        assert.ok(swaps <= 1);
        assert.equal(hands.now.mine, 0n);
        stopped[kind]++;
      }
    }
    console.log(`      of 1500 each: ${stopped.busy} stopped on a busy pool, ${stopped.wild} on a wild one`);
    assert.ok(stopped.busy < 15 && stopped.wild < 450);
  });

  await check("a refusal that is not the price ends it at once", async () => {
    const pool: PoolSides = { native: units(1_000, 9), coin: units(5e8, 6), shares: units(700, 9), feeBps: 130 };
    const hands = pretendPool(pool, 0n);
    let tries = 0;
    hands.add = async () => {
      tries++;
      throw new Error("The wallet said no");
    };
    await assert.rejects(addToPool({ native: units(2, 9), coin: 0n, ...none }, hands, quiet), (e) => e instanceof Stopped && e.evened === "bought" && (e.why as Error).message === "The wallet said no");
    assert.equal(tries, 1);
  });

  await check("what is taken out is the share asked for, and all of it leaves nothing behind", async () => {
    for (let i = 0; i < 2_000; i++) {
      const pool = somePool();
      const mine = part(pool.shares, between(1e-6, 0.5));
      const pct = 1 + Math.floor(rand() * 100);
      const hands = pretendPool(pool, mine);
      const out = await takeFromPool(pct, hands, quiet);
      if (pct === 100) assert.equal(hands.now.mine, 0n);
      const share = (Number(mine) * pct) / 100 / Number(pool.shares);
      assert.ok(Math.abs(Number(out.native) / Number(pool.native) - share) < share * 1e-6 + 1e-9);
      assert.ok(Math.abs(Number(out.coin) / Number(pool.coin) - share) < share * 1e-6 + 1e-9);
    }
  });
  console.log(`${ran} checks passed`);
}

void main();
