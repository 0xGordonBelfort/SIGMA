// What pays for the two sides of a deposit, in dollars.
//
// Founder, 2026-12-26: "they are two sided pools but denominated in USD front end,
// but they can add to the two sides lp with tokens they have in their holdings or
// swap for the necessary tokens before pairing a said pool". So a side is paid with
// what is held of it, and what is short is swapped for: from cash, or from any coin
// the reader picks for that side. Another coin of theirs is only ever used when
// they picked it. Pure.

import { foresee, plain, units, type PoolAdd, type PoolSides } from "./poolMath";
import { HOMES, otherOf, type Pool, type PoolCoin } from "./types";

/** The reader's cash is the pool's own SOL or ETH side. */
export const CASH = "cash";

export interface Purse {
  cashUsd: number;
  /** Dollars held of each coin, by the coin's key. */
  heldUsd: Readonly<Record<string, number>>;
}

/** What each side is to be paid with first: CASH, or a coin's key. */
export interface PayWith {
  coin: string;
  native: string;
}

export interface PayPart {
  from: string;
  usd: number;
}

export interface PayPlan {
  coin: readonly PayPart[];
  native: readonly PayPart[];
  /** What is held does not cover it. */
  short: boolean;
  /** Something is swapped before it can be added. */
  swaps: boolean;
}

/** Under a cent is nothing. */
const CENT = 0.01;

const heldOf = (purse: Purse, key: string) => (key === CASH ? purse.cashUsd : purse.heldUsd[key] ?? 0);

/** The coin a reader holds pays for its own side; with none of it, cash does. */
export const firstPay = (coinKey: string, purse: Purse): PayWith => ({ coin: heldOf(purse, coinKey) >= CENT ? coinKey : CASH, native: CASH });

export function payPlan(usd: number, coinKey: string, purse: Purse, pay: PayWith): PayPlan {
  const left = new Map<string, number>();
  const parts: { coin: PayPart[]; native: PayPart[] } = { coin: [], native: [] };
  const need = { coin: usd / 2, native: usd / 2 };
  const add = (side: "coin" | "native", from: string, usd: number) => {
    const same = parts[side].find((one) => one.from === from);
    if (same) same.usd += usd;
    else parts[side].push({ from, usd });
  };
  const take = (side: "coin" | "native", from: string) => {
    const has = left.get(from) ?? heldOf(purse, from);
    const part = Math.min(has, need[side]);
    if (part < CENT) return;
    left.set(from, has - part);
    need[side] -= part;
    add(side, from, part);
  };
  // What is already the right coin goes first, so neither side swaps away what
  // the other one needs as it is.
  if (pay.native === CASH) take("native", CASH);
  if (pay.coin === coinKey) take("coin", coinKey);
  if (pay.native !== CASH) take("native", pay.native);
  if (pay.coin !== coinKey) take("coin", pay.coin);
  take("native", CASH);
  take("coin", coinKey);
  take("coin", CASH);
  take("native", coinKey);
  // Cash for the coin and the coin for cash is the same money going round twice,
  // at a fee each way: each stays on its own side.
  const there = parts.coin.find((one) => one.from === CASH);
  const back = parts.native.find((one) => one.from === coinKey);
  if (there && back) {
    const both = Math.min(there.usd, back.usd);
    there.usd -= both;
    back.usd -= both;
    add("coin", coinKey, both);
    add("native", CASH, both);
    parts.coin = parts.coin.filter((one) => one.usd >= CENT);
    parts.native = parts.native.filter((one) => one.usd >= CENT);
  }
  return {
    ...parts,
    short: need.coin >= CENT || need.native >= CENT,
    swaps: parts.coin.some((one) => one.from !== coinKey) || parts.native.some((one) => one.from !== CASH),
  };
}

/** The most that can be added, paid that way. */
export function payMost(coinKey: string, purse: Purse, pay: PayWith): number {
  const both = heldOf(purse, CASH) + heldOf(purse, coinKey);
  const other = (key: string) => (key === CASH || key === coinKey ? 0 : heldOf(purse, key));
  const forCoin = other(pay.coin);
  const forNative = other(pay.native);
  if (pay.coin === pay.native) return both + forCoin;
  return Math.min(2 * (both + forCoin), 2 * (both + forNative), both + forCoin + forNative);
}

/** Dollars of a coin in its own units. A figure a hair under all of it means all of it. */
export function coinsFor({ held, heldUsd, priceUsd, home }: PoolCoin, usd: number): bigint {
  if (!(usd > 0) || held === null || priceUsd === null || priceUsd <= 0) return 0n;
  const asked = units(usd / priceUsd, HOMES[home].coinDecimals);
  return asked > held || usd >= (heldUsd ?? 0) - CENT ? held : asked;
}

/** A plan in the chain's own units: what of each goes towards it, and which other
 *  coins are sold for it. `kept`: what stays behind of that for the network's own fees.
 *  Null without a price to size it by. */
export function depositOf(plan: PayPlan, pool: Pool, kept: bigint): { native: bigint; coin: bigint; spare: bigint; swaps: boolean; others: PayPart[] } | null {
  const { coin, nativeUsd } = pool;
  if (nativeUsd === null || coin.priceUsd === null || coin.priceUsd <= 0) return null;
  let cashUsd = 0;
  let coinUsd = 0;
  const others: PayPart[] = [];
  for (const part of [...plan.native, ...plan.coin]) {
    if (part.from === CASH) cashUsd += part.usd;
    else if (part.from === coin.key) coinUsd += part.usd;
    else {
      const same = others.find((one) => one.from === part.from);
      if (same) same.usd += part.usd;
      else others.push({ ...part });
    }
  }
  const coins = coinsFor(coin, coinUsd);
  return { native: units(cashUsd / nativeUsd, otherOf(coin.home, pool.sides).decimals) - kept, coin: coins, spare: (coin.held ?? 0n) - coins, swaps: plan.swaps, others };
}

/** What would go in, paid that way, as the pool stands now. `feeBps`: what selling
 *  another coin costs. */
export function foreseen(plan: PayPlan, pool: Pool, feeBps: (key: string) => number, kept: bigint): (PoolAdd & { pool: PoolSides }) | null {
  const ask = depositOf(plan, pool, kept);
  if (ask === null || pool.nativeUsd === null) return null;
  const sold = ask.others.reduce((sum, one) => sum + one.usd * (1 - feeBps(one.from) / 10_000), 0);
  return foresee(pool.sides, ask.native + units(sold / pool.nativeUsd, otherOf(pool.coin.home, pool.sides).decimals), ask.coin, ask.swaps);
}

/** What an amount of a pool's own SOL or ETH is in dollars, or of what stands there. */
export const nativeWorth = (pool: Pool, native: bigint) => plain(native, otherOf(pool.coin.home, pool.sides).decimals) * (pool.nativeUsd ?? 0);
