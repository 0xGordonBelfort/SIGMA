"use client";

// CommunitySpark — the green chart overlay on community / syndicate card
// art. Founder-updated 2026-08-17 to MATCH THE CREATOR TOKEN cue cards
// (CueCardSpark "corner" grammar): the chart sits SCRUNCHED in the art's
// bottom-right corner at rest and expands across the bottom half on card
// hover, over a black legibility gradient. One deliberate difference from
// the cue card: a subtle bottom gradient is present AT REST too (founder:
// "so the text doesn't get washed out"), deepening to the cue-card hover
// layer. The series stays deterministic per ticker with its direction
// shaped by the real 24h change, and rendering reuses the app-standard
// <Sparkline>. Parents must be `group` hosts (they all are).
//
// ⚠️ THE SERIES IS SEEDED, NOT A PRICE HISTORY. The card carries no real
// price series, so the chart draws only for a viewer whose demo switch is
// on; switch-off cards keep the legibility gradients and draw no chart (a
// seeded line over a real token reads as its chart).

import { useMemo } from "react";
import { Sparkline } from "@/components/streams/Sparkline";
import { mulberry32, seedFrom } from "@/lib/communities/demo";
import { useDemoMode } from "@/components/beta/DemoModeContext";

export function CommunitySpark({
  ticker,
  change24hPct,
}: {
  ticker: string;
  change24hPct: number;
}) {
  const demo = useDemoMode();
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

  return (
    <>
      {/* Resting legibility gradient — always on, sized to the scrunched
          chart region so the art's bottom edge never washes out. */}
      <div
        aria-hidden
        className="pointer-events-none absolute inset-x-0 bottom-0 top-[68%]"
        style={{
          background:
            "linear-gradient(to top, rgba(0,0,0,0.72), rgba(0,0,0,0.28) 55%, rgba(0,0,0,0))",
        }}
      />
      {/* Hover layer — the cue-card gradient, sized to the expanded chart
          region (bottom half), fading in with it. */}
      <div
        aria-hidden
        className="pointer-events-none absolute inset-x-0 bottom-0 top-1/2 opacity-0 transition-opacity duration-300 group-hover:opacity-100"
        style={{
          background:
            "linear-gradient(to top, rgba(0,0,0,0.82), rgba(0,0,0,0.4) 60%, rgba(0,0,0,0))",
        }}
      />
      {/* Chart — scrunched bottom-right at rest; expands across the bottom
          half on hover. Same insets/transitions as CueCardSpark "corner";
          preserveAspectRatio-none SVG stretches smoothly between the two
          footprints. Confined to the bottom half — never reaches the top. */}
      {demo && (
        <div
          aria-hidden
          className="pointer-events-none absolute bottom-1.5 left-[54%] right-1.5 top-[70%] opacity-90 transition-all duration-300 ease-out group-hover:bottom-0 group-hover:left-0 group-hover:right-0 group-hover:top-1/2 group-hover:[filter:drop-shadow(0_0_6px_rgba(74,222,128,0.55))]"
        >
          <Sparkline points={points} strokeWidth={2.5} className="h-full w-full" />
        </div>
      )}
    </>
  );
}
