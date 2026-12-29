// The least one trade may be, on every chain Sigma trades on. Founder, 2026-12-29:
// "I think we should have a 2$ trade limit like fomo."
//
// ALL OF A HOLDING CAN ALWAYS BE SOLD, however little it has come to be worth.
//
// It is a trade's: a perps trade keeps the exchange's own $10, the seed of a thesis
// market its $100 and a side of one its $1, a cash-out its $1.

export const TRADE_MIN_USD = 2;

/** Too little to trade. `all`: it is everything the seller has of it. */
export const tooLittle = (usd: number, all = false): boolean => usd < TRADE_MIN_USD && !all;
