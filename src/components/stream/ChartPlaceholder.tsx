"use client";

// Decorative placeholder chart, extracted from TradeViewLayout so
// light consumers (PostCard's live-space card underlay) don't pull
// TradeViewLayout's heavy deps (@livekit/components-react, ChatPanel)
// into their bundle. This module must stay dependency-light — do NOT
// import anything from @livekit/* or livekit-client here.

import { useMemo } from "react";
import { cn } from "@/lib/utils";

/**
 * Procedural sparkline with up/down trend, deterministic per seed so it
 * doesn't flicker on re-render. Used as both the empty state and the
 * underlay behind the Moralis iframe.
 */
export function ChartPlaceholder({
  seed,
  up,
  dim,
}: {
  seed: string;
  up: boolean;
  dim?: boolean;
}) {
  const path = useMemo(
    () => generateChartPath(seed, 64, 1000, 240, up),
    [seed, up]
  );
  const color = up ? "#34d399" : "#f87171";
  const fillStop = up ? "#10b981" : "#dc2626";

  return (
    <svg
      viewBox="0 0 1000 240"
      preserveAspectRatio="none"
      className={cn(
        "absolute inset-0 w-full h-full transition-opacity",
        dim ? "opacity-25" : "opacity-60"
      )}
      aria-hidden
    >
      <defs>
        <linearGradient id={`chart-fill-${seed}`} x1="0" x2="0" y1="0" y2="1">
          <stop offset="0%" stopColor={fillStop} stopOpacity="0.45" />
          <stop offset="100%" stopColor={fillStop} stopOpacity="0" />
        </linearGradient>
      </defs>
      <path
        d={`${path} L 1000 240 L 0 240 Z`}
        fill={`url(#chart-fill-${seed})`}
      />
      <path
        d={path}
        fill="none"
        stroke={color}
        strokeWidth="2.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function generateChartPath(
  seed: string,
  points: number,
  width: number,
  height: number,
  up: boolean
): string {
  let h = 2166136261;
  for (let i = 0; i < seed.length; i++) {
    h ^= seed.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  const rand = () => {
    h ^= h << 13;
    h ^= h >>> 17;
    h ^= h << 5;
    return ((h >>> 0) / 0xffffffff);
  };

  const margin = 16;
  const usable = height - margin * 2;
  let y = up ? height * 0.78 : height * 0.32;
  const trendStep = (usable * 0.55) / points;
  const dir = up ? -1 : 1;
  let path = `M 0 ${y.toFixed(1)}`;
  for (let i = 1; i <= points; i++) {
    const x = (i / points) * width;
    const trend = dir * trendStep;
    const noise = (rand() - 0.5) * (usable * 0.18);
    y = clamp(y + trend + noise, margin, height - margin);
    path += ` L ${x.toFixed(1)} ${y.toFixed(1)}`;
  }
  return path;
}

function clamp(n: number, min: number, max: number) {
  return n < min ? min : n > max ? max : n;
}
