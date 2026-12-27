// npx tsx --tsconfig tsconfig.json src/components/pools/phone/poolMath.check.ts

import assert from "node:assert/strict";
import { quoteDexBuy, quoteDexSell } from "@/lib/solana/dexPoolDecode";
import { maxUsefulSolIn } from "@/lib/solana/marketDecode";
import { addOf, afterBuy, afterSell, evenOut, foresee, outOf, plain, roomOf, swapOf, units, type PoolSides } from "./poolMath";

let ran = 0;
const check = (name: string, run: () => void) => {
  run();
  ran += 1;
  console.log(`  ok  ${name}`);
};

let seed = 20_261_226;
const rand = () => {
  seed = (Math.imul(seed, 1_664_525) + 1_013_904_223) >>> 0;
  return seed / 0xffffffff;
};
const between = (low: number, high: number) => low * (high / low) ** rand();
const big = (n: number) => BigInt(Math.floor(n));

/** Pools from a few thousand dollars to millions: in lamports and 6-decimal coins,
 *  or in wei and 18-decimal ones. */
const somePool = (): PoolSides => {
  if (rand() < 0.5) {
    const wei = units(between(1, 9_000), 18);
    return { native: wei, coin: units(between(1e6, 900e6), 18), shares: units(between(1e3, 1e6), 18), feeBps: 130 };
  }
  return { native: big(between(20e9, 60_000e9)), coin: big(between(1e12, 900e12)), shares: big(between(1e9, 900e12)), feeBps: rand() < 0.3 ? 30 : 130 };
};
const part = (of: bigint, low: number, high: number) => (of * big(between(low, high) * 1e12)) / 1_000_000_000_000n;

check("a trade comes to what the app's own engine quotes, and what the Robinhood pool works out", () => {
  for (let i = 0; i < 4_000; i++) {
    const pool = somePool();
    const engine = { solReserves: pool.native, tokenReserves: pool.coin, largeCap: pool.feeBps === 30 };
    const native = part(pool.native, 1e-6, 0.4);
    const coins = part(pool.coin, 1e-6, 0.4);
    assert.equal(afterBuy(pool, native).got, quoteDexBuy(engine, native));
    assert.equal(afterSell(pool, coins).got, quoteDexSell(engine, coins));
    // SigmaPool.sol: _feeUp, _swapQuoteIn, swapTokenForQuote.
    const feeUp = (x: bigint) => (x * BigInt(pool.feeBps) + 9_999n) / 10_000n;
    const net = native - feeUp(native);
    assert.equal(afterBuy(pool, native).got, (pool.coin * net) / (pool.native + net));
    const gross = (pool.native * coins) / (pool.coin + coins);
    assert.equal(afterSell(pool, coins).got, gross - feeUp(gross));
  }
});

check("a buy and a sell keep more in the pool than they take out of it", () => {
  for (let i = 0; i < 4_000; i++) {
    const pool = somePool();
    const before = pool.native * pool.coin;
    const bought = afterBuy(pool, part(pool.native, 1e-6, 0.4));
    assert.ok(bought.pool.native * bought.pool.coin >= before);
    assert.ok(bought.got > 0n && bought.pool.coin === pool.coin - bought.got);
    const sold = afterSell(pool, part(pool.coin, 1e-6, 0.4));
    assert.ok(sold.pool.native * sold.pool.coin >= before);
    assert.ok(sold.got > 0n && sold.got <= pool.native - sold.pool.native);
  }
});

check("a round trip costs about both fees and never makes money", () => {
  const pool: PoolSides = { native: 1_000_000_000_000n, coin: 500_000_000_000_000n, shares: 1_000_000_000_000n, feeBps: 130 };
  const spent = 1_000_000_000n;
  const there = afterBuy(pool, spent);
  const back = afterSell(there.pool, there.got);
  assert.ok(back.got < spent);
  assert.ok(Math.abs(Number(back.got) / Number(spent) - (1 - 0.013) ** 2) < 0.0025);
});

check("what buys all a curve has left buys just that, and a unit less does not; a pool never sells out", () => {
  for (let i = 0; i < 4_000; i++) {
    const pool = somePool();
    const left = part(pool.coin, 1e-7, 0.8);
    const curve: PoolSides = { ...pool, shares: 0n, left };
    const room = roomOf(curve);
    assert.ok(room !== null && room > 0n);
    assert.equal(room, maxUsefulSolIn({ virtualSol: pool.native, virtualToken: pool.coin, realTokenReserves: left }, pool.feeBps));
    assert.equal(afterBuy(curve, room).got, left);
    assert.ok(afterBuy(curve, room - 1n).got < left);
    assert.equal(swapOf(null, curve, room * 3n), left);
    assert.equal(roomOf(pool), null);
  }
});

