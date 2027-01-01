// A pool's sums, in the chain's own whole units: what a trade on it comes to, what
// to swap first so that the two halves of a deposit match, what goes in and what
// comes back. They are the same on both networks (programs/sigma-dex/src/math.rs,
// contracts/evm/SigmaPool.sol), and a trade on a coin's curve is worked out as one on
// a pool. Pure.

import { DEX_LP_FEE_BPS, lpAprPct, resolveFeeTier } from "@/lib/launchpad/fees";
import { HOMES, otherOf, type Against, type Pool, type PoolCoin } from "./types";

/** A pool as it stands, or the curve of a coin that has none yet. */
export interface PoolSides {
  /** The network's own coin in it: lamports, or wei. */
  native: bigint;
  /** What that is instead, in its own smallest units, where a pool is paired with a
   *  dollar or a stock. */
  against?: Against;
  /** The launched coin in it, in its smallest units. */
  coin: bigint;
  /** Shares of it there are. A curve has none. */
  shares: bigint;
  /** What a trade on it pays, in hundredths of a percent. */
  feeBps: number;
  /** A curve has no more of the coin than this to sell. */
  left?: bigint;
}

const BPS = 10_000n;
const least = (a: bigint, b: bigint) => (a < b ? a : b);
const roundUp = (a: bigint, b: bigint) => (a + b - 1n) / b;
/** A trade's fee, rounded up as both chains do, and the part that stays in. */
const feeOf = (amount: bigint, bps: number) => roundUp(amount * BigInt(bps), BPS);
const staysIn = (amount: bigint) => (amount * BigInt(DEX_LP_FEE_BPS)) / BPS;

/** SOL or ETH for the coin: what comes back, and the pool after it. */
export function afterBuy(pool: PoolSides, native: bigint): { got: bigint; pool: PoolSides } {
  const paid = native - feeOf(native, pool.feeBps);
  const all = paid > 0n ? (pool.coin * paid) / (pool.native + paid) : 0n;
  const got = pool.left === undefined ? all : least(all, pool.left);
  return { got, pool: { ...pool, native: pool.native + paid + staysIn(native), coin: pool.coin - got } };
}

/** The coin for SOL or ETH: what comes back, and the pool after it. */
export function afterSell(pool: PoolSides, coins: bigint): { got: bigint; pool: PoolSides } {
  const all = coins > 0n ? (pool.native * coins) / (pool.coin + coins) : 0n;
  return { got: all - feeOf(all, pool.feeBps), pool: { ...pool, native: pool.native - all + staysIn(all), coin: pool.coin + coins } };
}

/** The least SOL or ETH that buys all a curve has left: it takes no more than that. Null
 *  for a pool, which never sells out. */
export function roomOf({ native, coin, left, feeBps }: PoolSides): bigint | null {
  if (left === undefined || left >= coin) return null;
  return roundUp(roundUp(left * native, coin - left) * BPS, BPS - BigInt(feeBps));
}

/** What `amount` of the first coin comes to in the second, as things stand. Null is
 *  cash, SOL or ETH. `kept`: what stays behind of what the first one brings. */
export function swapOf(from: PoolSides | null, to: PoolSides | null, amount: bigint, kept = 0n): bigint {
  const native = from ? afterSell(from, amount).got : amount;
  if (!to) return native;
  return native > kept ? afterBuy(to, native - kept).got : 0n;
}

/** Is there enough of the coin for that much SOL or ETH: what the pool asks, and
 *  `room` (hundredths of a percent) more to hand, which `spare` counts towards. */
const covers = (pool: PoolSides, native: bigint, coins: bigint, spare: bigint, room: bigint) =>
  coins * pool.native >= native * pool.coin && (coins + spare) * pool.native * BPS >= native * pool.coin * (BPS + room);

/** What to swap on this pool first, so that what is left of one matches the other. */
export function evenOut(pool: PoolSides, native: bigint, coins: bigint, spare: bigint, room: bigint): { buy: bigint; sell: bigint } {
  if (pool.native <= 0n || pool.coin <= 0n) return { buy: 0n, sell: 0n };
  let low = 0n;
  if (covers(pool, native, coins, spare, room)) {
    // Coins to spare: the most that can go and still leave enough.
    let high = coins;
    while (high - low > 1n) {
      const mid = (low + high) / 2n;
      const to = afterSell(pool, mid);
      if (covers(to.pool, native + to.got, coins - mid, spare, room)) low = mid;
      else high = mid;
    }
    return { buy: 0n, sell: low };
  }
  // Too few: the least that buys enough.
  let high = native;
  while (high - low > 1n) {
    const mid = (low + high) / 2n;
    const to = afterBuy(pool, mid);
    if (covers(to.pool, native - mid, coins + to.got, spare, room)) high = mid;
    else low = mid;
  }
  return { buy: high, sell: 0n };
}

export interface PoolAdd {
  native: bigint;
  /** What the pool asks of the coin for that, now. */
  coin: bigint;
  /** The most of the coin it may take. */
  mostCoin: bigint;
  shares: bigint;
  leastShares: bigint;
}

