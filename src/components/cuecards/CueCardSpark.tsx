"use client";

// CueCardSpark — the static green spark overlay on the bottom ~28% of a
// cue card's art (locked V15 grammar: pure glowing line + endpoint dot, NO
// area fill). Rendering reuses the app-standard <Sparkline>; the series is
// deterministic per ticker with its direction shaped by the real 24h
// change, mirroring the mockup's paintSparkOverlay math. Same port as the
// communities redesign's CommunitySpark (grid height there is 30%; the
// token grid uses the mockup's 28%).

import { useMemo } from "react";
import { Sparkline } from "@/components/streams/Sparkline";
import { mulberry32, seedFrom } from "@/lib/cuecards/seeds";

export function CueCardSpark({
  ticker,
  change24hPct,
  placement = "corner",
}: {
  ticker: string;
  change24hPct: number;
  /** "corner" (default, grid grammar: absolute overlay tucked in the art's
   *  bottom-right → hovers into the bottom half). "mini" (timeline card: NOT
   *  on the art — a COMPACT chart that sits in its own vertically-centered
   *  column between the left text and the right LIVE/% column; it expands only
   *  slightly on hover, WITHIN that column, so the card height never changes). */
  placement?: "corner" | "mini";
}) {
  const points = useMemo(() => {
    const rnd = mulberry32(seedFrom(`${ticker}-spark`));
    const H = 144;
    const n = 26;
    const pts: number[] = [];
    let v = H * (0.4 + rnd() * 0.25);
    // Mockup slope: canvas y grows DOWN, so up-moves subtract there. The
    // Sparkline maps higher VALUES higher on screen, so invert the sign.
    const slope = ((change24hPct >= 0 ? 1 : -1) * (H * 0.4)) / n;
    for (let i = 0; i < n; i++) {
      v += slope + (rnd() - 0.5) * H * 0.24;
      v = Math.max(10, Math.min(H - 10, v));
      pts.push(v);
    }
    return pts;
  }, [ticker, change24hPct]);

  // Round 22 redesign (user): SMALL chart tucked in the art's bottom-right
  // corner at rest; on card hover it expands LEFT-TO-RIGHT across the art.
  // Round 25 tone-down: the hover footprint is now confined to the BOTTOM
  // HALF of the art (top-1/2 = 50% height, anchored bottom, full width) —
  // it must never reach the top of the art. The black legibility gradient
  // matches the chart region exactly and fades to fully transparent at its
  // top edge (no visible seam mid-art). The endpoint dot is gone (rest +
  // hover). Pure inset/opacity transitions (~300ms);
  // preserveAspectRatio-none SVG stretches smoothly between footprints.
  // Timeline card: the green line is OFF the art — a COMPACT ("scrunched")
  // chart that lives in its own vertically-centered column between the left
  // text and the right LIVE/% column. On hover it expands ~28px OUTWARD —
  // sideways (4px left + 24px right), NOT up and down. The chart is absolutely
  // positioned inside a fixed h-6 footprint, so widening it changes nothing in
  // layout: the height is constant and the card never grows. The spread is
  // deliberately asymmetric — the left gutter is only 12px vs 64px on the
  // right — so it stays ~8px clear of the metrics on BOTH sides.
  if (placement === "mini") {
    return (
      <div className="relative h-[29px] w-full">
        <div
          aria-hidden
          data-testid="cue-spark"
          className="pointer-events-none absolute inset-y-0 left-0 right-0 opacity-80 transition-[left,right,opacity,filter] duration-200 ease-out group-hover:-left-1 group-hover:-right-6 group-hover:opacity-100 group-hover:[filter:drop-shadow(0_0_5px_rgba(74,222,128,0.5))]"
        >
          <Sparkline points={points} strokeWidth={1.75} className="h-full w-full" />
        </div>
      </div>
    );
  }

  return (
    <>
      {/* Legibility layer — art → gradient → chart. Hover-only, sized to
          the hover chart region (bottom half). */}
      <div
        aria-hidden
        data-testid="cue-spark-gradient"
        className="pointer-events-none absolute inset-x-0 bottom-0 top-1/2 opacity-0 transition-opacity duration-300 group-hover:opacity-100"
        style={{
          background:
            "linear-gradient(to top, rgba(0,0,0,0.82), rgba(0,0,0,0.4) 60%, rgba(0,0,0,0))",
        }}
      />
      <div
        aria-hidden
        data-testid="cue-spark"
        className="pointer-events-none absolute bottom-1.5 left-[54%] right-1.5 top-[70%] opacity-90 transition-all duration-300 ease-out group-hover:bottom-0 group-hover:left-0 group-hover:right-0 group-hover:top-1/2 group-hover:[filter:drop-shadow(0_0_6px_rgba(74,222,128,0.55))]"
      >
        <Sparkline points={points} strokeWidth={2.5} className="h-full w-full" />
      </div>
    </>
  );
}
