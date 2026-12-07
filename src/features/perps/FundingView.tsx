"use client";
// The chart's FUNDING VIEW (founder, 2026-12-06), and the Price | Funding
// switch that swaps the chart for it.
//
// The switch sits at the right of the chart's header, before the Max AI
// controls. Funding lays this view over the chart, under the header row: the
// market's funding rate as ONE GREEN LINE — a stroke, no bars and nothing
// filled under it — a point for each period of the view's own timeframe
// (funding.ts). Above the line at zero longs paid shorts over that period;
// below it shorts paid longs. The price chart stays mounted under it, not
// drawn (ChartStage's `chartHidden`), so its pan, zoom and scale are there
// when Price is picked again.
//
// THE VIEW'S OWN TIMEFRAME is the row at its top left: 1h, 8h, 1d, the one in
// use filled. A pick redraws the funding view alone. A pick in the chart's
// timeframe box moves the row to the timeframe that goes with the candles
// (the tab does that; funding.ts fundingFrameFor). Beside the row the view
// gives the period under the pointer, or the latest one: its rate, and what
// that rate comes to over a year. The sign is written out; the colour only
// repeats it.
//
// The rates are MAINNET's, like the strip's hourly funding figure: read-only
// public history (useFundingHistory). This view is not Max AI output: a
// non-subscriber gets it too. Nothing here is a control that could send.
//
// This file must never: draw analysis, read an account, or be shown without
// the venue's own figures (no history is "no funding history", never a
// made-up line).
import { useEffect, useRef, useState } from "react";
import { CrosshairMode, LineStyle, createChart, type IChartApi, type ISeriesApi, type UTCTimestamp } from "lightweight-charts";
import { cn } from "@/features/max-ai/host";
import { chartFontSize } from "@/features/max-ai/standalone/chartFont";
import { COLOR } from "@/features/max-ai/tokens";
import { CHART_TOOLS_FOCUS } from "@/features/max-ai/standalone/ChartTools";
import { chartTickMarkFormatter, chartTimeFormatter } from "@/features/max-ai/standalone/chartTime";
import { FUNDING_FRAMES, fundingApr, fundingPct, type FundingFrame, type FundingPeriod } from "./funding";
import { useFundingHistory } from "./useFundingHistory";
import type { ReadoutStore } from "@/features/max-ai/standalone/readoutStore";
import type { FundingReadout } from "./ChartLegendStrip";

export type ChartViewKind = "price" | "funding";

/** The switch's width until ChartStage has measured the header's right end:
 *  two pills in the corner row's chip. */
export const CHART_VIEW_SWITCH_W = 116;

// One chip for both groups of pills (the switch and the view's timeframe
// row): the corner row's height, border and backdrop, the pill in use filled.
const GROUP = "flex h-7 shrink-0 items-center gap-0.5 rounded-lg border border-[#232723] bg-[#151815]/90 p-0.5 backdrop-blur-sm";
const pill = (on: boolean) =>
  cn(
    "h-[22px] rounded-md px-2 text-[11px] font-bold tabular-nums transition",
    on ? "bg-[#1e221e] text-white" : "text-[#8b938b] hover:text-white",
    CHART_TOOLS_FOCUS
  );

/** Price | Funding. */
export function ChartViewSwitch({ view, onView }: { view: ChartViewKind; onView: (next: ChartViewKind) => void }) {
  return (
    <div role="group" aria-label="Chart view" data-chart-view={view} className={GROUP}>
      <button type="button" aria-pressed={view === "price"} onClick={() => onView("price")} className={pill(view === "price")}>
        Price
      </button>
      <button type="button" aria-pressed={view === "funding"} onClick={() => onView("funding")} className={pill(view === "funding")}>
        Funding
      </button>
    </div>
  );
}

/** Room left clear above the highest rate, so the line passes under the
 *  timeframe row (28px tall, at the view's top). */
const HEAD_PX = 44;

const pct4 = (v: number) => `${v < 0 ? "−" : ""}${Math.abs(v).toFixed(4)}%`;

