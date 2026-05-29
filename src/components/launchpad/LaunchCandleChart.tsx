"use client";

// LaunchCandleChart — the launchpad modal's chart. Drop-in replacement
// for LaunchMiniChart's call API (mint · height · range/onRangeChange ·
// showTimeframeTabs), but renders the real TradingView candlestick chart
// (candles + volume bars + crosshair + zoom) instead of the SVG
// sparkline, matching the Pump.fun look. Surrounding layout (MC, 24h %,
// buttons, the timeframe dropdown/tabs) is untouched.
//
// Candles are synthetic + deterministic per mint (anchored to the
// token's market cap so the axis reads like Pump.fun's MCap view).

import { useEffect, useRef, useState } from "react";
import dynamic from "next/dynamic";
import { ChevronDown } from "lucide-react";
import type {
  ChartType,
  ChartIndicators,
} from "@/components/charts/TradingViewCandles";
import { ChartTimeframeTabs } from "./LaunchMiniChart";
import { FAKE_SIGMA_LAUNCHES } from "./fakeLaunches";
import { cn } from "@/lib/utils";
import type { ChartRange } from "@/lib/launchpad/useTokenChart";

// Lazy-load the candlestick engine + its `lightweight-charts` (~3 MB
// unminified) dep so the launchpad modal doesn't pay the chart cost
// until a chart actually mounts. SSR off — the engine is client-only
// (DOM measurement + canvas). While the chunk streams in, the slot
// holds its height and shows the same three pulsing green orbs Max AI
// uses as its "thinking" indicator (animate-max-think keyframe +
// staggered delays + green drop-shadow glow), so the rest of the
// modal — video, swap, chat — can paint immediately and the chart
// area reads as "actively loading" rather than blank.
const TradingViewCandles = dynamic(
  () =>
    import("@/components/charts/TradingViewCandles").then((m) => ({
      default: m.TradingViewCandles,
    })),
  {
    ssr: false,
    loading: () => (
      <div
        className="absolute inset-0 flex items-center justify-center bg-ink-900/40"
        aria-label="Loading chart"
        role="status"
      >
        <div className="flex items-center gap-2">
          {[0, 180, 360].map((delay) => (
            <span
              key={delay}
              className="block rounded-full bg-green-400 animate-max-think"
              style={{
                width: 10,
                height: 10,
                animationDelay: `${delay}ms`,
                filter:
                  "drop-shadow(0 0 5px rgba(74, 222, 128, 0.75)) drop-shadow(0 0 10px rgba(74, 222, 128, 0.4))",
              }}
            />
          ))}
        </div>
      </div>
    ),
  }
);

const CHART_TYPE_OPTIONS: Array<{ id: ChartType; label: string }> = [
  { id: "candles", label: "Candles" },
  { id: "line", label: "Line" },
];

// Volume defaults to ON because the candle view has always shown
// the histogram in this app — toggling it off is the new affordance,
// not toggling it on. The five line-indicators (RSI + 4 EMAs)
// default to OFF so the chart stays uncluttered until the user opts
// in. Order here drives the dropdown row order.
const DEFAULT_INDICATORS_STATE: ChartIndicators = {
  volume: true,
  rsi: false,
  ema21: false,
  ema50: false,
  ema200: false,
  ema9: false,
};

// Ordered for the Chart Tools dropdown so the menu reads
// predictably (matches the spec the user gave: Volume, RSI, then
// EMAs 21 → 50 → 200 → 9). Swatches map 1:1 to the per-indicator
// line colour in TradingViewCandles (INDICATOR_COLORS) so the
// dropdown's swatch matches the chart line. Volume has no swatch
// (it's a histogram, not a line) — null = render a neutral marker.
const CHART_TOOLS_OPTIONS: Array<{
  id: keyof ChartIndicators;
  label: string;
  swatch: string | null;
}> = [
  { id: "volume", label: "Volume", swatch: null },
  { id: "rsi", label: "RSI", swatch: "#22d3ee" },
  { id: "ema21", label: "21 EMA", swatch: "#fde047" },
  { id: "ema50", label: "50 EMA", swatch: "#fb923c" },
  { id: "ema200", label: "200 EMA", swatch: "#c084fc" },
  { id: "ema9", label: "9 EMA", swatch: "#f472b6" },
];

