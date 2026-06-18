// Compact SOL formatters for the Diamond Marketplace surfaces (card + hero), so
// totals and per-diamond prices never drift apart. Mirrors lib/streams/format.

/** Total ask, e.g. "0.42" / "7.60" / "36.0". 2 decimals under 100, 1 above. */
export function formatSol(n: number): string {
  return n >= 100 ? n.toFixed(1) : n.toFixed(2);
}