/** What goes in: as much of both as match, with `room` for the price to move in. */
export function addOf(pool: PoolSides, native: bigint, coins: bigint, room: bigint): PoolAdd {
  if (pool.native <= 0n || pool.coin <= 0n || native <= 0n || coins <= 0n) return { native: 0n, coin: 0n, mostCoin: 0n, shares: 0n, leastShares: 0n };
  const goes = least(native, (coins * pool.native * BPS) / (pool.coin * (BPS + room)));
  const coin = (goes * pool.coin) / pool.native;
  const shares = least((goes * pool.shares) / pool.native, (coin * pool.shares) / pool.coin);
  return { native: goes, coin, mostCoin: least(coins, coin + (coin * room) / BPS + 1n), shares, leastShares: shares - (shares * room) / BPS };
}

/** A deposit as it would go now, with what is swapped for it first. */
export function foresee(pool: PoolSides, native: bigint, coins: bigint, swaps: boolean): PoolAdd & { pool: PoolSides } {
  const { buy, sell } = swaps ? evenOut(pool, native, coins, 0n, 0n) : { buy: 0n, sell: 0n };
  if (buy > 0n) {
    const to = afterBuy(pool, buy);
    return { ...addOf(to.pool, native - buy, coins + to.got, 0n), pool: to.pool };
  }
  const to = afterSell(pool, sell);
  return { ...addOf(to.pool, native + to.got, coins - sell, 0n), pool: to.pool };
}

export interface PoolOut {
  native: bigint;
  coin: bigint;
  leastNative: bigint;
  leastCoin: bigint;
}

/** What shares of the pool come to, and the least of each to take for them. */
export function outOf(pool: PoolSides, shares: bigint, room = 0n): PoolOut {
  const part = (side: bigint) => (pool.shares > 0n ? (shares * side) / pool.shares : 0n);
  const native = part(pool.native);
  const coin = part(pool.coin);
  return { native, coin, leastNative: native - (native * room) / BPS, leastCoin: coin - (coin * room) / BPS };
}

/** Whole units to a figure, and back (down, never up). */
export const plain = (units: bigint, decimals: number) => Number(units) / 10 ** decimals;
export function units(figure: number, decimals: number): bigint {
  if (!(figure > 0) || !Number.isFinite(figure)) return 0n;
  const billionths = BigInt(Math.floor(figure * 1e9));
  return decimals >= 9 ? billionths * 10n ** BigInt(decimals - 9) : billionths / 10n ** BigInt(9 - decimals);
}

/** Shares of a pool, in percent of it. */
export const partOf = (shares: bigint, pool: PoolSides) => (pool.shares > 0n ? (Number(shares) / Number(pool.shares)) * 100 : 0);

/** What buying or selling a coin costs where no pool of its own says so. */
export const tradeFeeBps = (coin: Pick<PoolCoin, "pooled" | "home" | "capUsd">) =>
  resolveFeeTier({ graduated: coin.pooled, chain: coin.home, marketCapUsd: coin.capUsd, isPlatformLaunch: true }).totalBps;

/** What a coin comes to at its price. Null while either is not known. */
export const worth = (held: bigint | null, home: PoolCoin["home"], priceUsd: number | null) =>
  held === null || priceUsd === null ? null : plain(held, HOMES[home].coinDecimals) * priceUsd;

/** A coin with this many dollars of it held. */
export const withHeld = (coin: PoolCoin, heldUsd: number | null): PoolCoin => ({
  ...coin,
  heldUsd,
  held: heldUsd === null || !coin.priceUsd ? null : units(heldUsd / coin.priceUsd, HOMES[coin.home].coinDecimals),
});

/** A coin at the price of what it trades on. */
export function priced<T extends PoolCoin | null>(coin: T, sides: PoolSides | null, nativeUsd: number | null): T;
export function priced(coin: PoolCoin | null, sides: PoolSides | null, nativeUsd: number | null): PoolCoin | null {
  if (coin === null || sides === null || nativeUsd === null || sides.coin <= 0n) return coin;
  const priceUsd = (plain(sides.native, otherOf(coin.home, sides).decimals) * nativeUsd) / plain(sides.coin, HOMES[coin.home].coinDecimals);
  return {
    ...coin,
    feeBps: sides.feeBps,
    priceUsd,
    capUsd: coin.capUsd !== null && coin.priceUsd ? coin.capUsd * (priceUsd / coin.priceUsd) : coin.capUsd,
    heldUsd: worth(coin.held, coin.home, priceUsd),
  };
}

/** A pool in dollars, by what is in it: its coin's price is the pool's own. */
export function inDollars({ coin, ...one }: Pick<Pool, "coin" | "id" | "address" | "sides" | "mine" | "volumeUsd" | "bornAt">, nativeUsd: number | null): Pool {
  const usd = nativeUsd === null ? null : plain(one.sides.native, otherOf(coin.home, one.sides).decimals) * nativeUsd * 2;
  return {
    ...one,
    coin: { ...priced(coin, one.sides, nativeUsd), pooled: true, feeBps: one.sides.feeBps },
    nativeUsd,
    usd,
    feesUsd: (one.volumeUsd * DEX_LP_FEE_BPS) / 10_000,
    aprPct: usd === null ? null : lpAprPct(one.volumeUsd, usd, DEX_LP_FEE_BPS),
    mineUsd: usd === null || one.mine === null ? null : (usd * partOf(one.mine, one.sides)) / 100,
  };
}
