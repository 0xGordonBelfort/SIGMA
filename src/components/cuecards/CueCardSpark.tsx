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
}: {
  ticker: string;
  change24hPct: number;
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
  // corner at rest; on card hover it EXPANDS to full-bleed across the art
  // with a black legibility gradient BETWEEN the art and the line. The
  // endpoint dot is gone (rest + hover). Pure inset/opacity transitions
  // (~300ms); preserveAspectRatio-none SVG stretches smoothly between the
  // two footprints.
  return (
    <>
      {/* Legibility layer — art → gradient → chart. Hover-only. */}
      <div
        aria-hidden
        data-testid="cue-spark-gradient"
        className="pointer-events-none absolute inset-0 opacity-0 transition-opacity duration-300 group-hover:opacity-100"
        style={{
          background:
            "linear-gradient(to top, rgba(0,0,0,0.82), rgba(0,0,0,0.45) 55%, rgba(0,0,0,0.18))",
        }}
      />
      <div
        aria-hidden
        data-testid="cue-spark"
        className="pointer-events-none absolute bottom-1.5 left-[54%] right-1.5 top-[70%] opacity-90 transition-all duration-300 ease-out group-hover:bottom-0 group-hover:left-0 group-hover:right-0 group-hover:top-0 group-hover:[filter:drop-shadow(0_0_6px_rgba(74,222,128,0.55))]"
      >
        <Sparkline points={points} strokeWidth={2.5} className="h-full w-full" />
      </div>
    </>
  );
}
