// What the exchange or the engine says when it doesn't do something, as one of our own few
// reasons. Pure: the device reads a refusal with it, and the server what became of an order.
//
// Nobody is ever shown the exchange's own words: they name things a person here has never
// heard of. words.ts has the sentence for each.

import type { Not } from "./types";

/** The same number was used before: whatever it was sent with is there already. That is no
 *  refusal of an order, it says that the first try arrived. */
export const saysRepeat = (said: string): boolean => /\bnonce\b/i.test(said);

const SAID: readonly (readonly [RegExp, Not])[] = [
  [/insufficient (margin|balance|spot)|not enough margin|must deposit/i, "money"],
  [/minimum value|below this market's minimum|too small|tick size|divisible/i, "small"],
  [/could not immediately match|no liquidity|close is resting/i, "nobody"],
  [/from (the )?oracle|reference price/i, "price"],
  // Before the next one: a level's own refusal can name the position as well.
  [/take profit|stop loss|tp\/sl/i, "level"],
  [/no open position|reduce only|reduce-only|never placed|already canceled/i, "gone"],
  [/open interest|margin tier|max(imum)? position/i, "full"],
  [/does not exist|api wallet|\bagent\b/i, "key"],
];

/** A refusal in the exchange's own words, or the engine's. */
export const reasonIn = (said: string): Not => SAID.find(([is]) => is.test(said))?.[1] ?? "refused";

/** What an order's own record says when nothing of it was traded. */
const ENDED: Readonly<Record<string, Not>> = {
  marginCanceled: "money",
  perpMarginRejected: "money",
  insufficientSpotBalanceRejected: "money",
  minTradeNtlRejected: "small",
  tickRejected: "small",
  iocCancelRejected: "nobody",
  marketOrderNoLiquidityRejected: "nobody",
  selfTradeCanceled: "nobody",
  oracleRejected: "price",
  tooAggressiveAtOpenInterestCapRejected: "price",
  badTriggerPxRejected: "level",
  reduceOnlyCanceled: "gone",
  reduceOnlyRejected: "gone",
  liquidatedCanceled: "gone",
  delistedCanceled: "gone",
  openInterestCapCanceled: "full",
  positionIncreaseAtOpenInterestCapRejected: "full",
  positionFlipAtOpenInterestCapRejected: "full",
  openInterestIncreaseRejected: "full",
  perpMaxPositionRejected: "full",
};
export const reasonOf = (status: string): Not => ENDED[status] ?? "refused";
