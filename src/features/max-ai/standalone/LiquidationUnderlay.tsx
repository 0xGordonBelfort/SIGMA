"use client";
// The Liquidations chart tool: the liquidation clusters as faint horizontal
// bands UNDER the candles, each across its cluster's price range and the whole
// width of the plot. Green where longs would be liquidated, rose where shorts
// would.
//
// It is a DOM layer that MaxChart lays BEFORE the chart's canvases in the price
// pane, inside a box MaxChart keeps at the plot's size. The chart's background
// is transparent, so everything the chart paints — grid, candles, lines, the
// volume band — and every layer above the chart is drawn over these bands, and
// the price axis and time axis are never covered. Being under the canvases it
// can take no pointer input either way; pointer-events is off as well, so that
// stays true wherever the layer is mounted.
//
// This file must never: invent a band (it draws the clusters it is handed, and
// with none it draws nothing), draw a cluster price has already swept (a band
// across the whole chart says the level is still waiting), print anything, hold
// a position in React state (the bands are re-measured in frames that run only
// while the price scale may be moving), or compute a cluster itself
// (core/liquidationHeat.ts and the liquidation source do that).
import { useEffect, useMemo, useRef } from "react";
import type { ChartAdapter } from "../types";
import type { HeatCluster } from "../core/analysisTypes";

/** What the chart is given to draw: the shared liquidation read's clusters
 *  (null while it is loading or unavailable) and whether they are Sigma's own
 *  model, which is what the menu's "(est.)" says. */
export interface ChartLiquidations {
  clusters: readonly HeatCluster[] | null;
  estimated: boolean;
}

const LONG = "#4ade80";
const SHORT = "#fb7185";
/** Faintest and strongest band. Low enough that a candle over the strongest
 *  band still reads as its own colour. */
const MIN_OPACITY = 0.05;
const MAX_OPACITY = 0.18;
/** A cluster narrower than this on screen is still drawn this thick, centred
 *  on it, or a zoomed-out chart would lose it between two pixel rows. */
const MIN_BAND_PX = 3;

export interface LiquidationBand {
  id: string;
  side: "long" | "short";
  low: number;
  high: number;
  /** MIN_OPACITY for the smallest standing cluster to MAX_OPACITY for the
   *  largest, linear in the cluster's size. */
  opacity: number;
}

const finite = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);

/** The clusters worth a band. An outside source's clusters arrive as JSON, so
 *  the shape is checked here rather than trusted: one bad row is dropped, it
 *  does not take the layer down. */
export function liquidationBands(clusters: readonly HeatCluster[] | null | undefined): LiquidationBand[] {
  const kept = (clusters ?? []).filter(
    (c) =>
      c != null &&
      (c.side === "long" || c.side === "short") &&
      c.standing === true &&
      finite(c.low) &&
      finite(c.high) &&
      finite(c.usd) &&
      c.usd > 0 &&
      c.low > 0 &&
      c.high >= c.low
  );
  if (kept.length === 0) return [];
  let min = Infinity;
  let max = -Infinity;
  for (const c of kept) {
    min = Math.min(min, c.usd);
    max = Math.max(max, c.usd);
  }
  const span = max - min;
  return kept.map((c, i) => ({
    // The index keeps two rows with one id (possible in outside data) apart.
    id: `${c.side}:${i}:${c.low}:${c.high}`,
    side: c.side,
    low: c.low,
    high: c.high,
    // One cluster, or all the same size: none is "smaller", so none is faint.
    opacity: span > 0 ? MIN_OPACITY + ((c.usd - min) / span) * (MAX_OPACITY - MIN_OPACITY) : MAX_OPACITY,
  }));
}

