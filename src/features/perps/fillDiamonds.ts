// WHAT A PERPS FILL EARNS IN DIAMONDS — the rule, as arithmetic. Nothing is
// recorded here and nothing here is shown to anyone: who is credited, with
// what cap and on which network is the founder's decision and a ledger's
// job. This file is only the amount.
//
// The founder, 2026-12-07: "Opening a long or short earns the same as closing
// it. No penalty for selling. Diamond amounts scale with notional dollar
// size, matching the meme token formula but with equal buy and sell rates."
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
// fillDiamonds.check.ts proves that through the page's own fill events.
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
