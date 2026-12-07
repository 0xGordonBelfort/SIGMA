"use client";
// THE TRADER CLUSTERS ON THE CHART (traderClusters.ts says what they are and
// whose look this is): for each cluster a dotted line across the plot at its
// price, and a tag on the plot's left edge that names it, "Entry · 13 traders
// · $1.1M". The perps mockup's `.cluster` markers, px for px: the tag is 8px
// in from the plot's left edge and 17px tall, 9px above its line, on the
// card's own surface so the candles do not show through it.
//
// It knows nothing about the chart library: every coordinate comes from the
// ChartAdapter, read again on every pan, zoom and resize. The layer is the
// plot and nothing but the plot (the price axis and the time axis are outside
// it), so a line stops at the axis and a cluster whose price is out of view
// is not drawn at all. It takes no pointer: the chart under it is what the
// reader drags.
import { useEffect, useReducer } from "react";
import type { ChartAdapter } from "../types";
import {
  drawnTraderClusters,
  spacedTraderClusters,
  TRADER_CLUSTER_RGB,
  TRADER_TAG_H,
  traderClusterInView,
  traderClusterLabel,
  traderTagRise,
  type TraderCluster,
} from "./traderClusters";

export function TraderClusterLayer({
  adapter,
  clusters,
  scale = 1,
}: {
  adapter: ChartAdapter | null;
  clusters: readonly TraderCluster[];
  /** The factor the caller's page is drawn at (Perps: pageScale.ts; 1 = as
   *  designed). The tags are drawn at it: their type, their 17px, the 8px
   *  they sit in from the plot's edge and the 9px over their line. The lines
   *  are where the chart puts their prices, whatever the factor. */
  scale?: number;
}) {
  const [, bump] = useReducer((x: number) => x + 1, 0);

  useEffect(() => {
    if (!adapter) return;
    bump();
    // Charts lay out on the next frame (a fit-to-content right after new data
    // has no coordinates yet), so read again once they have.
    let raf2 = 0;
    const raf1 = requestAnimationFrame(() => {
      bump();
      raf2 = requestAnimationFrame(bump);
    });
    // The adapter reports on every crosshair move too: at most one read a frame.
    let raf = 0;
    const off = adapter.subscribe(() => {
      if (raf === 0)
        raf = requestAnimationFrame(() => {
          raf = 0;
          bump();
        });
    });
    return () => {
      cancelAnimationFrame(raf1);
      cancelAnimationFrame(raf2);
      if (raf !== 0) cancelAnimationFrame(raf);
      off();
    };
  }, [adapter, clusters]);

  if (!adapter) return null;
  const drawn = drawnTraderClusters(clusters);
  if (drawn.length === 0) return null;
  const width = adapter.plotWidth?.() ?? null;
  const height = adapter.plotHeight?.() ?? null;
  // Where each one falls on the plot; those off it, and those whose tag
  // would lie on a larger cluster's, are not drawn.
  const placed: (TraderCluster & { y: number })[] = [];
  for (const c of drawn) {
    const y = adapter.priceToY(c.price);
    if (traderClusterInView(y, height)) placed.push({ ...c, y });
  }
  const shown = spacedTraderClusters(placed, scale);
  if (shown.length === 0) return null;

  return (
    <div
      role="group"
      aria-label="Trader clusters"
      data-trader-clusters
      className="pointer-events-none absolute left-0 top-0 z-[4] overflow-hidden"
      style={{ width: width ?? "100%", height: height ?? "100%" }}
    >
      {shown.map((c) => {
        const y = c.y;
        const rgb = TRADER_CLUSTER_RGB[c.kind];
        return (
          <div
            key={`${c.kind}:${c.price}`}
            data-trader-cluster={c.kind}
            className="absolute inset-x-0 h-0 border-t border-dotted"
            style={{ top: Math.round(y), borderColor: `rgba(${rgb},0.55)` }}
          >
            <span
              className="absolute left-2 box-border whitespace-nowrap rounded-[4px] border bg-[#151815] px-1.5 text-[10px] font-bold leading-[15px] tabular-nums"
              // `zoom`: the tag at the page's factor, its own offsets
              // included (so the rise, worked out in the plot's pixels, is
              // handed over in the tag's).
              style={{
                zoom: scale,
                top: -traderTagRise(y, scale) / scale,
                height: TRADER_TAG_H,
                borderColor: `rgba(${rgb},0.6)`,
                color: `rgba(${rgb},0.9)`,
              }}
            >
              {traderClusterLabel(c)}
            </span>
          </div>
        );
      })}
    </div>
  );
}
