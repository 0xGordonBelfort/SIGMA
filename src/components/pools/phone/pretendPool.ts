// A pool, and a wallet, that are only in memory: a practice run's, and the ones the
// steps are tried on (poolMoney.check.ts, swapMoney.check.ts). They answer as the
// chains do. Pure.

import { afterBuy, afterSell, roomOf, type PoolSides } from "./poolMath";
import { curveRefusal, type Hands, type Moved, type Trades } from "./poolMoney";
import type { PoolCoin } from "./types";

export class Slipped extends Error {
  readonly code = "SlippageExceeded";
}

export interface Pretend extends Hands {
  /** The pool, the reader's shares of it, and what it all did to their wallet. */
  now: { pool: PoolSides; mine: bigint; native: bigint; coin: bigint };
  /** Something else that moved in the wallet: another coin that was sold. */
  record: (moved: Moved) => string;
}

/** `between` runs before each answer: it takes a moment, or moves the pool. */
export function pretendPool(pool: PoolSides, mine: bigint, between: () => Promise<void> = async () => {}): Pretend {
  const now = { pool, mine, native: 0n, coin: 0n };
  const records = new Map<string, Moved>();
  const record = (moved: Moved) => {
    const id = `practice-${records.size + 1}`;
    records.set(id, moved);
    now.native += moved.native;
    now.coin += moved.coin;
    return id;
  };
  return {
    now,
    record,
    pool: async () => now.pool,
    shares: async () => now.mine,
    swap: async (amount, buys, room) => {
      const after = buys ? afterBuy : afterSell;
      const least = after(now.pool, amount).got * BigInt(100 - room);
      await between();
      const to = after(now.pool, amount);
      if (to.got <= 0n || to.got * 100n < least) throw new Slipped();
      now.pool = to.pool;
      return record(buys ? { native: -amount, coin: to.got } : { native: to.got, coin: -amount });
    },
    add: async (add) => {
      await between();
      const { pool: at } = now;
      const coin = (add.native * at.coin) / at.native;
      const shares = [(add.native * at.shares) / at.native, (coin * at.shares) / at.coin].reduce((a, b) => (a < b ? a : b));
      if (coin > add.mostCoin || shares < add.leastShares) throw new Slipped();
      now.pool = { ...at, native: at.native + add.native, coin: at.coin + coin, shares: at.shares + shares };
      now.mine += shares;
      return record({ native: -add.native, coin: -coin });
    },
    takeOut: async (shares, out) => {
      await between();
      const { pool: at } = now;
      const native = (shares * at.native) / at.shares;
      const coin = (shares * at.coin) / at.shares;
      if (native < out.leastNative || coin < out.leastCoin) throw new Slipped();
      now.pool = { ...at, native: at.native - native, coin: at.coin - coin, shares: at.shares - shares };
      now.mine -= shares;
      return record({ native, coin });
    },
    moved: async (id) => records.get(id) ?? { native: 0n, coin: 0n },
  };
}

export interface PretendTrades extends Trades {
  /** What it all did: to the wallet's SOL or ETH, to its coins, and to what they trade
   *  on. */
  now: { native: bigint; coins: Map<PoolCoin, bigint>; sides: Map<string, PoolSides> };
}

/** `on`: what a coin trades on. `has`: the SOL or ETH there is. */
export function pretendTrades(on: (coin: PoolCoin) => PoolSides | null, has: bigint, keep = 0n, between: () => Promise<void> = async () => {}): PretendTrades {
  const now: PretendTrades["now"] = { native: 0n, coins: new Map(), sides: new Map() };
  const records = new Map<string, Moved>();
  const sidesOf = (coin: PoolCoin) => now.sides.get(coin.key) ?? on(coin);
  const trade = async (coin: PoolCoin, asked: bigint, buys: boolean) => {
    const at = sidesOf(coin);
    if (!at) throw new Error("Nothing was swapped. Try again in a moment.");
    await between();
    const room = buys ? roomOf(at) : null;
    const amount = room !== null && room < asked ? room : asked;
    const { got, pool } = (buys ? afterBuy : afterSell)(at, amount);
    const moved = buys ? { native: -amount, coin: got } : { native: got, coin: -amount };
    now.sides.set(coin.key, at.left === undefined ? pool : { ...pool, left: at.left - moved.coin });
    now.native += moved.native;
    now.coins.set(coin, (now.coins.get(coin) ?? 0n) + moved.coin);
    const id = `practice-${records.size + 1}`;
    records.set(id, moved);
    return { id, paid: amount };
  };
  return {
    now,
    keep,
    sell: async (coin, amount) => (await trade(coin, amount, false)).id,
    buy: (coin, native) => trade(coin, native, true),
    refusal: async (coin, native) => {
      const at = sidesOf(coin);
      return at && curveRefusal(coin, at, native);
    },
    moved: async (_, id) => ({ ...(records.get(id) ?? { native: 0n, coin: 0n }), left: has + now.native }),
  };
}
