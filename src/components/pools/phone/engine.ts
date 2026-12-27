// Who carries out what the pads and Swap ask for: the samples' own money
// (sampleEngine.ts), or the reader's wallet (RealEngine.tsx). And what the reader is
// told of it.

import type { TradeGate } from "@/components/token/phone/usePhoneTrade";
import { usdFull } from "@/components/token/phone/phoneTokenMath";
import { coinsFor, depositOf, nativeWorth, type PayPlan } from "./payWith";
import { Stopped, TooSmall, addToPool, slipped, takeFromPool, type Hands, type PoolStep } from "./poolMoney";
import type { SwapAsk, SwapEnd } from "./swapMoney";
import { HOMES, type Pool, type PoolCoin } from "./types";

export interface PoolOutcome {
  ok: boolean;
  message: string;
  /** It did not go in, and part of it had been swapped by then. */
  swapped?: boolean;
}

export interface PoolEngine {
  /** Dollars of SOL, or of ETH, there are to put in. Null while not known. */
  cashUsd: number | null;
  gate: (what: "add" | "out") => TradeGate | null;
  deposit: () => void;
  add: (plan: PayPlan, at: (step: PoolStep) => void) => Promise<PoolOutcome>;
  takeOut: (pct: number, at: (step: PoolStep) => void) => Promise<PoolOutcome>;
}

export interface SwapEngine {
  /** Dollars of SOL, or of ETH, there are to swap. Null while not known. */
  cashUsd: number | null;
  /** What stays behind of what one coin brings when it is swapped for another. */
  kept: bigint;
  gate: TradeGate | null;
  deposit: () => void;
  swap: (ask: SwapAsk) => Promise<SwapEnd>;
}

export const pairOf = (pool: Pool) => `${pool.coin.ticker} / ${HOMES[pool.coin.home].native}`;

export const STEP_WORDS: Record<PoolStep, string> = { swapping: "Swapping\u2026", adding: "Adding\u2026", taking: "Taking out\u2026" };

const TOO_SMALL = "Try a larger amount.";

/** Why it did not go through, in a few words. */
export function whyNot(e: unknown): string {
  if (e instanceof TooSmall) return TOO_SMALL;
  if (slipped(e)) return "The price kept moving. Try again.";
  const { code, message, programError } = (e ?? {}) as { code?: string; message?: string; programError?: { name?: string | null } | null };
  switch (programError?.name ?? code) {
    case "AMOUNT_TOO_SMALL":
    case "TRADE_TOO_SMALL":
    case "TradeTooSmall":
    case "ZeroAmount":
      return TOO_SMALL;
    case "Paused":
    case "PAUSED":
    case "DEX_PAUSED":
      return "It's paused right now.";
    case "SIGN_REJECTED":
    case "USER_REJECTED":
      return "It wasn't signed.";
    case "INSUFFICIENT_FUNDS":
      return "Keep a little back for the network fee.";
    // A coin's own rules on what may leave a wallet: they say it themselves.
    case "HardWall":
    case "PAPER_HANDS_ACK_REQUIRED":
    case "PAPER_HANDS_TAX_UNAFFORDABLE":
      return message ?? "";
  }
  return "Try again in a moment.";
}

/** What became of a deposit that did not go in. */
function stoppedWords({ sold, evened, why }: Stopped, ticker: string): string {
  if (evened === "bought") return `${ticker} was bought, but it didn't go into the pool. It's in your holdings: slide again to add it.`;
  if (evened === "sold") return `Part of your ${ticker} was swapped for cash, but it didn't go into the pool. Slide again to add it.`;
  const reason = whyNot(why);
  if (sold.length > 0) return `${sold.join(" and ")} ${sold.length > 1 ? "were" : "was"} swapped for cash, but it didn't go into the pool. ${reason}`;
  return `Nothing was added. ${reason}`;
}

/** `sell`: some of another coin of theirs, for SOL or ETH. */
export async function addBy(
  hands: Hands,
  { pool, coins, sell }: { pool: Pool; coins: readonly PoolCoin[]; sell: (coin: PoolCoin, amount: bigint) => Promise<string> },
  plan: PayPlan,
  at: (step: PoolStep) => void
): Promise<PoolOutcome> {
  const ask = depositOf(plan, pool);
  if (!ask) return { ok: false, message: "Nothing was added. Try again in a moment." };
  const others = ask.others.flatMap(({ from, usd }) => {
    const one = coins.find((coin) => coin.key === from);
    return one ? [{ ticker: one.ticker, sell: () => sell(one, coinsFor(one, usd)) }] : [];
  });
  try {
    const added = await addToPool({ ...ask, swaps: plan.swaps, others }, hands, at);
    return { ok: true, message: `Added ${usdFull(nativeWorth(pool, added.native) * 2)} to ${pairOf(pool)}` };
  } catch (e) {
    const stopped = e instanceof Stopped ? e : new Stopped([], null, e);
    return { ok: false, swapped: stopped.sold.length > 0 || stopped.evened !== null, message: stoppedWords(stopped, pool.coin.ticker) };
  }
}

export async function takeOutBy(hands: Hands, pool: Pool, pct: number, at: (step: PoolStep) => void): Promise<PoolOutcome> {
  try {
    const out = await takeFromPool(pct, hands, at);
    return { ok: true, message: `Took ${usdFull(nativeWorth(pool, out.native) * 2)} out of ${pairOf(pool)}` };
  } catch (e) {
    return { ok: false, message: `Nothing was taken out. ${whyNot(e)}` };
  }
}
