// SAMPLE TRADER CLUSTERS for the perps chart's left-edge tags, shown ONLY
// while the viewer's demo switch is on (useDemoMode; never the build flag).
// There is no source in the app for where other traders entered, set their
// stops or would be liquidated (the same gap as the Holders tab's, see
// holdersDemo.ts), so with the switch off the chart draws none and the
// Liquidations menu's Trader clusters row cannot be pressed.
// The figures are made up for this file: the perps mockup's own four tags are
// Pump.fun's, read off a screenshot, and are deliberately not here. Each one
// sits a fixed share of the price away from the price the market had when it
// came on screen, so the sample reads plausibly on any market and stays put
// while the price moves, as a real level does. The menu's row is marked
// "Demo data" while these are what is drawn.
// `demo` is REQUIRED, as on every fixture library (scripts/verify-demo-gate):
// a caller that forgets the switch is a compile error, and with it off this
// returns nothing.
import type { TraderCluster, TraderClusterKind } from "@/features/max-ai/standalone/traderClusters";

/** Each sample cluster: what it is, how far from the anchor price it sits
 *  (as a fraction: entries either side of the price, the longs' stops under
 *  it and their liquidations under those), how many traders and how much. */
const ROWS: readonly { kind: TraderClusterKind; off: number; traders: number; usd: number }[] = [
  { kind: "entry", off: 0.0168, traders: 12, usd: 1_300_000 },
  { kind: "entry", off: -0.0083, traders: 58, usd: 940_000 },
  { kind: "sl", off: -0.0229, traders: 4, usd: 310_000 },
  { kind: "liq", off: -0.0395, traders: 7, usd: 460_000 },
];

/** A price to five significant figures, as a level is quoted. */
function fiveFigures(price: number): number {
  if (!(price > 0)) return price;
  const scale = Math.pow(10, 4 - Math.floor(Math.log10(price)));
  return Math.round(price * scale) / scale;
}

/** The chart's sample trader clusters around `anchorPx`. Nothing with the
 *  switch off, or without a price. */
export function demoTraderClusters(demo: boolean, anchorPx: number | null): TraderCluster[] {
  if (!demo || anchorPx == null || !(anchorPx > 0)) return [];
  return ROWS.map((r) => ({ kind: r.kind, price: fiveFigures(anchorPx * (1 + r.off)), traders: r.traders, usd: r.usd }));
}
