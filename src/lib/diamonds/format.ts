// Compact SOL formatters for the Diamond Marketplace surfaces (card + hero), so
// totals and per-diamond prices never drift apart. Mirrors lib/streams/format.

/** Total ask, e.g. "0.42" / "7.60" / "36.0". 2 decimals under 100, 1 above. */
export function formatSol(n: number): string {
  return n >= 100 ? n.toFixed(1) : n.toFixed(2);
}

/** Marketplace take rate: the platform keeps 10% of each sale; the seller nets 90%. */
export const PLATFORM_FEE_PCT = 0.1;

/** The platform's cut of a sale, in SOL. */
export function platformFee(priceSol: number): number {
  return priceSol * PLATFORM_FEE_PCT;
}

/** What the seller receives after the platform fee, in SOL. */
export function sellerProceeds(priceSol: number): number {
  return priceSol - platformFee(priceSol);
}
