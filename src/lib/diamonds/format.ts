// Compact SOL formatters for the Diamond Marketplace surfaces (card + hero), so
// totals and per-diamond prices never drift apart. Mirrors lib/streams/format.

/**
 * Total ask, e.g. "0.42" / "7.60" / "36.0". 2 decimals under 100, 1 above.
 *
 * ── SMALL-AMOUNT PRECISION (fixed 2026-08-13) ───────────────────────────────
 * Flat 2dp made the Buy modal's own breakdown contradict itself at real board
 * prices. On a 0.04 SOL listing the 10% fee is 0.004 and the seller's cut is
 * 0.036, so the rows printed "You pay 0.04 / Seller receives 0.04 / Platform
 * fee (10%) 0.00" — a fee labelled 10% rendering as zero, and proceeds equal
 * to the whole ask, on the last screen before an irreversible purchase. The
 * on-chain math (platformFee / sellerProceeds below, and the program itself)
 * was always right; only the display rounded it away. Same rounding hit
 * DiamondListOnchainForm's "You receive … after the 10% fee".
 *
 * So: values whose 2dp form is EXACT are byte-identical to before (every
 * whole-cent ask, floor, volume and balance — "0.04", "0.01", "7.60"), and
 * amounts at or above 0.1 SOL are byte-identical to before too, which keeps
 * multi-decimal wallet balances at the compact 2dp this formatter exists for
 * ("1.234567891" still reads "1.23"). Only a sub-0.1 amount that 2dp would
 * misreport — precisely the fee/proceeds case — grows extra decimals, capped
 * at 6 (below a lamport of a lamport nothing meaningful is lost) with trailing
 * zeros trimmed back to the usual 2dp minimum.
 */
export function formatSol(n: number | null | undefined): string {
  // ── AN UNKNOWN AMOUNT IS NOT ZERO ──
  // This used to return "0.00" here, which is the single most dangerous string
  // this function could produce: it is a PLAUSIBLE number, so a balance nobody
  // managed to read rendered as a confident "0.00 SOL" and the user concluded
  // their money was gone. That is the exact failure the Portfolio's KPI tile
  // documents at PortfolioView.tsx and that this codebase has paid for more
  // than once.
  //
  // The parameter accepts null/undefined on purpose. It used to be `number`,
  // so every caller holding a nullable balance reached for a `!` assertion —
  // which silences the compiler and passes null through at runtime anyway. Now
  // the honest value is representable and the honest output is "—".
  if (n == null || !Number.isFinite(n)) return "—";
  if (n >= 100) return n.toFixed(1);
  const two = n.toFixed(2);
  // 2dp represents this amount exactly → the historical string, unchanged.
  if (Number(two) === n) return two;
  // Above 0.1 SOL, 2dp is still a fair compact reading of the amount.
  if (Math.abs(n) >= 0.1) return two;
  // Sub-0.1: keep enough decimals that a real amount never reads as 0.00.
  // toFixed(6) also absorbs the float noise (0.04 * 0.1 = 0.004000000000000001).
  return n.toFixed(6).replace(/(\.\d\d\d*?)0+$/, "$1");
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
