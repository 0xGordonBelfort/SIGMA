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
import type { ChartType } from "@/components/charts/TradingViewCandles";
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
}) {
  // Range is controlled when the parent passes `range` + `onRangeChange`
  // (e.g. the DEX detail's dropdown); otherwise owned internally.
  const [internalRange, setInternalRange] = useState<ChartRange>(initialRange);
  const range = controlledRange ?? internalRange;
  const setRange = onRangeChange ?? setInternalRange;
  const [chartType, setChartType] = useState<ChartType>("candles");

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
          showVolume={chartType === "candles"}
          interactive
          compactPrice
          vivid={vivid}
          minimal={minimal}
          chartType={chartType}
        />
        {showChartTypeSelector && (
          <ChartTypeSelector
            value={chartType}
            onChange={setChartType}
            className="absolute top-2 left-2 z-10"
          />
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
        aria-label="Chart type"
        className="flex items-center gap-1 px-2 h-7 rounded-lg bg-black/70 backdrop-blur-md border border-ink-700 text-[10px] font-extrabold uppercase tracking-wider text-green-200 hover:border-green-400/50 transition"
        style={{ textShadow: "0 0 4px rgba(74,222,128,0.4)" }}
      >
        {activeLabel}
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
