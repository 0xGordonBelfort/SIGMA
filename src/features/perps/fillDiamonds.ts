// WHAT A PERPS FILL EARNS IN DIAMONDS — the rule, as arithmetic. Nothing is
// recorded here and nothing here is shown to anyone. This file is only the
// rate and the amount; who is credited, from when and exactly once is the
// ledger's rule (fillLedger.ts, which takes its rate from here).
//
// The founder, 2026-12-07: "Opening a long or short earns the same as closing
// it. No penalty for selling. Diamond amounts scale with notional dollar
// size, matching the meme token formula but with equal buy and sell rates."
// And 2026-12-11, locking it: "meme token buy rate equals the perps and stock
// buy-and-sell rate, equal per-dollar on both sides. Only meme token sells
// get the lighter rate."
//
// A STOCK TRADE has that rate by the same sentence, and nothing prices one
// yet. A market from the page's Stocks list is on a board somebody else
// deployed: its ticket is closed on the test network, and the ledger leaves
// such a row out (fillLedger.ts WHAT COUNTS: price × size there is not
// dollars). A tokenized stock bought in the docking station is not a perps
// fill at all, and no points term reads those buys. Which record a stock
// trade's diamonds come from is the founder's to say; when he has, it takes
// PERPS_FILL_DIAMONDS_PER_USD, not a number of its own.
//
// THE MEME FORMULA IT MATCHES (src/lib/points.ts): a buy earns
// floor(dollars × TRADE_DIAMONDS_PER_USD), 0.2 a dollar, one diamond per $5;
// a sell earns a quarter of that (SELL_DIAMONDS_PER_USD, 0.05 a dollar).
// A perps fill takes the BUY rate in every direction: buy or sell, opening
// or closing, long or short. The rate is that constant itself, never a copy
// of its number, so the two cannot drift apart.
//
// DOLLARS ARE NOTIONAL: price × size, the position's size and not the margin
// behind it. $100 of margin at 40× is a $4,000 fill.
//
// The function takes the dollars and nothing else on purpose. It is never
// handed a side or a direction, so it cannot treat one differently.
// fillDiamonds.check.ts proves that through the page's own fill events, and
// fillLedger.check.ts that the ledger's exact figures floor to the same.
import { TRADE_DIAMONDS_PER_USD } from "@/lib/points";

/** Diamonds per dollar of notional, for every perps fill. */
export const PERPS_FILL_DIAMONDS_PER_USD = TRADE_DIAMONDS_PER_USD;

/** The amount before flooring. For a total over several fills: add these and
 *  floor ONCE, as the points engine does over a wallet's meme trades (a sum
 *  of floors would drop up to a diamond per fill). No dollars, or a figure
 *  that is not a number, earns nothing. */
export function perpsFillDiamondsRaw(fill: { notionalUsd: number }): number {
  const usd = fill.notionalUsd;
  return Number.isFinite(usd) && usd > 0 ? usd * PERPS_FILL_DIAMONDS_PER_USD : 0;
}

/** What ONE fill earns: whole diamonds, floored, as the meme trade feed
 *  prints a trade's (a fill under $5 earns 0; that is the rate, not a
 *  rounding fault). */
export function perpsFillDiamonds(fill: { notionalUsd: number }): number {
  return Math.floor(perpsFillDiamondsRaw(fill));
}