export function FundingView({
  coin,
  frame,
  onFrame,
  top = 0,
  scale = 1,
  readout,
}: {
  /** Where the view writes the period under the pointer (or the latest), for
   *  the page's token metrics strip. With it the view does not print the
   *  readout beside its own buttons: the strip is where the mockup has it. */
  readout?: ReadoutStore<FundingReadout | null>;
  /** The factor the page is drawn at (pageScale.ts; 1 = as designed). The
   *  view is in the chart's stage, which is never zoomed, so its own type
   *  and its row of buttons take the factor here. */
  scale?: number;
  /** The market on screen. */
  coin: string | null;
  frame: FundingFrame;
  onFrame: (next: FundingFrame) => void;
  /** How far down the chart's stage the view starts: under the header row. */
  top?: number;
}) {
  const { periods, state } = useFundingHistory(coin, frame, true);
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const chartRef = useRef<IChartApi | null>(null);
  const seriesRef = useRef<ISeriesApi<"Line"> | null>(null);
  const periodsRef = useRef<FundingPeriod[]>(periods);
  periodsRef.current = periods;
  /** The period under the pointer (its start, unix seconds), or null. */
  const [hover, setHover] = useState<number | null>(null);

  // The chart: created once for the life of the view.
  useEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    const chart = createChart(el, {
      width: el.clientWidth || 1,
      height: el.clientHeight || 1,
      layout: {
        background: { color: "transparent" },
        textColor: COLOR.muted,
        fontSize: 11,
        attributionLogo: true, // required by the lightweight-charts license; the price chart's is not drawn while this view is up
      },
      grid: {
        vertLines: { color: "rgba(255,255,255,0.028)" },
        horzLines: { color: "rgba(255,255,255,0.04)" },
      },
      timeScale: { borderVisible: false, timeVisible: true, secondsVisible: false, rightOffset: 11, tickMarkFormatter: chartTickMarkFormatter },
      rightPriceScale: { borderVisible: false },
      crosshair: { mode: CrosshairMode.Normal },
      localization: { priceFormatter: pct4, timeFormatter: chartTimeFormatter },
    });
    const series = chart.addLineSeries({
      color: COLOR.up,
      lineWidth: 2,
      priceLineVisible: false,
      lastValueVisible: true,
      crosshairMarkerVisible: false,
      priceFormat: { type: "custom", formatter: pct4, minMove: 0.0001 },
      // The line at zero is always in view: a rate reads against it.
      autoscaleInfoProvider: (original: () => { priceRange: { minValue: number; maxValue: number } | null } | null) => {
        const info = original();
        if (!info?.priceRange) return info;
        return {
          ...info,
          priceRange: { minValue: Math.min(0, info.priceRange.minValue), maxValue: Math.max(0, info.priceRange.maxValue) },
        };
      },
    });
    series.createPriceLine({
      price: 0,
      color: "rgba(139,147,139,0.5)",
      lineWidth: 1,
      lineStyle: LineStyle.Solid, // dashes are kept for the live-price line
      axisLabelVisible: false,
      title: "",
    });
    chartRef.current = chart;
    seriesRef.current = series;
    const size = () => {
      const h = el.clientHeight || 1;
      chart.applyOptions({ width: el.clientWidth || 1, height: h });
      chart.priceScale("right").applyOptions({ scaleMargins: { top: Math.min(0.45, HEAD_PX / h), bottom: 0.08 } });
    };
    const ro = new ResizeObserver(size);
    ro.observe(el);
    size();
    const onMove = (param: { time?: unknown }) => setHover(typeof param.time === "number" ? param.time : null);
    chart.subscribeCrosshairMove(onMove);
    return () => {
      chart.unsubscribeCrosshairMove(onMove);
      ro.disconnect();
      chart.remove();
      chartRef.current = null;
      seriesRef.current = null;
    };
  }, []);

  // The type's size: the page's factor (chartFont.ts).
  useEffect(() => {
    chartRef.current?.applyOptions({ layout: { fontSize: chartFontSize(scale) } });
  }, [scale]);

  // The line: the timeframe's periods, all of them in view.
  const dataKey = `${coin}:${frame}:${periods.length}:${periods[0]?.time ?? 0}:${periods[periods.length - 1]?.time ?? 0}:${periods[periods.length - 1]?.rate ?? 0}`;
  const fitKey = `${coin}:${frame}`;
  const fitted = useRef<string | null>(null);
  useEffect(() => {
    const series = seriesRef.current;
    const chart = chartRef.current;
    if (!series || !chart) return;
    const data = periodsRef.current;
    series.setData(data.map((p) => ({ time: p.time as UTCTimestamp, value: p.rate * 100 })));
    // Fitted when the market or the timeframe changes, and as its periods
    // arrive; a new hour later (the count unchanged) leaves the reader's view
    // alone.
    const want = `${fitKey}:${data.length}`;
    if (data.length > 0 && fitted.current !== want) {
      chart.timeScale().fitContent();
      fitted.current = want;
    }
    // Keyed on what the periods are (dataKey), not on their array.
  }, [dataKey, fitKey]);

  const shown = (hover != null ? periods.find((p) => p.time === hover) : null) ?? periods[periods.length - 1] ?? null;
  const tone = shown && shown.rate < 0 ? "text-[#dd6b76]" : "text-[#4ade80]";
  // The page's strip reads the same period; nothing once the view is gone.
  const shownRate = shown ? shown.rate : null;
  useEffect(() => {
    if (!readout) return;
    readout.set(shownRate == null ? null : { rate: shownRate, frame });
  }, [readout, shownRate, frame]);
  useEffect(() => {
    if (!readout) return;
    return () => readout.set(null);
  }, [readout]);

  return (
    <div data-funding-view={frame} className="absolute inset-x-0 bottom-0 bg-[#151815]" style={{ top }}>
      <div ref={wrapRef} role="img" aria-label={`${coin ?? "Market"}, funding rate, ${frame} periods`} className="absolute inset-0" />
      <div
        className="pointer-events-none absolute left-2 top-0 z-10 flex items-center gap-2.5"
        style={scale < 1 ? { zoom: scale } : undefined}
      >
        <div role="group" aria-label="Funding timeframe" className={cn(GROUP, "pointer-events-auto")}>
          {FUNDING_FRAMES.map((f) => (
            <button key={f} type="button" aria-pressed={f === frame} onClick={() => onFrame(f)} className={pill(f === frame)}>
              {f}
            </button>
          ))}
        </div>
        {shown && !readout && (
          <p className="whitespace-nowrap text-[11px] font-medium tabular-nums text-[#8b938b]">
            Funding <span className={cn("font-semibold", tone)}>{fundingPct(shown.rate)}</span>
            <span className="ml-1.5">APR</span> <span className={cn("font-semibold", tone)}>{fundingPct(fundingApr(shown.rate, frame), 2)}</span>
          </p>
        )}
      </div>
      {state !== "ready" && (
        <p className="pointer-events-none absolute inset-0 flex items-center justify-center text-[12px] text-[#8b938b]">
          {state === "loading" ? "Loading funding…" : state === "error" ? "The funding history could not be read." : "No funding history for this market."}
        </p>
      )}
    </div>
  );
}
