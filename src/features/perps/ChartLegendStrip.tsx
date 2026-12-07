"use client";
// THE TOKEN METRICS STRIP: the line under the chart's toolbar row that names
// the pair and reads out one candle (chartLegend.ts has its words). The perps
// mockup's `.legend`, px for px: 16px tall, 4px under the toolbar row, 8px
// in; 11px type, 500, grey; the pair in a lighter grey at 600; each figure 1px
// after its letter at 600, green, and all of them rose on a candle that
// closed under its open. The plot starts 11px under it (PerpsTab's chartTop).
//
//   Price view     BTC/USD · 5 · Sigma  O$47,199.0 H$47,244.0 L$47,182.0
//                  C$47,218.0 $19.0 (+0.04%)
//                  the candle under the pointer, or the latest one.
//   Funding view   BTC/USD · 60 · Sigma  Funding+0.0013% APR+10.95%
//                  the period under the pointer, or the latest one.
//
// It reads the pointer from two small stores the charts write (readoutStore),
// so a pointer move re-renders this line and nothing else on the page. It
// takes no pointer itself.
import type { Bar } from "@/features/max-ai/types";
import { cn } from "@/features/max-ai/host";
import { useReadout, type ReadoutStore } from "@/features/max-ai/standalone/readoutStore";
import { legendCandle, legendDecimals, legendFrameTag, legendMove, legendPair, legendPrice } from "./chartLegend";
import { fundingApr, fundingPct, type FundingFrame } from "./funding";

/** What the funding view reads out: one period's rate, or null with none. */
export interface FundingReadout {
  rate: number;
  frame: FundingFrame;
}

const FIGURE = "ml-px font-semibold";

export function ChartLegendStrip({
  ticker,
  timeframe,
  bars,
  szDecimals,
  hover,
  funding,
  fundingFrame,
  view,
  scale = 1,
}: {
  /** The market's ticker ("BTC"). */
  ticker: string;
  /** The chart's timeframe ("5m", "LIVE"). */
  timeframe: string;
  bars: readonly Bar[];
  szDecimals: number;
  /** The time of the candle under the pointer, written by the chart. */
  hover: ReadoutStore<number | null>;
  /** The funding period under the pointer (or the latest), written by the
   *  funding view while it is up. */
  funding: ReadoutStore<FundingReadout | null>;
  fundingFrame: FundingFrame;
  view: "price" | "funding";
  /** The factor the page is drawn at (pageScale.ts). */
  scale?: number;
}) {
  const hoverTime = useReadout(hover);
  const period = useReadout(funding);
  const candle = view === "price" ? legendCandle(bars, hoverTime) : null;
  const down = view === "price" ? !!candle && candle.close < candle.open : !!period && period.rate < 0;
  const tone = down ? "text-[#dd6b76]" : "text-[#4ade80]";
  const decimals = candle ? legendDecimals(candle.close, szDecimals) : 1;
  return (
    <div
      data-chart-legend={view}
      className="pointer-events-none box-border flex h-4 items-baseline gap-1.5 overflow-hidden whitespace-nowrap px-2 text-[11px] font-medium leading-4 tabular-nums text-[#8b938b]"
      style={scale < 1 ? { zoom: scale } : undefined}
    >
      <span className="mr-0.5 font-semibold text-[#c9d1c9]">
        {legendPair(ticker)} · {legendFrameTag(view === "price" ? timeframe : fundingFrame)} · Sigma
      </span>
      {view === "price" && candle && (
        <>
          <span>
            O<b className={cn(FIGURE, tone)}>{legendPrice(candle.open, decimals)}</b>
          </span>
          <span>
            H<b className={cn(FIGURE, tone)}>{legendPrice(candle.high, decimals)}</b>
          </span>
          <span>
            L<b className={cn(FIGURE, tone)}>{legendPrice(candle.low, decimals)}</b>
          </span>
          <span>
            C<b className={cn(FIGURE, tone)}>{legendPrice(candle.close, decimals)}</b>
          </span>
          <b className={cn(FIGURE, tone)}>{legendMove(candle.open, candle.close, decimals)}</b>
        </>
      )}
      {view === "funding" && (
        <>
          <span>
            Funding<b className={cn(FIGURE, tone)}>{period ? fundingPct(period.rate) : "—"}</b>
          </span>
          <span>
            APR<b className={cn(FIGURE, tone)}>{period ? fundingPct(fundingApr(period.rate, period.frame), 2) : "—"}</b>
          </span>
        </>
      )}
    </div>
  );
}
