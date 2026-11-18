// Hyperliquid price and size rules for perps:
//   • a price has at most 5 significant figures AND at most (6 − szDecimals)
//     decimal places (integer prices are always allowed);
//   • a size has at most szDecimals decimal places.
// An order that breaks either rule is rejected, so the ticket shows the
// rounded values before anything is signed.

const MAX_PERP_DECIMALS = 6;

export function roundPrice(price: number, szDecimals: number): number {
  if (!Number.isFinite(price) || price <= 0) return NaN;
  const maxDecimals = Math.max(0, MAX_PERP_DECIMALS - szDecimals);
  // 5 significant figures…
  const magnitude = Math.floor(Math.log10(price));
  const sigDecimals = Math.max(0, 4 - magnitude);
  // …but never more decimals than the asset allows.
  const decimals = Math.min(sigDecimals, maxDecimals);
  if (magnitude >= 5) return Math.round(price); // integers are always valid
  return Number(price.toFixed(decimals));
}

/** Sizes round DOWN so a ticket never asks for more than the user typed. */
export function roundSize(size: number, szDecimals: number): number {
  if (!Number.isFinite(size) || size <= 0) return NaN;
  const f = 10 ** szDecimals;
  return Math.floor(size * f + 1e-9) / f;
}
