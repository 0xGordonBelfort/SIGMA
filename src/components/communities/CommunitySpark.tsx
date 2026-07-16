"use client";

// CommunitySpark — the green spark overlay on the bottom 30% of a grid
// card's art (locked v9 grammar: pure glowing line + endpoint dot, NO area
// fill). Rendering reuses the app-standard <Sparkline> (the cue-card /
// CardTokenChart primitive); the series is deterministic per ticker with
// its direction shaped by the real 24h change, mirroring the mockup's
// paintSparkOverlay math.

import { useMemo } from "react";
import { Sparkline } from "@/components/streams/Sparkline";
import { mulberry32, seedFrom } from "@/lib/communities/demo";

export function CommunitySpark({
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

  // Endpoint-dot vertical position as a fraction of the overlay height.
  const last = points[points.length - 1];
  const min = Math.min(...points);
  const max = Math.max(...points);
  const span = Math.max(1e-4, max - min);
  const lastFrac = 1 - (last - min) / span; // 0 = top of overlay

  return (
    <div
      aria-hidden
      className="pointer-events-none absolute inset-x-0 bottom-0 h-[30%] transition-[filter] duration-200 group-hover:[filter:drop-shadow(0_0_6px_rgba(74,222,128,0.55))]"
    >
      <Sparkline points={points} strokeWidth={2.5} className="h-full w-full" />
      {/* Glowing endpoint dot (mockup: 5px @ right edge). */}
      <span
        className="absolute h-[7px] w-[7px] -translate-y-1/2 rounded-full bg-green-300"
        style={{
          right: 4,
          top: `calc(${(lastFrac * 100).toFixed(2)}% )`,
          boxShadow: "0 0 10px rgba(134,239,172,0.95)",
        }}
      />
    </div>
  );
}