check("what is swapped first leaves two halves that match, whatever it started from", () => {
  for (let i = 0; i < 6_000; i++) {
    const pool = somePool();
    const size = between(1e-6, 0.2);
    const lean = rand();
    const native = lean < 0.2 ? 0n : part(pool.native, size * (lean < 0.4 ? 1 : rand()), size);
    const coins = lean >= 0.2 && lean < 0.4 ? 0n : part(pool.coin, size * (lean < 0.2 ? 1 : rand()), size);
    const room = [0n, 50n, 150n, 400n][i % 4];
    const { buy, sell } = evenOut(pool, native, coins, 0n, room);
    assert.ok(buy === 0n || sell === 0n);
    assert.ok(buy <= native && sell <= coins);
    const to = buy > 0n ? afterBuy(pool, buy) : afterSell(pool, sell);
    const left = buy > 0n ? native - buy : native + to.got;
    const coin = buy > 0n ? coins + to.got : coins - sell;
    const add = addOf(to.pool, left, coin, room);
    if (add.native < 100_000n) continue;
    // Next to nothing of either is left over, past the room asked for.
    assert.ok(Number(left - add.native) / Number(left) < 0.0005, `${i}: SOL left over`);
    const over = Number(coin - add.coin) / Number(coin);
    assert.ok(over < 0.0005 + Number(room) / 10_000, `${i}: ${over} of the coin left over at ${room}`);
  }
});

check("an add never asks for more than there is, and both chains' own sums fit it", () => {
  for (let i = 0; i < 6_000; i++) {
    const pool = somePool();
    const native = part(pool.native, 1e-7, 0.3);
    const coins = part(pool.coin, 1e-7, 0.3);
    const room = [50n, 150n, 400n][i % 3];
    const add = addOf(pool, native, coins, room);
    assert.ok(add.native <= native && add.mostCoin <= coins && add.coin <= add.mostCoin);
    if (add.leastShares === 0n) continue;
    // programs/sigma-dex math.rs: token_for_sol, then lp_to_mint.
    const asked = (add.native * pool.coin) / pool.native;
    assert.ok(asked <= add.mostCoin);
    const minted = [(add.native * pool.shares) / pool.native, (asked * pool.shares) / pool.coin].reduce((a, b) => (a < b ? a : b));
    assert.ok(minted >= add.leastShares);
    // SigmaPool.sol: quoteAddLiquidity, then what it takes for that many shares.
    const byToken = (add.mostCoin * pool.shares) / pool.coin;
    const byQuote = (add.native * pool.shares) / pool.native;
    const gives = byQuote < byToken ? byQuote : byToken;
    const up = (a: bigint, b: bigint, d: bigint) => (a * b + d - 1n) / d;
    assert.ok(gives >= add.leastShares);
    assert.ok(up(gives, pool.native, pool.shares) <= add.native && up(gives, pool.coin, pool.shares) <= add.mostCoin);
    // The price may move by the room, less a little for the crumbs.
    const moved = (add.native * pool.coin * (10_000n + room)) / (pool.native * 10_000n);
    assert.ok(moved <= add.mostCoin + 1n, `${i}: no room left`);
  }
});

check("with coins to spare, all of the SOL or ETH goes in", () => {
  const pool: PoolSides = { native: 1_000_000_000_000n, coin: 500_000_000_000_000n, shares: 7_000_000_000n, feeBps: 130 };
  const native = 1_000_000_000n;
  const coins = 500_000_000_000n;
  assert.equal(addOf(pool, native, coins * 2n, 50n).native, native);
  assert.ok(addOf(pool, native, coins, 50n).native < native);
});

check("what is foreseen is what goes in, less the fee on the part that is swapped", () => {
  const pool: PoolSides = { native: 1_000_000_000_000n, coin: 500_000_000_000_000n, shares: 1_000_000_000_000n, feeBps: 130 };
  const cash = foresee(pool, 2_000_000_000n, 0n, true);
  const both = (Number(cash.native) * 2) / 2e9;
  assert.ok(both < 1 && both > 0.991, String(both));
  const own = foresee(pool, 1_000_000_000n, 500_000_000_000n, false);
  assert.equal(own.native, 1_000_000_000n);
  assert.equal(own.coin, 500_000_000_000n);
});

check("shares come back as they went in, never as more", () => {
  for (let i = 0; i < 4_000; i++) {
    const pool = somePool();
    const add = addOf(pool, part(pool.native, 1e-5, 0.3), part(pool.coin, 0.3, 0.31), 50n);
    const after: PoolSides = { ...pool, native: pool.native + add.native, coin: pool.coin + add.coin, shares: pool.shares + add.shares };
    const back = outOf(after, add.shares, 50n);
    assert.ok(back.native <= add.native && back.coin <= add.coin);
    assert.ok(back.leastNative <= back.native && back.leastCoin <= back.coin);
  }
});

check("an empty pool asks for nothing and answers nothing", () => {
  const none: PoolSides = { native: 0n, coin: 0n, shares: 0n, feeBps: 130 };
  assert.deepEqual(evenOut(none, 5n, 5n, 0n, 50n), { buy: 0n, sell: 0n });
  assert.equal(addOf(none, 5n, 5n, 50n).native, 0n);
  assert.equal(outOf(none, 5n).native, 0n);
});

check("a figure and its whole units are the same amount, never more", () => {
  for (let i = 0; i < 4_000; i++) {
    const figure = between(1e-6, 1e7);
    for (const decimals of [6, 9, 18]) {
      const back = plain(units(figure, decimals), decimals);
      assert.ok(back <= figure * (1 + 1e-12) && figure - back <= 10 ** -Math.min(9, decimals) + figure * 1e-12, `${figure} at ${decimals}: ${back}`);
    }
  }
  assert.equal(units(-1, 9), 0n);
  assert.equal(units(Number.NaN, 9), 0n);
});

console.log(`${ran} checks passed`);
