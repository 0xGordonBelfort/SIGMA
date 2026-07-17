"use client";

// TokenAreaSparkline — the app's canonical green price chart, as a pure
// presentational primitive. It's the EXACT idiom LaunchMiniChart draws for live
// token data (and that the launch cue cards / detail modal use): a sigma-green
// line with a soft green-to-transparent gradient AREA fill underneath plus a
// subtle glow. Unlike the bare <Sparkline/> (line only, no fill), this reads as
// a real trading chart at full size instead of a stretched hairline.
//
// Data-free: the caller supplies a raw `points: number[]` series (price /
// market-cap / probability samples). Pure SVG, safe server- or client-side.

import { useId } from "react";
import { cn } from "@/lib/utils";

export function TokenAreaSparkline({
  points,
  height = 90,
  strokeWidth = 1.6,
  className,
}: {
  /** Raw value series. Needs ≥2 points, else renders nothing. */
  points: number[];
  /** viewBox height — drives the area proportion. The SVG stretches to the box
   *  the caller sizes via `className` (preserveAspectRatio="none"). */
  height?: number;
  strokeWidth?: number;
  className?: string;
}) {
  // Unique gradient id per instance (colons stripped so the url(#…) fragment
  // reference is always valid).
  const gid = `token-area-${useId().replace(/:/g, "")}`;

  if (!points || points.length < 2) return null;

  const w = 300;
  const h = height;
  const min = Math.min(...points);
  const max = Math.max(...points);
  const range = Math.max(0.0001, max - min);
  const stepX = w / (points.length - 1);
  const coords = points.map((p, i) => {
    const x = i * stepX;
    const y = h - ((p - min) / range) * h;
    return [x, y] as const;
  });
  const line = coords
    .map(([x, y], i) => (i === 0 ? `M ${x} ${y}` : `L ${x} ${y}`))
    .join(" ");
  const area = `${line} L ${w} ${h} L 0 ${h} Z`;

  return (
    <svg
      viewBox={`0 0 ${w} ${h}`}
      preserveAspectRatio="none"
      className={cn("block", className)}
      aria-hidden
    >
      <defs>
        <linearGradient id={gid} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="rgb(74,222,128)" stopOpacity="0.42" />
          <stop offset="100%" stopColor="rgb(74,222,128)" stopOpacity="0" />
        </linearGradient>
      </defs>
      <path d={area} fill={`url(#${gid})`} />
      <path
        d={line}
        fill="none"
        stroke="rgb(74,222,128)"
        strokeWidth={strokeWidth}
        strokeLinejoin="round"
        strokeLinecap="round"
        style={{ filter: "drop-shadow(0 0 4px rgba(74,222,128,0.6))" }}
      />
    </svg>
  );
}
