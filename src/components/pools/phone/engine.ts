// Who carries out what the pads and Swap ask for: the samples' own money
// (sampleEngine.ts), or the reader's wallet (RealEngine.tsx). And what the reader is
// told of it.

import type { TradeGate } from "@/components/token/phone/usePhoneTrade";
import { usdFull } from "@/components/token/phone/phoneTokenMath";
import { coinsFor, depositOf, nativeWorth, type PayPlan } from "./payWith";
import { Stopped, TOO_SMALL, TooSmall, addToPool, slipped, takeFromPool, type Hands, type InHand, type PoolStep } from "./poolMoney";
import type { SwapAsk, SwapEnd } from "./swapMoney";
import { otherOf, type Pool, type PoolCoin } from "./types";

export interface PoolOutcome {
  ok: boolean;
  message: string;
  /** It did not go in, and part of it had been swapped by then. */
  swapped?: boolean;
  /** What that left in hand: another try takes it from there. */
  inHand?: InHand | null;
}

export interface PoolEngine {
  /** Dollars of SOL, or of ETH, there are to put in. Null while not known. */
  cashUsd: number | null;
  /** What stays behind of what the coins sold for it bring. */
  kept: bigint;
  gate: (what: "add" | "out") => TradeGate | null;
  deposit: () => void;
  /** `inHand`: a try before this one stopped with it, and it goes in instead. */
  add: (plan: PayPlan, at: (step: PoolStep) => void, inHand: InHand | null) => Promise<PoolOutcome>;
  takeOut: (pct: number, at: (step: PoolStep) => void) => Promise<PoolOutcome>;
}

export interface SwapEngine {
  /** Dollars of SOL, or of ETH, there are to swap. Null while not known. */
  cashUsd: number | null;
  /** What is held of a stock, as its own Sell counts it. Null while not known. */
  heldUsd?: number | null;
  /** It is bought here, and never sold. */
  oneWay?: boolean;
  /** What stays behind of what one coin brings when it is swapped for another. */
  kept: bigint;
  gate: TradeGate | null;
  deposit: () => void;
  swap: (ask: SwapAsk) => Promise<SwapEnd>;
}

export const pairOf = (pool: Pool) => `${pool.coin.ticker} / ${otherOf(pool.coin.home, pool.sides).ticker}`;

export const STEP_WORDS: Record<PoolStep, string> = { swapping: "Swapping\u2026", adding: "Adding\u2026", taking: "Taking out\u2026" };

/** Why it did not go through, in a few words. `next`: what to do about it. */
export function whyNot(e: unknown, next = "Try again in a moment."): string {
  if (e instanceof TooSmall) return TOO_SMALL;
  if (slipped(e)) return `The price kept moving. ${next}`;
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
    case "INSUFFICIENT_FUNDS":
      return "Keep a little back for the network fee.";
    // Solana's own words for a wallet with next to nothing but coins in it.
    case "SEND_FAILED":
      if (/insufficient (funds for|lamports)/i.test(message ?? "")) return "There's too little cash for the network fee.";
      break;
    // A coin's own rules on what may leave a wallet: they say it themselves.
    case "HardWall":
    case "PAPER_HANDS_ACK_REQUIRED":
    case "PAPER_HANDS_TAX_UNAFFORDABLE":
      return message ?? "";
  }
  return next;
}

/** What became of a deposit that did not go in. */
function stoppedWords({ sold, evened }: Stopped, ticker: string, reason: string): string {
  const swapped = (what: string) => `${what}, but it didn't go into the pool. ${reason}`;
  if (evened === "bought") return swapped(`${ticker} was bought`);
  if (evened === "sold") return swapped(`Part of your ${ticker} was swapped for cash`);
  if (sold.length > 0) return swapped(`${sold.join(" and ")} ${sold.length > 1 ? "were" : "was"} swapped for cash`);
  return `Nothing was added. ${reason}`;
}

interface AddAsk {
  pool: Pool;
  coins: readonly PoolCoin[];
  /** Some of another coin of theirs, for SOL or ETH. */
  sell: (coin: PoolCoin, amount: bigint) => Promise<string>;
  kept: bigint;
  inHand: InHand | null;
}

export async function addBy(hands: Hands, { pool, coins, sell, kept, inHand }: AddAsk, plan: PayPlan, at: (step: PoolStep) => void): Promise<PoolOutcome> {
  const ask = inHand ? { ...inHand, others: [] } : depositOf(plan, pool, kept);
  if (!ask) return { ok: false, message: "Nothing was added. Try again in a moment." };
  const others = ask.others.flatMap(({ from, usd }) => {
    const one = coins.find((coin) => coin.key === from);
    return one ? [{ ticker: one.ticker, sell: () => sell(one, coinsFor(one, usd)) }] : [];
  });
  try {
    const added = await addToPool({ ...ask, others }, hands, at);
    return { ok: true, message: `Added ${usdFull(nativeWorth(pool, added.native) * 2)} to ${pairOf(pool)}` };
  } catch (e) {
    const stopped = e instanceof Stopped ? e : new Stopped([], null, null, e);
    const { sold, evened, has, why } = stopped;
    const swapped = sold.length > 0 || evened !== null;
    // With another coin still to sell, the next one is planned from the start.
    const goesOn = has !== null && (swapped || inHand !== null) && sold.length === others.length;
    return {
      ok: false,
      swapped,
      inHand: goesOn ? { ...has, spare: ask.spare, swaps: ask.swaps && evened === null } : null,
      message: stoppedWords(stopped, pool.coin.ticker, whyNot(why, goesOn ? "Slide again to add it." : undefined)),
    };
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
