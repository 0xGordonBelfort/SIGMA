"use client";
// The standalone chart. Same engine and the same options as Sigma's expanded
// trading view (tradeViewV2/Tv2Chart.tsx): lightweight-charts, transparent
// background, #8b938b axis text at 11px, the faint white grid, #4ade80 /
// #dd6b76 candles with a dashed last-price line and a bottom volume band.
// It hands a ChartAdapter up so the Max AI overlay can draw on it.
import { useEffect, useRef } from "react";
import {
  CrosshairMode,
  LineStyle,
  createChart,
  type AutoscaleInfo,
  type IChartApi,
  type ISeriesApi,
  type UTCTimestamp,
} from "lightweight-charts";
import type { Bar, ChartAdapter } from "../types";
import { COLOR } from "../tokens";
import { fmtPrice } from "../format";
import { createLightweightAdapter } from "../adapters/lightweightCharts";

export const INDICATORS = [
  { key: "ema9", label: "EMA 9", color: "#eab308", period: 9 },
  { key: "ema21", label: "EMA 21", color: "#38bdf8", period: 21 },
] as const;
export type IndicatorKey = (typeof INDICATORS)[number]["key"];

function ema(bars: Bar[], period: number) {
  const k = 2 / (period + 1);
  let v = bars[0]?.close ?? 0;
  return bars.map((b) => {
    v = b.close * k + v * (1 - k);
    return { time: b.time as UTCTimestamp, value: v };
  });
}

export default function MaxChart({
  bars,
  indicators = [],
  showVolume = true,
  showTimeAxis = true,
  includePrices,
  onAdapter,
}: {
  /** Prices the y-axis must keep in view — the selected detection's zones,
   *  which usually project beyond the candles. */
  includePrices?: number[];
  bars: Bar[];
  indicators?: IndicatorKey[];
  showVolume?: boolean;
  showTimeAxis?: boolean;
  onAdapter: (adapter: ChartAdapter | null) => void;
}) {
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const chartRef = useRef<IChartApi | null>(null);
  const priceRef = useRef<ISeriesApi<"Candlestick"> | null>(null);
  const volRef = useRef<ISeriesApi<"Histogram"> | null>(null);
  const indRef = useRef<Partial<Record<IndicatorKey, ISeriesApi<"Line">>>>({});
  const onAdapterRef = useRef(onAdapter);
  onAdapterRef.current = onAdapter;
  const fitKeyRef = useRef<string | null>(null);
  const includeRef = useRef<number[]>([]);
  includeRef.current = includePrices ?? [];
  const includeKey = (includePrices ?? []).join(",");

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
        attributionLogo: true, // required by the lightweight-charts license
      },
      grid: {
        vertLines: { color: "rgba(255,255,255,0.028)" },
        horzLines: { color: "rgba(255,255,255,0.04)" },
      },
      timeScale: {
        visible: showTimeAxis,
        borderVisible: false,
        timeVisible: true,
        secondsVisible: false,
      },
      rightPriceScale: {
        borderVisible: false,
        scaleMargins: showVolume ? { top: 0.12, bottom: 0.26 } : { top: 0.12, bottom: 0.08 },
      },
      crosshair: { mode: CrosshairMode.Normal },
      localization: { priceFormatter: (v: number) => fmtPrice(v).slice(1) },
    });
    chartRef.current = chart;
    priceRef.current = chart.addCandlestickSeries({
      upColor: COLOR.up,
      downColor: COLOR.down,
      borderUpColor: COLOR.up,
      borderDownColor: COLOR.down,
      wickUpColor: COLOR.up,
      wickDownColor: COLOR.down,
      priceLineVisible: true,
      priceLineColor: COLOR.up,
      priceLineStyle: LineStyle.Dashed,
      priceLineWidth: 1,
      lastValueVisible: true,
      priceFormat: { type: "price", minMove: 0.00000001, precision: 8 },
      autoscaleInfoProvider: (original: () => AutoscaleInfo | null) => {
        const info = original();
        if (!info?.priceRange || includeRef.current.length === 0) return info;
        return {
          ...info,
          priceRange: {
            minValue: Math.min(info.priceRange.minValue, ...includeRef.current),
            maxValue: Math.max(info.priceRange.maxValue, ...includeRef.current),
          },
        };
      },
    });
    if (showVolume) {
      const vol = chart.addHistogramSeries({
        priceFormat: { type: "volume" },
        priceScaleId: "",
        lastValueVisible: false,
        priceLineVisible: false,
      });
      vol.priceScale().applyOptions({ scaleMargins: { top: 0.78, bottom: 0 } });
      volRef.current = vol;
    }
    const ro = new ResizeObserver(() => {
      chart.applyOptions({ width: el.clientWidth, height: el.clientHeight });
    });
    ro.observe(el);
    onAdapterRef.current(createLightweightAdapter(chart, () => priceRef.current));
    return () => {
      onAdapterRef.current(null);
      ro.disconnect();
      chart.remove();
      chartRef.current = null;
      priceRef.current = null;
      volRef.current = null;
      indRef.current = {};
      fitKeyRef.current = null;
    };
  }, [showVolume, showTimeAxis]);

  useEffect(() => {
    const chart = chartRef.current;
    const price = priceRef.current;
    if (!chart || !price) return;
    price.setData(
      bars.map((b) => ({
        time: b.time as UTCTimestamp,
        open: b.open,
        high: b.high,
        low: b.low,
        close: b.close,
      }))
    );
    volRef.current?.setData(
      bars.map((b) => ({
        time: b.time as UTCTimestamp,
        value: b.volume,
        color: b.close >= b.open ? "rgba(74,222,128,0.5)" : "rgba(221,107,118,0.5)",
      }))
    );
    for (const ind of INDICATORS) {
      const on = indicators.includes(ind.key);
      let s = indRef.current[ind.key];
      if (on && !s) {
        s = chart.addLineSeries({
          color: ind.color,
          lineWidth: 1,
          priceLineVisible: false,
          lastValueVisible: false,
          crosshairMarkerVisible: false,
        });
        indRef.current[ind.key] = s;
      }
      if (!on && s) {
        chart.removeSeries(s);
        delete indRef.current[ind.key];
      }
      if (on && s) s.setData(ema(bars, ind.period));
    }
    // Fit only when the SERIES changes (new market or timeframe), never on a
    // live tick — a fit on every update would undo the reader's pan and zoom.
    const key = `${bars[0]?.time}:${bars[1]?.time}:${Math.round(Math.log10(bars[0]?.close || 1) * 4)}`;
    if (fitKeyRef.current !== key) {
      fitKeyRef.current = key;
      chart.timeScale().fitContent();
    }
  }, [bars, indicators, showVolume, showTimeAxis]);

  // Re-run the autoscale when the prices to keep in view change.
  useEffect(() => {
    chartRef.current?.priceScale("right").applyOptions({ autoScale: true });
    priceRef.current?.applyOptions({});
  }, [includeKey]);

  return <div ref={wrapRef} className="absolute inset-0" />;
}
