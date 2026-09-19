// Compact USD / percent formatters for the Portfolio surfaces (hero, KPI tiles,
// holding rows), so totals never drift apart. Mirrors lib/diamonds/format.
//
// Every one of these renders an unrepresentable amount as "—", never as a
// number. They previously produced "$NaN" (visibly broken, but only after it
// reached a user) — and the sibling formatSol produced a far worse "0.00",
// which looks like an answer. One rule, applied to all of them: if we do not
// know, we say so.

/** A type predicate, so every guard below also NARROWS — the compiler then
 *  enforces that no branch touches a value it has not proved renderable. */
function known(n: number | null | undefined): n is number {
  return n != null && Number.isFinite(n);
}

/** Whole-dollar total, e.g. "$48,210". */
export function formatUsd(n: number | null | undefined): string {
  if (!known(n)) return "—";
  return "$" + Math.round(n).toLocaleString("en-US");
}

/** Compact USD, e.g. "$1.84B" / "$1.2M" / "$610K" / "$84". One rule everywhere so
 *  KPI tiles and table cells never disagree (1 decimal under $100K, whole-K above).
 *
 *  The BILLIONS branch matters for coherence, not just polish: the canonical
 *  cue-card tokens sit above $1B ($WIF $1.84B, $BONK $1.82B), the cue cards and
 *  the live-room ticker already print "$1.8B" (LiveTopBar has its own formatter
 *  that does), and without this branch the Creator Dashboard's combined-mcap KPI
 *  and the callout composer rendered the same market cap as "$1840M". */
export function formatCompactUsd(n: number | null | undefined): string {
  if (!known(n)) return "—";
  if (n >= 1_000_000_000)
    return (
      "$" +
      (n / 1_000_000_000).toFixed(n >= 10_000_000_000 ? 1 : 2).replace(/\.?0+$/, "") +
      "B"
    );
  if (n >= 1_000_000)
    return "$" + (n / 1_000_000).toFixed(n >= 10_000_000 ? 1 : 2).replace(/\.?0+$/, "") + "M";
  if (n >= 1_000) return "$" + (n / 1_000).toFixed(n >= 100_000 ? 0 : 1).replace(/\.0$/, "") + "K";
  return "$" + Math.round(n).toLocaleString();
}

/** Two-decimal USD, e.g. "$48,210.34" — used for the headline net-worth figure. */
export function formatUsd2(n: number | null | undefined): string {
  if (!known(n)) return "—";
  return (
    "$" +
    n.toLocaleString("en-US", {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    })
  );
}

/** Signed percent, e.g. "+6.4%" / "-2.1%". */
export function formatPct(n: number | null | undefined): string {
  if (!known(n)) return "—";
  return (n >= 0 ? "+" : "") + n.toFixed(1) + "%";
}

/** Tailwind text colour for a signed delta (green up / rose down / muted flat). */
export function deltaColor(n: number | null | undefined): string {
  if (!known(n)) return "text-ink-400";
  if (n > 0) return "text-green-400";
  if (n < 0) return "text-rose-400";
  return "text-ink-400";
}
