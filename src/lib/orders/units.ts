// Spot orders: base units, and so many of something. Pure.

/** So many of something, in its base units, exactly. `up`: what is left over
 *  counts as one more. */
export function baseUnits(amount: number, decimals: number, up = false): bigint {
  if (!Number.isFinite(amount) || amount <= 0) return 0n;
  // (Its shortest figures that are still the same number: 1.1 is 1.1.)
  const [figures, power] = amount.toExponential().split("e");
  const digits = BigInt(figures.replace(".", ""));
  const shift = Number(power) - Math.max(0, figures.length - 2) + decimals;
  if (shift >= 0) return digits * 10n ** BigInt(shift);
  const by = 10n ** BigInt(-shift);
  return (digits + (up ? by - 1n : 0n)) / by;
}

/** Base units, as so many of it. */
export const inWhole = (units: bigint, decimals: number): number => Number(units) / 10 ** decimals;

/** The decimal places of a chain's own coin, where launches are: SOL's, and ETH's. */
export const coinDecimals = (chain: string): number => (chain === "solana" ? 9 : 18);
