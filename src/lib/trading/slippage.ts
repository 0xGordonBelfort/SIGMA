// The ONE default slippage, for every chain Sigma trades on: Solana,
// Robinhood, Base, BNB, Ethereum, Hyperliquid and any chain added later
// (founder 2026-11-13). Every trade default reads it from here (trade preset
// P1, Quick Buy, cross-chain buys, the DEX rail, the same-chain sell route), so
// no chain can drift onto its own figure.
//
// MAX is the ceiling a client may request. Servers clamp to it. It sits above
// the default so a user can still raise slippage past 20% when they choose to.
// Liquidity provision (LiquiditySection) is not a trade and keeps its own
// tighter figure.

/** Default slippage tolerance, percent. */
export const DEFAULT_SLIPPAGE_PCT = 20;
/** The same default, in basis points. */
export const DEFAULT_SLIPPAGE_BPS = DEFAULT_SLIPPAGE_PCT * 100;
/** Largest slippage a client may request, percent. */
export const MAX_SLIPPAGE_PCT = 50;
/** The same ceiling, in basis points. */
export const MAX_SLIPPAGE_BPS = MAX_SLIPPAGE_PCT * 100;

/** A stored or typed slippage percent, made safe to trade with: a missing,
 *  non-finite, zero or negative value reads as the default, and anything above
 *  the ceiling reads as the ceiling. Both client stores (trade presets, Quick
 *  Buy) pass through this on read AND write, so no browser can carry a value
 *  the ceiling does not allow. */
export function clampSlippagePct(v: unknown): number {
  if (typeof v !== "number" || !Number.isFinite(v) || v <= 0) return DEFAULT_SLIPPAGE_PCT;
  return Math.min(MAX_SLIPPAGE_PCT, v);
}
