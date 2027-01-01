// A company's stock on Swap, for dollars and back: by the token page's own Buy and Sell
// of it (usePhoneTrade), with their price check, their receipt and their ends, told as a
// swap. What stands across from it is always cash.

import type { PhoneTrade, TradeOutcome } from "@/components/token/phone/usePhoneTrade";
import type { SwapEngine } from "./engine";
import { units, type PoolSides } from "./poolMath";
import type { SwapEnd } from "./swapMoney";
import { HOMES, type PoolCoin } from "./types";

/** More shares than any order could move the price of. */
const DEEP = 1e12;

/** What a stock trades on, for the sums that a coin's pool is worked out by: its market's
 *  price, in dollars (one of the other side costs one), whatever the size. What it really
 *  comes to is the order's own quote. Null without a price. */
export function stockSides({ home, priceUsd, feeBps }: Pick<PoolCoin, "home" | "priceUsd" | "feeBps">): PoolSides | null {
  if (priceUsd === null || !(priceUsd > 0)) return null;
  const { decimals, coinDecimals } = HOMES[home];
  return { native: units(priceUsd * DEEP, decimals), coin: units(DEEP, coinDecimals), shares: 0n, feeBps };
}

function endOf(coin: PoolCoin, outcome: TradeOutcome): SwapEnd {
  if (outcome.status === "done") return { ok: true, coin, done: outcome.done };
  // The slide did something else first, and that is on screen.
  if (outcome.status === "handled") return { ok: false, message: "" };
  return { ok: false, message: outcome.message, sent: outcome.status === "pending" || outcome.mayHaveSent };
}

/** `buys`: the stock for cash, or cash for the stock. */
export function stockSwap(coin: PoolCoin, trade: Pick<PhoneTrade, "availableUsd" | "heldUsd" | "buyOnly" | "gate" | "deposit" | "buy" | "sell">, buys: boolean): SwapEngine {
  return {
    cashUsd: trade.availableUsd,
    heldUsd: trade.heldUsd,
    kept: 0n,
    oneWay: trade.buyOnly,
    gate: trade.gate(buys ? "buy" : "sell"),
    deposit: trade.deposit,
    swap: async ({ from, usd, share }) => endOf(coin, await (from === null ? trade.buy(usd) : trade.sell(share ? { pct: share } : { usd }))),
  };
}
