// TRADER CLUSTERS: where groups of traders entered a position, set their
// stops, or would be liquidated, drawn as tags on the chart's left edge with a
// dotted line across the plot at each one's price (TraderClusterLayer.tsx
// draws them; the Liquidations menu's first layer switches them). Pure, so
// the words and the figures can be checked on their own.
//
// The look is the perps mockup's (Rounds 8 and 11), which is Pump.fun's:
// "Entry · 13 traders · $1.1M" in blue, "SL · 3 traders · $370K" in red,
// "Liq · 6 traders · $420K" in orange, each colour at 60% for the tag's
// outline, 55% for the line and 90% for the words, on the card's own surface
// (founder, 2026-12-07: "colored labels on the chart's left margin showing
// entry points with trader count and notional size, and SL levels with count
// and size, matching Pump.fun's style").

export type TraderClusterKind = "entry" | "sl" | "liq";

export interface TraderCluster {
  kind: TraderClusterKind;
  /** The price the cluster sits at, on the chart's own price axis. */
  price: number;
  /** How many traders are in it. */
  traders: number;
  /** Their positions' notional, in US dollars. */
  usd: number;
}

/** What the chart is handed: the clusters, and whether they are the demo
 *  switch's sample (the menu's row says so) or read from a source. */
export interface ChartTraderClusters {
  clusters: readonly TraderCluster[];
  sample: boolean;
}

/** Each kind's colour, as the three numbers of an `rgba()`. Pump.fun's own,
 *  sampled from its page for the mockup's Round 11. */
export const TRADER_CLUSTER_RGB: Record<TraderClusterKind, string> = {
  entry: "44,182,247",
  sl: "255,41,73",
  liq: "252,134,54",
};

const WORD: Record<TraderClusterKind, string> = { entry: "Entry", sl: "SL", liq: "Liq" };

const trim = (n: number, digits: number) => n.toFixed(digits).replace(/\.0+$/, "");

/** A cluster's size as its tag prints it: $1.1M, $1M, $370K, $950. One
 *  decimal from a million up, whole thousands under it. */
export function traderClusterUsd(usd: number): string {
  if (!Number.isFinite(usd) || usd <= 0) return "$0";
  if (usd >= 999_950_000) return "$" + trim(usd / 1_000_000_000, 1) + "B";
  if (usd >= 999_500) return "$" + trim(usd / 1_000_000, 1) + "M";
  if (usd >= 1_000) return "$" + Math.round(usd / 1_000) + "K";
  return "$" + Math.round(usd);
}

/** The tag's words: "Entry · 13 traders · $1.1M". */
export function traderClusterLabel(c: TraderCluster): string {
  const n = Math.max(0, Math.round(c.traders));
  return WORD[c.kind] + " \u00b7 " + n.toLocaleString("en-US") + (n === 1 ? " trader" : " traders") + " \u00b7 " + traderClusterUsd(c.usd);
}

/** The clusters worth drawing: a real price, at least one trader, a size.
 *  Highest price first, which is top to bottom on the chart. */
export function drawnTraderClusters(list: readonly TraderCluster[] | null | undefined): TraderCluster[] {
  return (list ?? [])
    .filter(
      (c) =>
        (c.kind === "entry" || c.kind === "sl" || c.kind === "liq") &&
        Number.isFinite(c.price) &&
        c.price > 0 &&
        Number.isFinite(c.traders) &&
        c.traders >= 1 &&
        Number.isFinite(c.usd) &&
        c.usd > 0
    )
    .slice()
    .sort((a, b) => b.price - a.price);
}

/** A tag sits this far above its line, */
export const TRADER_TAG_RISE = 9;
/** and is this tall. */
export const TRADER_TAG_H = 17;

/** How far above its line the tag of a line at `y` sits: the full rise, less
 *  near the plot's top, so a tag is never cut by it. */
export function traderTagRise(y: number, scale = 1): number {
  return Math.min(TRADER_TAG_RISE * scale, Math.max(0, y));
}

/** The air kept between two tags. */
export const TRADER_TAG_GAP = 2;

/** Which clusters are drawn when some would lie on one another: placed at
 *  their `y`, the cluster with more traders (then the larger) keeps its
 *  place, and one whose tag would touch a tag already kept is left out, line
 *  and all, as a cluster off the plot is. Returned top to bottom. */
export function spacedTraderClusters<T extends { y: number; traders: number; usd: number }>(placed: readonly T[], scale = 1): T[] {
  const kept: T[] = [];
  const byWeight = placed.slice().sort((a, b) => b.traders - a.traders || b.usd - a.usd);
  // A tag and its air, at the factor the tags are drawn at.
  const apart = (TRADER_TAG_H + TRADER_TAG_GAP) * scale;
  for (const c of byWeight) {
    if (kept.every((k) => Math.abs(k.y - c.y) >= apart)) kept.push(c);
  }
  return kept.sort((a, b) => a.y - b.y);
}

/** Whether a line at `y` is on a plot `height` tall. A line off it is not
 *  drawn, and neither is its tag. */
export function traderClusterInView(y: number | null, height: number | null): y is number {
  if (y == null || !Number.isFinite(y) || y < 0) return false;
  return height == null || y <= height;
}
