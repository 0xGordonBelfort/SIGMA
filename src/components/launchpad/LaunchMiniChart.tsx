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

import { useState } from "react";
import { cn } from "@/lib/utils";
import { useTokenChart, type ChartRange } from "@/lib/launchpad/useTokenChart";
import { CandlestickChart } from "@/components/stream/TradeViewLayout";
import { TokenAreaSparkline } from "./TokenAreaSparkline";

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
  /** Explicit price series that BYPASSES the mint fetch — used by callers whose
   *  mints have no indexed API history (e.g. the live-room DEX detail sheet) so
   *  the green line renders instead of the candlestick fallback. */
  series?: number[];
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
        // #2: rectangular group with moderate rounding (was rounded-full).
        "inline-flex p-0.5 rounded-xl bg-ink-950 border border-ink-700",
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
              // #2: rectangular pills with moderate rounding (was rounded-full).
              "px-2.5 h-7 rounded-lg text-[10px] font-extrabold uppercase tracking-wider tabular-nums transition",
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
  series,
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

  // A caller-supplied `series` (e.g. the live-room DEX sheet, whose mock mints
  // have no API history) wins over the fetch so the green line renders instead
  // of the candlestick fallback. The line/area render lives in the shared
  // <TokenAreaSparkline/> so the launch rail, detail modal, and live-room DEX
  // trade sheet all draw the exact same chart.
  const usingCallerSeries = !!(series && series.length >= 2);
  const seriesToUse = usingCallerSeries ? series! : live.priceSeries;
  const hasSeries = !!seriesToUse && seriesToUse.length >= 2;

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
        {hasSeries ? (
          <TokenAreaSparkline
            points={seriesToUse}
            height={height}
            className="absolute inset-0 w-full h-full"
          />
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
            already communicates the current range).
            ALSO hidden when the caller supplied the series (2026-08-11): then
            `range` did NOT fetch what is drawn — useTokenChart's result is
            discarded — so the badge would be asserting a window nothing
            computed. The live DEX drawer's prediction-market chart is exactly
            that case: eight hard-coded yes-probability samples with no
            timestamps, printed under a "24H" that means nothing. A chart with
            no time control must not claim a period. */}
        {hasSeries && !showTimeframeTabs && !usingCallerSeries && (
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
