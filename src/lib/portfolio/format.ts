// Compact USD / percent formatters for the Portfolio surfaces (hero, KPI tiles,
// holding rows), so totals never drift apart. Mirrors lib/diamonds/format.

/** Whole-dollar total, e.g. "$48,210". */
export function formatUsd(n: number): string {
  return "$" + Math.round(n).toLocaleString("en-US");
}

/** Compact USD, e.g. "$1.2M" / "$610K" / "$84". One rule everywhere so KPI tiles
 *  and table cells never disagree (1 decimal under $100K, whole-K above). */
export function formatCompactUsd(n: number): string {
  if (n >= 1_000_000)
    return "$" + (n / 1_000_000).toFixed(n >= 10_000_000 ? 1 : 2).replace(/\.?0+$/, "") + "M";
  if (n >= 1_000) return "$" + (n / 1_000).toFixed(n >= 100_000 ? 0 : 1).replace(/\.0$/, "") + "K";
  return "$" + Math.round(n).toLocaleString();
}

/** Two-decimal USD, e.g. "$48,210.34" — used for the headline net-worth figure. */
export function formatUsd2(n: number): string {
  return (
    "$" +
    n.toLocaleString("en-US", {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    })
  );
}

/** Signed percent, e.g. "+6.4%" / "-2.1%". */
export function formatPct(n: number): string {
  return (n >= 0 ? "+" : "") + n.toFixed(1) + "%";
}

/** Tailwind text colour for a signed delta (green up / rose down / muted flat). */
export function deltaColor(n: number): string {
  if (n > 0) return "text-green-400";
  if (n < 0) return "text-rose-400";
  return "text-ink-400";
}
