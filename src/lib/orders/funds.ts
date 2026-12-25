// Spot orders: is the money for an order there, and is there anything for it to
// sell? Asked as it is placed, off one reading of its owner's wallet (ports.ts
// `Purse`). Pure: no clock and no network. funds.check.ts runs every branch.
//
// NOTHING IS LOCKED. A wallet is its owner's: what an order was placed on can be
// spent by hand, or sent away, a minute later. So "set aside" is a count and not
// a hold. One dollar is not promised to two orders that wait, nor one token to
// two plans: an order that would do either is refused. (Two that are placed in
// the same instant, from two devices, can both pass: neither is on record yet
// as the other's wallet is read.) Whether it is all still there is asked again
// when the order is filled.

import { MONEY_SLACK } from "./constants";
import { FUNDS_COPY, refusal } from "./copy";
import { leftNothing } from "./exits";
import type { Purse } from "./ports";
import type { OrderRecord, OrderRefusal } from "./types";

/** Under a hundredth of a cent, two sums of dollars are the same. */
const SAME = 1e-4;

/** What an order's own dollars may fall short by. A launch is paid for in a coin,
 *  whose rate the page and the server each read for themselves; a stock in
 *  dollars, to the cent. (It cannot be told from here whether a wallet that is
 *  short by less than this has the fee: an order for all there is can pass
 *  without. The page has the one figure that its own ticket goes by, keeps the
 *  fee back from it, and is the one to say so.) */
const give = (order: Pick<OrderRecord, "assetKind" | "sizeUsd">): number => (order.assetKind === "launch" ? (order.sizeUsd ?? 0) * MONEY_SLACK : 0);

type Bought = Pick<OrderRecord, "chain" | "sizeUsd">;

/** Why this buy cannot be paid for, or null. `waiting`: the other limit buys
 *  that the same money is to pay for, each at what it takes itself. */
export function cannotPay(purse: Purse, order: Bought & Pick<OrderRecord, "assetKind">, waiting: readonly Bought[]): OrderRefusal | null {
  const cost = (o: Bought) => purse.cost(o.sizeUsd ?? 0, o.chain);
  const needs = cost(order) + purse.keep;
  const others = waiting.reduce((sum, o) => sum + cost(o), 0);
  const there = purse.usd + give(order) + SAME;
  if (there >= needs + others) return null;
  const alone = there >= needs;
  return refusal("NOT_ENOUGH_FUNDS", { message: alone ? FUNDS_COPY.beside(others, needs, purse.usd) : FUNDS_COPY.short(needs, purse.usd) });
}

/** Of the tokens a wallet holds, those that no other plan is to sell (`aside`,
 *  exits.ts `setAside`). What is left over by rounding is none. */
export function ownTokens(held: number, aside: number): number {
  const own = held - aside;
  return own > 0 && !leftNothing(own / held) ? own : 0;
}

/** Why there is nothing here for this sell to sell, or null. */
export function cannotSell(purse: Purse, order: Pick<OrderRecord, "assetKind" | "sizeUsd" | "levelUsd">, aside: number): OrderRefusal | null {
  const held = purse.tokens ?? 0;
  if (!(held > 0)) return refusal("NOTHING_TO_SELL");
  const own = ownTokens(held, aside);
  if (own === 0) return refusal("NOTHING_TO_SELL", { message: FUNDS_COPY.allPlanned });
  const worth = own * order.levelUsd;
  if (order.sizeUsd !== null && worth + give(order) + SAME < order.sizeUsd) {
    return refusal("NOT_ENOUGH_FUNDS", { message: FUNDS_COPY.lessThanAsked(worth, own < held) });
  }
  return purse.usd < purse.keep ? refusal("NOT_ENOUGH_FUNDS", { message: FUNDS_COPY.noFee }) : null;
}