export function LaunchCandleChart({
  mint,
  height = 280,
  initialRange = "24h",
  showTimeframeTabs = false,
  range: controlledRange,
  onRangeChange,
  vivid = false,
  minimal = false,
  showChartTypeSelector = false,
  chartType: controlledChartType,
  onChartTypeChange,
  indicators: controlledIndicators,
  onIndicatorsChange,
}: {
  mint: string;
  height?: number;
  initialRange?: ChartRange;
  /** Render the sigma-green pill timeframe tabs under the chart. When
   *  false the caller drives the range via a controlled `range`. */
  showTimeframeTabs?: boolean;
  range?: ChartRange;
  onRangeChange?: (range: ChartRange) => void;
  /** Brighter candles + bolder volume — used by the on-video DEX
   *  Overlay chart so the lines pop against the footage. */
  vivid?: boolean;
  /** Strip the axes (bottom time labels + price labels) + grid — just
   *  candles + volume. Used by the on-video Overlay chart. */
  minimal?: boolean;
  /** Render a small Candles/Line selector pinned to the top-right of the
   *  chart area. Opt-in so non-live surfaces keep their current chrome. */
  showChartTypeSelector?: boolean;
  /** Controlled chart-type. Pair with `onChartTypeChange` to keep the
   *  selector in sync with a sibling chart (e.g. the live Trading
   *  View's video-overlay copy of the same chart). Falls back to
   *  internal state when omitted. */
  chartType?: ChartType;
  onChartTypeChange?: (t: ChartType) => void;
  /** Controlled indicator-toggle state. Lifted by the modal so the
   *  Chart Tools dropdown drives both the main chart and the video
   *  overlay together. Internal state used when omitted. */
  indicators?: ChartIndicators;
  onIndicatorsChange?: (next: ChartIndicators) => void;
}) {
  // Range is controlled when the parent passes `range` + `onRangeChange`
  // (e.g. the DEX detail's dropdown); otherwise owned internally.
  const [internalRange, setInternalRange] = useState<ChartRange>(initialRange);
  const range = controlledRange ?? internalRange;
  const setRange = onRangeChange ?? setInternalRange;
  // Chart-type is controlled the same way as range — the modal lifts it
  // so the main chart and the video-overlay chart show the same type.
  const [internalChartType, setInternalChartType] =
    useState<ChartType>("candles");
  const chartType = controlledChartType ?? internalChartType;
  const setChartType = onChartTypeChange ?? setInternalChartType;
  // Indicators — same controlled / internal pattern as chartType.
  const [internalIndicators, setInternalIndicators] = useState<ChartIndicators>(
    DEFAULT_INDICATORS_STATE
  );
  const indicators = controlledIndicators ?? internalIndicators;
  const setIndicators = onIndicatorsChange ?? setInternalIndicators;

  // Look up the token to anchor candles to its market cap + direction.
  const launch = FAKE_SIGMA_LAUNCHES.find((l) => l.mint === mint);
  const up = (launch?.change24h ?? 0) >= 0;

  return (
    <div className="space-y-2">
      <div className="relative w-full" style={{ height }}>
        <TradingViewCandles
          seed={mint}
          up={up}
          priceUsd={launch?.marketCapUsd}
          timeframe={range}
          // Volume is now a user-toggleable indicator. Still gated
          // on chartType — the line view never renders the histogram.
          showVolume={indicators.volume && chartType === "candles"}
          interactive
          compactPrice
          vivid={vivid}
          minimal={minimal}
          chartType={chartType}
          indicators={indicators}
        />
        {showChartTypeSelector && (
          <div className="absolute top-2 left-2 z-10 flex items-center gap-1.5">
            <ChartTypeSelector value={chartType} onChange={setChartType} />
            <ChartToolsSelector
              value={indicators}
              onChange={setIndicators}
            />
          </div>
        )}
      </div>
      {showTimeframeTabs && (
        <ChartTimeframeTabs value={range} onChange={setRange} />
      )}
    </div>
  );
}

