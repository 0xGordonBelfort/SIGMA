// The samples' own money: what an add, a take-out or a swap does with it, by the very
// steps and sums a real one takes (poolMoney.ts, swapMoney.ts), in memory. A practice run
// takes the same for every coin.

import { openFundingSheet } from "@/components/wallet/fundingSheet";
import { addBy, takeOutBy, type PoolEngine, type SwapEngine } from "./engine";
import { nativeWorth } from "./payWith";
import { plain, units, type PoolSides } from "./poolMath";
import { pause } from "./poolMoney";
import { pretendPool, pretendTrades, type Pretend } from "./pretendPool";
import { coinOf, swapBy } from "./swapMoney";
import { HOMES, type Pool, type PoolCoin } from "./types";

/** What has been moved: everything else is as it was. */
export interface PracticeMoney {
  cashUsd: number;
  held: Readonly<Record<string, bigint>>;
  pools: Readonly<Record<string, { sides: PoolSides; mine: bigint | null }>>;
}

export interface SampleMoney {
  cashUsd: number;
  held: PracticeMoney["held"];
  move: (to: (was: PracticeMoney) => PracticeMoney) => void;
}

/** How long each step takes, so its words are seen. */
const moment = () => pause(700);

/** What it did to the wallet and the pools, kept for the rest of the run. */
function keep(move: SampleMoney["move"], did: { cashUsd: number; coins: Iterable<readonly [PoolCoin, bigint]>; pools: PracticeMoney["pools"] }) {
  move((was) => {
    const held = { ...was.held };
    for (const [coin, moved] of did.coins) {
      const left = (held[coin.key] ?? coin.held ?? 0n) + moved;
      held[coin.key] = left > 0n ? left : 0n;
    }
    return { cashUsd: Math.max(0, was.cashUsd + did.cashUsd), held, pools: { ...was.pools, ...did.pools } };
  });
}

export function sampleEngine(pool: Pool, coins: readonly PoolCoin[], { cashUsd, move }: SampleMoney): PoolEngine {
  const { coin } = pool;
  const { decimals } = HOMES[coin.home];
  const ended = ({ now }: Pretend, sold: readonly (readonly [PoolCoin, bigint])[] = []) =>
    keep(move, { cashUsd: nativeWorth(pool, now.native), coins: [[coin, now.coin], ...sold], pools: { [coin.key]: { sides: now.pool, mine: now.mine } } });
  return {
    cashUsd,
    kept: 0n,
    gate: () => null,
    deposit: () => openFundingSheet(),
    add: async (plan, at, inHand) => {
      const hands = pretendPool(pool.sides, pool.mine ?? 0n, moment);
      const sold: (readonly [PoolCoin, bigint])[] = [];
      const sell = async (one: PoolCoin, amount: bigint) => {
        await moment();
        sold.push([one, -amount]);
        const usd = plain(amount, HOMES[one.home].coinDecimals) * (one.priceUsd ?? 0) * (1 - one.feeBps / 10_000);
        return hands.record({ native: units(usd / (pool.nativeUsd ?? Infinity), decimals), coin: 0n });
      };
      const end = await addBy(hands, { pool, coins, sell, kept: 0n, inHand }, plan, at);
      ended(hands, sold);
      return end;
    },
    takeOut: async (pct, at) => {
      const hands = pretendPool(pool.sides, pool.mine ?? 0n, moment);
      const end = await takeOutBy(hands, pool, pct, at);
      ended(hands);
      return end;
    },
  };
}

/** `on`: what a coin trades on, as it stands. */
export function sampleSwap({ cashUsd, move }: SampleMoney, pools: readonly Pool[], on: (coin: PoolCoin) => PoolSides | null): SwapEngine {
  return {
    cashUsd,
    kept: 0n,
    gate: null,
    deposit: () => openFundingSheet(),
    swap: async (ask) => {
      const { decimals } = HOMES[coinOf(ask).home];
      const trades = pretendTrades(on, units(cashUsd / ask.nativeUsd, decimals), 0n, moment);
      const end = await swapBy(trades, ask);
      const { native, coins, sides } = trades.now;
      const traded = pools.flatMap((one) => {
        const to = sides.get(one.coin.key);
        return to ? [[one.coin.key, { sides: to, mine: one.mine }] as const] : [];
      });
      keep(move, { cashUsd: plain(native, decimals) * ask.nativeUsd, coins, pools: Object.fromEntries(traded) });
      return end;
    },
  };
}
