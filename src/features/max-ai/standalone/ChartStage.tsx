"use client";
// A chart with the Max AI overlay on it, plus the loading / empty / error
// states of the chart itself. Shared by the standalone view and the previews.
//
// With `tools` on, the chart-tools extender sits in the chart's top-left corner
// and this component owns the tool choice (stored per browser by ChartTools);
// the legacy `indicators` prop is then ignored. The tools belong to the base
// chart: they must never depend on whether the overlay is on, or on who is
// looking.
import { useState } from "react";
import dynamic from "next/dynamic";
import { AlertTriangle, CandlestickChart } from "lucide-react";
import { COPY } from "../copy";
import type { Bar, ChartAdapter } from "../types";
import { useMaxAi } from "../core/MaxAiProvider";
import { OverlayLayer } from "../core/OverlayLayer";
import type { IndicatorKey } from "./MaxChart";
import { CHART_TOOL_MIN_BARS, ChartTools, useChartTools } from "./ChartTools";

const MaxChart = dynamic(() => import("./MaxChart"), { ssr: false });

export function ChartStage({
  bars,
  state = "ready",
  indicators,
  tools = false,
  compact = false,
  onRetry,
  children,
}: {
  bars: Bar[];
  state?: "ready" | "loading" | "empty" | "error";
  /** Legacy EMA toggles, owned by the caller. Ignored when `tools` is on. */
  indicators?: IndicatorKey[];
  /** Show the chart-tools extender and let this component own the tool set. */
  tools?: boolean;
  compact?: boolean;
  onRetry?: () => void;
  /** Extra chrome laid over the chart (the widget's control pill). */
  children?: (adapter: ChartAdapter | null) => React.ReactNode;
}) {
  const [adapter, setAdapter] = useState<ChartAdapter | null>(null);
  const { enabled, selected } = useMaxAi();
  const zonePrices = enabled && selected ? selected.zones.flatMap((z) => [z.low, z.high]) : [];
  const toolState = useChartTools(tools);

  if (state === "loading")
    return (
      <div className="absolute inset-0 flex flex-col items-center justify-center gap-3">
        <div className="flex h-24 items-end gap-1.5">
          {[38, 62, 46, 80, 58, 92, 70, 54, 76].map((h, i) => (
            <span
              key={i}
              className="w-2.5 animate-pulse rounded-sm bg-[#1e221e]"
              style={{ height: `${h}%`, animationDelay: `${i * 70}ms` }}
            />
          ))}
        </div>
        <p className="text-[12px] text-[#8b938b]">{COPY.chartLoading}</p>
      </div>
    );

  if (state === "error" || state === "empty" || bars.length === 0) {
    const error = state === "error";
    return (
      <div className="absolute inset-0 flex flex-col items-center justify-center text-center">
        {error ? (
          <AlertTriangle size={20} className="text-[#fb7185]" />
        ) : (
          <CandlestickChart size={20} className="text-[#646c64]" />
        )}
        <p className="mt-2 text-[13px] font-semibold text-white">
          {error ? COPY.chartError : COPY.chartEmpty}
        </p>
        {error && onRetry && (
          <button
            type="button"
            onClick={onRetry}
            className="mt-3 h-8 rounded-lg border border-[#232723] bg-[#161916] px-3 text-[12px] font-bold text-[#c9d1c9] transition hover:border-white/20 hover:text-white"
          >
            {COPY.retry}
          </button>
        )}
      </div>
    );
  }

  if (tools) {
    // A stored tool the current series is too short for is simply not drawn
    // (and not offered) until there are candles enough.
    const drawn = toolState.tools.filter((k) => bars.length >= CHART_TOOL_MIN_BARS[k]);
    return (
      <>
        <MaxChart
          bars={bars}
          tools={drawn}
          showTimeAxis={!compact}
          includePrices={zonePrices}
          onAdapter={setAdapter}
          // Inside the price pane, so the overlay never spills onto the RSI /
          // MACD panes and its box is the box the adapter measures.
          overlay={<OverlayLayer adapter={adapter} compact={compact} />}
        />
        <ChartTools barCount={bars.length} />
        {children?.(adapter)}
      </>
    );
  }

  return (
    <>
      <MaxChart
        bars={bars}
        indicators={indicators}
        showVolume={!compact}
        showTimeAxis={!compact}
        includePrices={zonePrices}
        onAdapter={setAdapter}
      />
      <OverlayLayer adapter={adapter} compact={compact} />
      {children?.(adapter)}
    </>
  );
}