/** Compact Candles/Line dropdown pinned to the top-right of the chart
 *  area. Mirrors the styling of the timeframe dropdown so the two
 *  controls feel like siblings. */
function ChartTypeSelector({
  value,
  onChange,
  className,
}: {
  value: ChartType;
  onChange: (t: ChartType) => void;
  className?: string;
}) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    function onDocPointer(e: PointerEvent) {
      if (ref.current && !ref.current.contains(e.target as Node)) {
        setOpen(false);
      }
    }
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") setOpen(false);
    }
    document.addEventListener("pointerdown", onDocPointer);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onDocPointer);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  const activeLabel =
    CHART_TYPE_OPTIONS.find((o) => o.id === value)?.label ?? "Candles";

  return (
    <div ref={ref} className={cn("relative", className)}>
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={`Chart type — ${activeLabel}`}
        className="flex items-center gap-1 px-2 h-7 rounded-lg bg-black/70 backdrop-blur-md border border-ink-700 text-[10px] font-extrabold uppercase tracking-wider text-green-200 hover:border-green-400/50 transition"
        style={{ textShadow: "0 0 4px rgba(74,222,128,0.4)" }}
      >
        {value === "candles" ? <CandlestickIcon /> : activeLabel}
        <ChevronDown
          className={cn("w-3 h-3 transition-transform", open && "rotate-180")}
        />
      </button>
      {open && (
        <div
          role="listbox"
          aria-label="Chart type"
          className="absolute left-0 top-full mt-1 z-30 p-1 rounded-xl bg-black/90 backdrop-blur-md border border-ink-700 shadow-xl shadow-black/60 min-w-[96px]"
        >
          {CHART_TYPE_OPTIONS.map((opt) => {
            const selected = opt.id === value;
            return (
              <button
                key={opt.id}
                type="button"
                role="option"
                aria-selected={selected}
                onClick={() => {
                  onChange(opt.id);
                  setOpen(false);
                }}
                className={cn(
                  "w-full text-left px-2.5 h-7 rounded-lg text-[10px] font-extrabold uppercase tracking-wider transition",
                  selected
                    ? "bg-green-500/20 text-green-200"
                    : "text-ink-400 hover:text-white hover:bg-ink-800"
                )}
              >
                {opt.label}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}

/** Two-candle pictogram used in the chart-type dropdown trigger when
 *  Candles is the active selection. Uses currentColor so it inherits
 *  the trigger's text-green-200 palette + glow. Sized to sit on the
 *  trigger's text baseline alongside the chevron. */
function CandlestickIcon() {
  return (
    <svg
      width="14"
      height="10"
      viewBox="0 0 14 10"
      fill="currentColor"
      stroke="currentColor"
      aria-hidden="true"
    >
      {/* Left candle — taller wick + body */}
      <line x1="3.5" y1="0.5" x2="3.5" y2="9.5" strokeWidth="1" />
      <rect x="2" y="2" width="3" height="5.5" />
      {/* Right candle — shorter wick + body */}
      <line x1="10.5" y1="1.5" x2="10.5" y2="8.5" strokeWidth="1" />
      <rect x="9" y="3" width="3" height="4.5" />
    </svg>
  );
}

/** Sliders-style pictogram for the Chart Tools trigger. Three rows
 *  of a horizontal scale + a small knob on each so it reads as
 *  "controls / indicators tools" at icon scale. */
function ChartToolsIcon() {
  return (
    <svg
      width="14"
      height="10"
      viewBox="0 0 14 10"
      stroke="currentColor"
      strokeWidth="1.1"
      strokeLinecap="round"
      fill="none"
      aria-hidden="true"
    >
      <line x1="1" y1="2" x2="13" y2="2" />
      <line x1="1" y1="5" x2="13" y2="5" />
      <line x1="1" y1="8" x2="13" y2="8" />
      <circle cx="9.5" cy="2" r="1.2" fill="currentColor" stroke="none" />
      <circle cx="4" cy="5" r="1.2" fill="currentColor" stroke="none" />
      <circle cx="11" cy="8" r="1.2" fill="currentColor" stroke="none" />
    </svg>
  );
}

/** Chart Tools dropdown — pinned next to the chart-type selector.
 *  Renders four checkbox-style toggle rows (RSI / MACD / Bollinger
 *  Bands / Moving Average), each prefixed with a small swatch in the
 *  line colour the indicator will render as on the chart. The button
 *  itself is compact: icon + chevron, no text — sized to match
 *  CandlestickIcon for visual rhythm with its sibling trigger. */
function ChartToolsSelector({
  value,
  onChange,
  className,
}: {
  value: ChartIndicators;
  onChange: (next: ChartIndicators) => void;
  className?: string;
}) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    function onDocPointer(e: PointerEvent) {
      if (ref.current && !ref.current.contains(e.target as Node)) {
        setOpen(false);
      }
    }
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") setOpen(false);
    }
    document.addEventListener("pointerdown", onDocPointer);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onDocPointer);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  return (
    <div ref={ref} className={cn("relative", className)}>
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label="Chart tools"
        className="flex items-center gap-1 px-2 h-7 rounded-lg bg-black/70 backdrop-blur-md border border-ink-700 text-[10px] font-extrabold uppercase tracking-wider text-green-200 hover:border-green-400/50 transition"
        style={{ textShadow: "0 0 4px rgba(74,222,128,0.4)" }}
      >
        <ChartToolsIcon />
        <ChevronDown
          className={cn("w-3 h-3 transition-transform", open && "rotate-180")}
        />
      </button>
      {open && (
        <div
          role="menu"
          aria-label="Chart tools"
          className="absolute left-0 top-full mt-1 z-30 p-1 rounded-xl bg-black/90 backdrop-blur-md border border-ink-700 shadow-xl shadow-black/60 min-w-[168px]"
        >
          {CHART_TOOLS_OPTIONS.map((opt) => {
            const on = value[opt.id];
            return (
              <button
                key={opt.id}
                type="button"
                role="menuitemcheckbox"
                aria-checked={on}
                onClick={() => onChange({ ...value, [opt.id]: !on })}
                className={cn(
                  "w-full flex items-center gap-2 px-2 h-7 rounded-lg text-[10px] font-extrabold uppercase tracking-wider transition",
                  on ? "text-white" : "text-ink-400 hover:text-white hover:bg-ink-800"
                )}
              >
                {/* Color swatch — matches the indicator's line color
                    so the user can map menu rows to chart lines.
                    Volume has no swatch (it's a histogram, not a
                    line) — falls back to a neutral grey dot. */}
                <span
                  aria-hidden
                  className="inline-block h-2 w-2 rounded-full shrink-0"
                  style={{
                    backgroundColor: opt.swatch ?? "#64748b",
                    boxShadow:
                      on && opt.swatch
                        ? `0 0 6px ${opt.swatch}cc`
                        : undefined,
                  }}
                />
                <span className="flex-1 text-left">{opt.label}</span>
                {/* Compact on/off marker. */}
                <span
                  aria-hidden
                  className={cn(
                    "shrink-0 text-[9px]",
                    on ? "text-green-300" : "text-ink-600"
                  )}
                >
                  {on ? "ON" : "OFF"}
                </span>
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
