"use client";

// LaunchMiniChart — chart panel for the right rail (and embedded
// in the detail modal). Sits between the pinned token header and
// the action panel so users see price action immediately when
// they click a cue card.
//
// Data source: useTokenChart hook polls /api/launchpad/[mint]/chart
// every 30s and emits a `priceSeries: number[]`. When real points
// arrive we render the sigma-green SVG sparkline (matches the cue
// card sparkline idiom). When no real data exists yet (fresh
// launches, presales without trades), we fall back to the same
// TradingView-style `CandlestickChart` the live audio/video space
// modals render — synthetic OHLC seeded off the mint so the chart
// is deterministic per token but reads as a real trading chart
// instead of an empty "No trades yet" box.
//
// States:
//   • Loading → faint placeholder caption (no spinner).
//   • Has live data → sparkline path.
//   • No live data → seeded CandlestickChart fallback.

import { useMemo, useState } from "react";
import { cn } from "@/lib/utils";
import { useTokenChart, type ChartRange } from "@/lib/launchpad/useTokenChart";
import { CandlestickChart } from "@/components/stream/TradeViewLayout";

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
  /** Controlled timeframe range. When provided, the chart reflects
   *  this value and reports changes through `onRangeChange` instead
   *  of owning the range internally — used by the live detail modal,
   *  which lifts the timeframe selector out onto the ATH eyeline. */
  range?: ChartRange;
  onRangeChange?: (range: ChartRange) => void;
}

/** Pill tabs surfaced below the chart when showTimeframeTabs is
 *  set. Mirrors the Pump.fun reference's 1m/5m/15m/1h/4h/1d/1w
 *  pattern, mapped to the lookback ranges useTokenChart's API
 *  supports. */
export const TIMEFRAME_TABS: Array<{ id: ChartRange; label: string }> = [
  { id: "1m", label: "1M" },
  { id: "5m", label: "5M" },
  { id: "15m", label: "15M" },
  { id: "1h", label: "1H" },
  { id: "4h", label: "4H" },
  { id: "24h", label: "1D" },
  { id: "7d", label: "1W" },
];

/** The sigma-green pill row of timeframe tabs. Rendered below the
 *  chart when `showTimeframeTabs` is set, and reused standalone by the
 *  non-live Trading View so the tabs can share a row with the data-view
 *  dropdown instead of taking their own row. */
export function ChartTimeframeTabs({
  value,
  onChange,
  className,
}: {
  value: ChartRange;
  onChange: (range: ChartRange) => void;
  className?: string;
}) {
  return (
    <div
      role="tablist"
      aria-label="Chart timeframe"
      className={cn(
        "inline-flex p-0.5 rounded-full bg-ink-950 border border-ink-700",
        className
      )}
    >
      {TIMEFRAME_TABS.map((t) => {
        const selected = value === t.id;
        return (
          <button
            key={t.id}
            type="button"
            role="tab"
            aria-selected={selected}
            onClick={(e) => {
              // Stop propagation so clicking a tab doesn't also fire the
              // chart's onExpand handler when the chart is interactive.
              e.stopPropagation();
              onChange(t.id);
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
  );
}

export function LaunchMiniChart({
  mint,
  initialRange = "24h",
  height = 90,
  showTimeframeTabs = false,
  onExpand,
  range: controlledRange,
  onRangeChange,
}: LaunchMiniChartProps) {
  // Range is controlled when the parent passes `range` + `onRangeChange`
  // (live detail modal); otherwise the chart owns it internally.
  const [internalRange, setInternalRange] = useState<ChartRange>(initialRange);
  const range = controlledRange ?? internalRange;
  const setRange = onRangeChange ?? setInternalRange;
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
          "relative w-full block rounded-xl border border-ink-700 bg-ink-950 overflow-hidden",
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
          // Fallback when there's no live price series (fresh
          // launches, presales without trades). Renders the
          // same TradingView-style candlestick chart the live
          // audio/video space modals use, seeded off the mint
          // so each token gets a deterministic synthetic chart
          // instead of a "No trades yet" empty box. Direction
          // bias derived from the same mint seed so the green/
          // red mix stays varied across the grid.
          <div className="absolute inset-0">
            <CandlestickChart
              seed={mint}
              up={deriveDirectionFromMint(mint)}
              timeframe="5m"
            />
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
        <ChartTimeframeTabs value={range} onChange={setRange} />
      )}
    </div>
  );
}

/** Cheap deterministic boolean from a mint string. Lets the
 *  CandlestickChart fallback get a stable up/down bias per token
 *  (the seeded OHLC walk inside the chart picks up the direction
 *  to bias the synthetic candles) without us needing to hash the
 *  string properly. */
function deriveDirectionFromMint(mint: string): boolean {
  let h = 0;
  for (let i = 0; i < mint.length; i++) {
    h = (h * 31 + mint.charCodeAt(i)) | 0;
  }
  return (h & 1) === 0;
}