export function LiquidationUnderlay({
  adapter,
  clusters,
}: {
  adapter: ChartAdapter | null;
  clusters: readonly HeatCluster[] | null;
}) {
  const bands = useMemo(() => liquidationBands(clusters), [clusters]);
  const boxRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const box = boxRef.current;
    if (!adapter || !box || bands.length === 0) return;
    let raf = 0;
    let dirty = true;
    let probe = "";
    const place = () => {
      const height = box.clientHeight;
      for (let i = 0; i < bands.length; i += 1) {
        const el = box.children[i] as HTMLElement | undefined;
        if (!el) continue;
        const a = adapter.priceToY(bands[i].high);
        const b = adapter.priceToY(bands[i].low);
        // No scale yet (no candles on the series): nothing can be placed.
        if (a == null || b == null) {
          el.style.display = "none";
          continue;
        }
        let top = Math.round(Math.min(a, b));
        let h = Math.round(Math.max(a, b)) - top;
        if (h < MIN_BAND_PX) {
          top = Math.round((a + b) / 2 - MIN_BAND_PX / 2);
          h = MIN_BAND_PX;
        }
        // Outside the visible prices: not painted at all.
        if (top + h <= 0 || top >= height) {
          el.style.display = "none";
          continue;
        }
        el.style.display = "block";
        el.style.top = `${top}px`;
        el.style.height = `${h}px`;
      }
    };
    // Frames run only while something may be moving the price scale, and stop
    // once it has sat still for two of them (the chart lays out on the frame
    // after an event, hence two). The chart's notifications start them; so do
    // a pointer held on the pane and a wheel over it, because a drag or a
    // wheel on the PRICE AXIS rescales y and reports to nobody (the crosshair
    // does not move out there) and the bands were seen to stay behind until
    // the pointer came back onto the plot. Two prices fix the whole scale, so
    // two reads say whether anything moved. Idle costs nothing.
    const first = bands[0];
    const SETTLED = 2;
    /** After a release or a wheel: the axis's double-click reset lands after
     *  the release, and a wheel reports no end. */
    const TAIL_MS = 300;
    let held = false;
    let until = 0;
    let quiet = 0;
    const frame = () => {
      raf = 0;
      const mark = `${adapter.priceToY(first.high)}:${adapter.priceToY(first.low)}:${box.clientHeight}`;
      if (dirty || mark !== probe) {
        dirty = false;
        probe = mark;
        quiet = 0;
        place();
      } else quiet += 1;
      if (held || quiet < SETTLED || performance.now() < until) raf = requestAnimationFrame(frame);
    };
    const wake = () => {
      quiet = 0;
      if (raf === 0) raf = requestAnimationFrame(frame);
    };
    const off = adapter.subscribe(() => {
      dirty = true;
      wake();
    });
    // The price pane: this layer's box sits in MaxChart's plot-sized box, which
    // sits in the pane beside the chart, so the chart's pointer events pass
    // through it on their way up.
    const pane = box.parentElement?.parentElement ?? null;
    const down = () => {
      held = true;
      wake();
    };
    // On the window: a drag of the axis may be let go anywhere.
    const up = () => {
      if (!held) return;
      held = false;
      until = performance.now() + TAIL_MS;
      wake();
    };
    const wheel = () => {
      until = performance.now() + TAIL_MS;
      wake();
    };
    pane?.addEventListener("pointerdown", down, { passive: true });
    pane?.addEventListener("wheel", wheel, { passive: true });
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", up);
    wake();
    return () => {
      off();
      pane?.removeEventListener("pointerdown", down);
      pane?.removeEventListener("wheel", wheel);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", up);
      cancelAnimationFrame(raf);
    };
  }, [adapter, bands]);

  return (
    <div ref={boxRef} aria-hidden data-liquidation-underlay className="pointer-events-none absolute inset-0">
      {bands.map((b) => (
        <div
          key={b.id}
          data-liquidation-band={b.side}
          className="absolute inset-x-0"
          // Hidden until the first measure, so a band never flashes at the top.
          style={{ display: "none", backgroundColor: b.side === "long" ? LONG : SHORT, opacity: b.opacity }}
        />
      ))}
    </div>
  );
}
