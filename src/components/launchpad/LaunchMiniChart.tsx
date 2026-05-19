"use client";

// LaunchMiniChart — small area chart for the right rail. Sits
// between the pinned token header and the action panel so users
// see live price action immediately when they click a cue card,
// before deciding to expand or trade.
//
// Data source: useTokenChart hook (the same one that backs the
// cue card sparklines). Polls /api/launchpad/[mint]/chart every
// 30s; emits priceSeries: number[] which we render as an SVG
// area + line path. Sigma-green stroke + gradient area regardless
// of direction — direction info lives in the header's 24h Δ% chip.
//
// Empty / loading states:
//   • First fetch in flight → faint shimmer placeholder (we don't
//     show a spinner — the chip family stays calm).
//   • Fetch landed with <2 points → "No trades yet" empty state.
//     Common for fresh launches / presales.
//   • Error → fall back to the empty state silently. The error
//     comes through state.error if a caller wants to surface it.

import { useMemo } from "react";
import { TrendingUp } from "lucide-react";
import { cn } from "@/lib/utils";
import { useTokenChart, type ChartRange } from "@/lib/launchpad/useTokenChart";

interface LaunchMiniChartProps {
  mint: string;
  /** Time window for the underlying useTokenChart fetch. Right-
   *  rail mini chart defaults to "24h" — matches the 24h Δ% chip
   *  in the header so the visual + numeric reads line up. */
  range?: ChartRange;
  /** Chart height in px. Defaults to 90px so the rail stays
   *  compact — the MarketChatNewsPanel below absorbs the
   *  remaining vertical space. */
  height?: number;
  /** Optional click handler — fires when the chart surface
   *  itself is tapped. Pages typically wire this to the same
   *  expand action the Maximize2 button triggers, so the chart
   *  area doubles as a tap target for "show me more". */
  onExpand?: () => void;
}

export function LaunchMiniChart({
  mint,
  range = "24h",
  height = 90,
  onExpand,
}: LaunchMiniChartProps) {
  const live = useTokenChart({
    mint,
    range,
    // ~64 points is plenty for a mini chart — the SVG path
    // collapses anything denser into noise at this size anyway.
    points: 64,
  });

  // Pre-compute the SVG path once per render. We don't memoize
  // by mint because useTokenChart's polling triggers fresh
  // priceSeries arrays on every successful fetch; recomputing
  // the path is cheaper than memoizing across array identities.
  const sparkline = useMemo(() => {
    const pts = live.priceSeries;
    if (!pts || pts.length < 2) return null;
    // 300×height viewBox. preserveAspectRatio="none" stretches
    // to fit any width the parent gives us; the line stroke
    // keeps its rounded ends so the chart reads as a continuous
    // curve regardless of horizontal stretch.
    const w = 300;
    const h = height;
    const min = Math.min(...pts);
    const max = Math.max(...pts);
    const range = Math.max(0.0001, max - min);
    const stepX = w / (pts.length - 1);
    const coords = pts.map((p, i) => {
      const x = i * stepX;
      const y = h - ((p - min) / range) * h;
      return [x, y] as const;
    });
    const line = coords
      .map(([x, y], i) => (i === 0 ? `M ${x} ${y}` : `L ${x} ${y}`))
      .join(" ");
    const area = `${line} L ${w} ${h} L 0 ${h} Z`;
    return { line, area, w, h };
  }, [live.priceSeries, height]);

  const isInteractive = !!onExpand;
  const Tag = isInteractive ? "button" : "div";

  return (
    <Tag
      type={isInteractive ? ("button" as const) : undefined}
      onClick={isInteractive ? onExpand : undefined}
      aria-label={isInteractive ? "Expand chart" : undefined}
      className={cn(
        "relative w-full block rounded-xl border border-ink-700 bg-ink-950/60 overflow-hidden",
        isInteractive &&
          "cursor-pointer hover:border-green-400/40 transition-colors"
      )}
      style={{ height }}
    >
      {sparkline ? (
        <svg
          viewBox={`0 0 ${sparkline.w} ${sparkline.h}`}
          preserveAspectRatio="none"
          className="absolute inset-0 w-full h-full"
        >
          <defs>
            <linearGradient
              id={`mini-chart-${mint}`}
              x1="0"
              y1="0"
              x2="0"
              y2="1"
            >
              <stop offset="0%" stopColor="rgb(74,222,128)" stopOpacity="0.42" />
              <stop offset="100%" stopColor="rgb(74,222,128)" stopOpacity="0" />
            </linearGradient>
          </defs>
          <path d={sparkline.area} fill={`url(#mini-chart-${mint})`} />
          <path
            d={sparkline.line}
            fill="none"
            stroke="rgb(74,222,128)"
            strokeWidth={1.6}
            strokeLinejoin="round"
            strokeLinecap="round"
            style={{
              filter: "drop-shadow(0 0 4px rgba(74,222,128,0.6))",
            }}
          />
        </svg>
      ) : live.loading ? (
        // First-fetch shimmer — a single faint sweep gradient
        // animated via the existing globals.css points-shimmer
        // keyframe would be ideal, but a static muted state reads
        // calmer in a right rail where multiple panels mount at
        // once. Just a centered "loading" caption.
        <div className="absolute inset-0 flex items-center justify-center text-[10px] uppercase font-extrabold tracking-wider text-ink-500">
          Loading chart…
        </div>
      ) : (
        // No trades yet — common for fresh launches + presales.
        // Icon size + caption scale subtly with chart height so
        // a tall 220px chart's empty state doesn't look like a
        // tiny widget swimming in space.
        <div className="absolute inset-0 flex flex-col items-center justify-center gap-1.5 text-ink-500">
          <TrendingUp
            size={height >= 160 ? 24 : 14}
            strokeWidth={1.5}
          />
          <span
            className={cn(
              "uppercase font-extrabold tracking-wider",
              height >= 160 ? "text-[11px]" : "text-[10px]"
            )}
          >
            No trades yet
          </span>
          {height >= 160 && (
            <span className="text-[10px] text-ink-600 leading-snug max-w-[80%] text-center">
              Chart populates after the first on-chain trade.
            </span>
          )}
        </div>
      )}

      {/* Range badge — small, bottom-right corner. Reads as the
          chart's title without competing for attention. */}
      {sparkline && (
        <span
          className="absolute bottom-1.5 right-2 text-[9px] uppercase font-extrabold tracking-wider text-ink-400 tabular-nums pointer-events-none"
          aria-hidden
        >
          {range}
        </span>
      )}
    </Tag>
  );
}
