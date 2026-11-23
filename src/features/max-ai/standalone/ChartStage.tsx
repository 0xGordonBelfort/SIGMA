"use client";
// A chart with the Max AI overlay on it, plus the loading / empty / error
// states of the chart itself. Shared by the standalone view and the previews.
//
// With `tools` on, the chart-tools extender sits in the chart's top-left corner
// and this component owns the tool choice (stored per browser by ChartTools);
// the legacy `indicators` prop is then ignored. The tools belong to the base
// chart: they must never depend on whether the overlay is on, or on who is
// looking.
//
// `liveMode` / `livePrice` make the chart tick (MaxChart) and `fills` draws the
// reader's own filled trades on the price pane (FillDots). All three are
// optional, and a caller that passes none of them gets the chart exactly as it
// was before they existed. The fills are the reader's account, not analysis:
// they are drawn whether the overlay is on or off. `orders` adds the reader's
// open limit orders to the same layer, on the same terms.
//
// `liquidations` (with `tools`) puts the Liquidations dropdown beside the tools
// one and, while the reader has it on, lays the clusters UNDER the candles with
// their size labels over them (LiquidationUnderlay). The layer is mounted only
// then: off, or with no clusters, it costs nothing.
import { useState } from "react";
import dynamic from "next/dynamic";
import { AlertTriangle, CandlestickChart } from "lucide-react";
import { COPY } from "../copy";
import type { Bar, ChartAdapter } from "../types";
import { useMaxAi } from "../core/MaxAiProvider";
import { OverlayLayer } from "../core/OverlayLayer";
import type { IndicatorKey } from "./MaxChart";
import { CHART_TOOL_MIN_BARS, ChartTools, useChartTools } from "./ChartTools";
import { FillDots, type ChartFill, type ChartOrder, type Rect } from "./FillDots";
import { LiquidationTools } from "./LiquidationTools";
import { LiquidationUnderlay, type ChartLiquidations } from "./LiquidationUnderlay";

/** The chart-tools button's corner (it sits 8px in, 28px tall), which a fill
 *  dot must not slide under. */
const TOOLS_CORNER: Rect[] = [{ x: 0, y: 0, w: 62, h: 40 }];
/** The same corner with the Liquidations trigger beside the tools one (8px in,
 *  48px, a 4px gap, then the mark, the word and the arrow). Dots and the
 *  liquidation labels both keep out of it. */
const TOOLS_CORNER_WIDE_W = 184;
const TOOLS_CORNER_WIDE: Rect[] = [{ x: 0, y: 0, w: TOOLS_CORNER_WIDE_W, h: 40 }];

/** One array for "no fills", so the dots layer is not handed a new list on
 *  every render when only orders were passed. */
const NO_FILLS: ChartFill[] = [];

const MaxChart = dynamic(() => import("./MaxChart"), { ssr: false });

export function ChartStage({
  bars,
  state = "ready",
  indicators,
  tools = false,
  compact = false,
  onRetry,
  liveMode,
  livePrice,
  fills,
  orders,
  fillUnit,
  liquidations,
  children,
}: {
  /** The page's liquidation read for THIS market. Only read with `tools`. */
  liquidations?: ChartLiquidations;
  /** The LIVE timeframe is selected (the bars are then one-minute candles):
   *  the last candle, or the line's end, follows `livePrice`. */
  liveMode?: boolean;
  /** The latest live price. Read only while `liveMode` is on; null or absent
   *  when there is no live feed, and the candles are then shown as delivered. */
  livePrice?: number | null;
  /** The reader's filled trades on this market, drawn as dots on the candles
   *  that contain them. */
  fills?: ChartFill[];
  /** The reader's OPEN limit orders on this market (`time` = unix seconds the
   *  order was placed), drawn as blue rings at their limit price. An order
   *  that fills moves from here to `fills`. */
  orders?: ChartOrder[];
  /** What a fill's size counts ("BTC"), for the dot's readout. Optional: the
   *  size is shown bare without it. */
  fillUnit?: string;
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
  const dots = (avoid?: Rect[]) =>
    (fills && fills.length > 0) || (orders && orders.length > 0) ? (
      <FillDots adapter={adapter} bars={bars} fills={fills ?? NO_FILLS} orders={orders} unit={fillUnit} avoid={avoid} />
    ) : null;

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
    // Liquidations is not the chart's to draw from candles: it is taken out
    // of the list MaxChart switches its series on.
    const drawn = toolState.tools.filter((k) => k !== "liquidations" && bars.length >= CHART_TOOL_MIN_BARS[k]);
    const clusters = toolState.tools.includes("liquidations") ? (liquidations?.clusters ?? null) : null;
    return (
      <>
        <MaxChart
          bars={bars}
          tools={drawn}
          view={toolState.view}
          liveMode={liveMode}
          livePrice={livePrice}
          showTimeAxis={!compact}
          includePrices={zonePrices}
          onAdapter={setAdapter}
          underlay={
            clusters ? (
              <LiquidationUnderlay
                adapter={adapter}
                clusters={clusters}
                estimated={liquidations?.estimated ?? true}
                range={liquidations?.range}
                unit={liquidations?.unit}
                source={liquidations?.source}
                cornerWidth={TOOLS_CORNER_WIDE_W}
              />
            ) : null
          }
          // Inside the price pane, so the overlay never spills onto the RSI /
          // MACD panes and its box is the box the adapter measures.
          overlay={
            <>
              <OverlayLayer adapter={adapter} compact={compact} />
              {dots(liquidations ? TOOLS_CORNER_WIDE : TOOLS_CORNER)}
            </>
          }
        />
        {/* One row in the corner: the tools extender, then Liquidations to its
            right. The row is only as large as the two triggers; each menu
            drops from its own trigger. ChartTools pins itself when it stands
            alone, so in the row it is told to stand in the flow. */}
        {liquidations ? (
          <div className="absolute left-2 top-2 z-10 flex items-start gap-1">
            <ChartTools barCount={bars.length} className="relative left-0 top-0 z-auto" />
            <LiquidationTools
              estimated={liquidations.estimated}
              range={liquidations.range}
              onRange={liquidations.onRange}
              recorded={liquidations.recorded}
            />
          </div>
        ) : (
          <ChartTools barCount={bars.length} />
        )}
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
        liveMode={liveMode}
        livePrice={livePrice}
      />
      <OverlayLayer adapter={adapter} compact={compact} />
      {/* No panes on this path, so the stage's box is the price pane's. */}
      {dots()}
      {children?.(adapter)}
    </>
  );
}
