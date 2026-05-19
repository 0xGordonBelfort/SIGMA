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

import { useMemo, useState } from "react";
import { TrendingUp } from "lucide-react";
import { cn } from "@/lib/utils";
import { useTokenChart, type ChartRange } from "@/lib/launchpad/useTokenChart";

interface LaunchMiniChartProps {
  mint: string;
  /** Initial time window for the underlying useTokenChart fetch.
   *  Defaults to "24h" — matches the 24h Δ% chip in the header
   *  so the visual + numeric reads line up. After the first
   *  render the user owns the range via the timeframe tabs. */
  initialRange?: ChartRange;
  /** Chart height in px. Defaults to 90px so the rail stays
   *  compact — the MarketChatNewsPanel below absorbs the
   *  remaining vertical space. */
  height?: number;
  /** Show the timeframe tab strip below the chart. The right
   *  rail enables this so users can sweep through 1h/6h/24h/7d
   *  without leaving the surface; smaller embedded usages
   *  (e.g. the modal's inline chart) can keep this off. */
  showTimeframeTabs?: boolean;
  /** Optional click handler — fires when the chart SURFACE
   *  itself is tapped (not the timeframe tabs). Pages typically
   *  wire this to the same expand action the Maximize2 button
   *  triggers, so the chart area doubles as a tap target for
   *  "show me more". */
  onExpand?: () => void;
}

/** Pill tabs surfaced below the chart when showTimeframeTabs is
 *  set. Mirrors the Pump.fun reference's 1m/5m/15m/1h/4h/1d/1w
 *  pattern, mapped to the lookback ranges useTokenChart's API
 *  supports. */
const TIMEFRAME_TABS: Array<{ id: ChartRange; label: string }> = [
  { id: "1h", label: "1H" },
  { id: "6h", label: "6H" },
  { id: "24h", label: "1D" },
  { id: "7d", label: "1W" },
];

export function LaunchMiniChart({
  mint,
  initialRange = "24h",
  height = 90,
  showTimeframeTabs = false,
  onExpand,
}: LaunchMiniChartProps) {
  const [range, setRange] = useState<ChartRange>(initialRange);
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
  const ChartTag = isInteractive ? "button" : "div";

  return (
    <div className="space-y-2">
      <ChartTag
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

        {/* Range badge — small, bottom-right corner. Hidden when
            the timeframe-tabs row below is visible (the active tab
            already communicates the current range). */}
        {sparkline && !showTimeframeTabs && (
          <span
            className="absolute bottom-1.5 right-2 text-[9px] uppercase font-extrabold tracking-wider text-ink-400 tabular-nums pointer-events-none"
            aria-hidden
          >
            {range}
          </span>
        )}
      </ChartTag>

      {/* Timeframe tabs — mirrors the Pump.fun reference's pill
          row (1m/5m/15m/1h/4h/1d/1w) mapped to the lookback
          ranges useTokenChart supports. Active tab is sigma-green
          tinted to match the chart's stroke color. */}
      {showTimeframeTabs && (
        <div
          role="tablist"
          aria-label="Chart timeframe"
          className="inline-flex p-0.5 rounded-full bg-ink-950 border border-ink-700"
        >
          {TIMEFRAME_TABS.map((t) => {
            const selected = range === t.id;
            return (
              <button
                key={t.id}
                type="button"
                role="tab"
                aria-selected={selected}
                onClick={(e) => {
                  // Stop propagation so clicking a tab doesn't
                  // also fire the chart's onExpand handler when
                  // the chart surface is interactive.
                  e.stopPropagation();
                  setRange(t.id);
                }}
                className={cn(
                  "px-2.5 h-7 rounded-full text-[10px] font-extrabold uppercase tracking-wider tabular-nums transition",
                  selected
                    ? "bg-green-500/20 text-green-200 border border-green-400/55"
                    : "text-ink-400 hover:text-white border border-transparent"
                )}
                style={
                  selected
                    ? { textShadow: "0 0 5px rgba(74,222,128,0.55)" }
                    : undefined
                }
              >
                {t.label}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
