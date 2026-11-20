"use client";
// The chart inside the pre-trade card. It draws the SAME prices the checks
// ran on (CheckResult.levels), so what the reader sees is what was graded:
//   • the 50-candle average  → "With the trend"
//   • the stop line and the red band from entry to stop → "Stop loss",
//     "Where I would be wrong", and the risk half of "At least 2:1"
//   • the target line and the green band from entry to target → the reward half
//   • possible entry zones, where the surface has detections (context only)
// Size risk, liquidity and news have no price to draw, so they stay in the list.
// The candles come from whatever feed the host passes in — it holds no data
// source of its own. Same engine and colours as the standalone chart.
import { useCallback, useEffect, useRef, useState } from "react";
import {
  CrosshairMode,
  LineStyle,
  createChart,
  type AutoscaleInfo,
  type IChartApi,
  type IPriceLine,
  type ISeriesApi,
  type UTCTimestamp,
} from "lightweight-charts";
import { cn } from "../host";
import { COLOR, PILL_OFF, PILL_ON } from "../tokens";
import { fmtPrice } from "../format";
import type { Bar, Zone } from "../types";
import { TREND_WINDOW, type CheckResult } from "./riskCheck";

export type ChartView = "candles" | "line";
const VIEW_KEY = "maxai:pretrade-chart-view";
const TREND_COLOR = "#38bdf8";
/** Candles kept in view; the reader can still pan and zoom. */
const VISIBLE_BARS = 80;

function trendAverage(bars: Bar[]) {
  let sum = 0;
  return bars.map((b, i) => {
    sum += b.close;
    if (i >= TREND_WINDOW) sum -= bars[i - TREND_WINDOW].close;
    return { time: b.time as UTCTimestamp, value: sum / Math.min(i + 1, TREND_WINDOW) };
  });
}

interface Band {
  key: string;
  top: number;
  height: number;
  className: string;
  label?: string;
}

export default function PreTradeChart({
  bars,
  result,
  zones = [],
  live = false,
  symbol,
  compact = false,
  className,
}: {
  bars: Bar[];
  result: CheckResult;
  /** Possible entry zones from the detector, where this surface has one. */
  zones?: Zone[];
  /** True when `bars` is a live feed; false labels the chart as demo data. */
  live?: boolean;
  symbol?: string;
  compact?: boolean;
  className?: string;
}) {
  const [view, setViewState] = useState<ChartView>("candles");
  useEffect(() => {
    try {
      if (window.localStorage.getItem(VIEW_KEY) === "line") setViewState("line");
    } catch {
      // Storage can be blocked; candles is the default.
    }
  }, []);
  const setView = (v: ChartView) => {
    setViewState(v);
    try {
      window.localStorage.setItem(VIEW_KEY, v);
    } catch {
      // The choice still applies for this visit.
    }
  };

  const wrapRef = useRef<HTMLDivElement | null>(null);
  const chartRef = useRef<IChartApi | null>(null);
  const mainRef = useRef<ISeriesApi<"Candlestick"> | ISeriesApi<"Line"> | null>(null);
  const avgRef = useRef<ISeriesApi<"Line"> | null>(null);
  const linesRef = useRef<IPriceLine[]>([]);
  const fitKeyRef = useRef<string | null>(null);
  const includeRef = useRef<number[]>([]);
  const [bands, setBands] = useState<{ width: number; list: Band[] }>({ width: 0, list: [] });

  const { entry, stop, target } = result.levels;
  const ratioOk = result.ratio != null && result.ratio >= 2;
  const stopValid = result.items.find((i) => i.key === "wrong")?.pass === true;
  includeRef.current = [entry, stop, target].filter((v): v is number => v != null);
  const zoneKey = zones.map((z) => `${z.role}:${z.low}:${z.high}`).join("|");
  const zonesRef = useRef(zones);
  zonesRef.current = zones;
  const levelsRef = useRef({ entry, stop, target });
  levelsRef.current = { entry, stop, target };
  const lastRef = useRef<number | null>(null);
  lastRef.current = bars[bars.length - 1]?.close ?? null;

  // Bands are plain boxes laid over the plot, placed from the series' own
  // price-to-pixel mapping, so they track every pan, zoom, tick and resize.
  const measure = useCallback(() => {
    const el = wrapRef.current;
    const chart = chartRef.current;
    const main = mainRef.current;
    if (!el || !chart || !main) return;
    const y = (p: number | null) => (p == null ? null : main.priceToCoordinate(p));
    const h = el.clientHeight;
    const list: Band[] = [];
    const add = (key: string, a: number | null, b: number | null, className: string, label?: string) => {
      const ya = y(a);
      const yb = y(b);
      if (ya == null || yb == null) return;
      const top = Math.max(0, Math.min(ya, yb));
      const bottom = Math.min(h, Math.max(ya, yb));
      if (bottom - top < 1) return;
      list.push({ key, top, height: bottom - top, className, label });
    };
    const lv = levelsRef.current;
    add("risk", lv.entry, lv.stop, "bg-[#fb7185]/[0.10]");
    add("reward", lv.entry, lv.target, "bg-[#4ade80]/[0.10]");
    // One zone only — the possible entry zone nearest the ticket's entry (or
    // the last price) — so the chart is not striped with every detection.
    const near = lv.entry ?? lastRef.current;
    const mid = (z: Zone) => (z.low + z.high) / 2;
    const zone = zonesRef.current
      .filter((z) => z.role === "entry")
      .sort((a, b) => (near == null ? 0 : Math.abs(mid(a) - near) - Math.abs(mid(b) - near)))[0];
    if (zone)
      add("zone", zone.low, zone.high, "border-y border-dashed border-[#c9d1c9]/50 bg-white/[0.04]", "Possible entry zone");
    const width = Math.max(0, el.clientWidth - chart.priceScale("right").width());
    setBands({ width, list });
  }, []);
  const rafRef = useRef(0);
  const scheduleMeasure = useCallback(() => {
    cancelAnimationFrame(rafRef.current);
    rafRef.current = requestAnimationFrame(() => {
      measure();
      rafRef.current = requestAnimationFrame(measure);
    });
  }, [measure]);

  useEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    const chart = createChart(el, {
      width: el.clientWidth || 1,
      height: el.clientHeight || 1,
      layout: {
        background: { color: "transparent" },
        textColor: COLOR.muted,
        fontSize: 10,
        attributionLogo: true, // required by the lightweight-charts license
      },
      grid: {
        vertLines: { color: "rgba(255,255,255,0.028)" },
        horzLines: { color: "rgba(255,255,255,0.04)" },
      },
      timeScale: { visible: false, borderVisible: false },
      rightPriceScale: { borderVisible: false, scaleMargins: { top: 0.12, bottom: 0.12 } },
      crosshair: { mode: CrosshairMode.Normal },
      localization: { priceFormatter: (v: number) => fmtPrice(v).slice(1) },
    });
    chartRef.current = chart;
    const autoscaleInfoProvider = (original: () => AutoscaleInfo | null) => {
      const info = original();
      if (!info?.priceRange || includeRef.current.length === 0) return info;
      return {
        ...info,
        priceRange: {
          minValue: Math.min(info.priceRange.minValue, ...includeRef.current),
          maxValue: Math.max(info.priceRange.maxValue, ...includeRef.current),
        },
      };
    };
    const shared = {
      priceLineVisible: true,
      priceLineColor: COLOR.up,
      priceLineStyle: LineStyle.Dashed,
      priceLineWidth: 1 as const,
      lastValueVisible: true,
      priceFormat: { type: "price" as const, minMove: 0.00000001, precision: 8 },
      autoscaleInfoProvider,
    };
    mainRef.current =
      view === "candles"
        ? chart.addCandlestickSeries({
            ...shared,
            upColor: COLOR.up,
            downColor: COLOR.down,
            borderUpColor: COLOR.up,
            borderDownColor: COLOR.down,
            wickUpColor: COLOR.up,
            wickDownColor: COLOR.down,
          })
        : chart.addLineSeries({ ...shared, color: COLOR.up, lineWidth: 2, crosshairMarkerVisible: false });
    avgRef.current = chart.addLineSeries({
      color: TREND_COLOR,
      lineWidth: 1,
      priceLineVisible: false,
      lastValueVisible: false,
      crosshairMarkerVisible: false,
    });
    const ro = new ResizeObserver(() => {
      chart.applyOptions({ width: el.clientWidth, height: el.clientHeight });
      scheduleMeasure();
    });
    ro.observe(el);
    chart.timeScale().subscribeVisibleLogicalRangeChange(scheduleMeasure);
    return () => {
      cancelAnimationFrame(rafRef.current);
      ro.disconnect();
      chart.remove();
      chartRef.current = null;
      mainRef.current = null;
      avgRef.current = null;
      linesRef.current = [];
      fitKeyRef.current = null;
    };
  }, [view, scheduleMeasure]);

  // Candles in. Runs on every live tick; only a new market or timeframe
  // resets the view, so a tick never undoes the reader's pan or zoom.
  useEffect(() => {
    const chart = chartRef.current;
    const main = mainRef.current;
    if (!chart || !main) return;
    if (view === "candles") {
      (main as ISeriesApi<"Candlestick">).setData(
        bars.map((b) => ({ time: b.time as UTCTimestamp, open: b.open, high: b.high, low: b.low, close: b.close }))
      );
    } else {
      (main as ISeriesApi<"Line">).setData(bars.map((b) => ({ time: b.time as UTCTimestamp, value: b.close })));
    }
    avgRef.current?.setData(trendAverage(bars));
    const key = `${view}:${bars[0]?.time}:${bars[1]?.time}:${Math.round(Math.log10(bars[0]?.close || 1) * 4)}`;
    if (fitKeyRef.current !== key && bars.length > 0) {
      fitKeyRef.current = key;
      chart.timeScale().setVisibleLogicalRange({
        from: Math.max(0, bars.length - VISIBLE_BARS),
        to: bars.length + 2,
      });
    }
    scheduleMeasure();
  }, [bars, view, scheduleMeasure]);

  // Entry, stop and target lines — the ticket's own prices, as graded.
  useEffect(() => {
    const main = mainRef.current;
    if (!main) return;
    for (const l of linesRef.current) main.removePriceLine(l);
    const mk = (price: number | null, color: string, title: string, style: LineStyle) =>
      price == null
        ? null
        : main.createPriceLine({ price, color, lineWidth: 1, lineStyle: style, axisLabelVisible: true, title });
    linesRef.current = [
      mk(entry, COLOR.soft, "Entry", LineStyle.Dotted),
      mk(stop, COLOR.rose, stopValid ? "Stop" : "Stop · wrong side", LineStyle.Solid),
      mk(
        target,
        ratioOk ? COLOR.up : COLOR.rose,
        result.ratio == null ? "Target" : `Target · ${result.ratio.toFixed(1)}:1`,
        LineStyle.Solid
      ),
    ].filter((l): l is IPriceLine => l != null);
    chartRef.current?.priceScale("right").applyOptions({ autoScale: true });
    scheduleMeasure();
  }, [entry, stop, target, stopValid, ratioOk, result.ratio, view, zoneKey, scheduleMeasure]);

  const last = bars[bars.length - 1]?.close ?? null;
  const trend = result.items.find((i) => i.key === "trend");
  const legend: [string, string, boolean][] = [
    [TREND_COLOR, `${TREND_WINDOW}-candle average`, true],
    [COLOR.soft, "Entry", entry != null],
    [COLOR.rose, "Stop", stop != null],
    [ratioOk ? COLOR.up : COLOR.rose, "Target", target != null],
    ["#c9d1c9", "Possible entry zone", zones.some((z) => z.role === "entry")],
  ];

  return (
    <div className={className}>
      <div className="flex items-center justify-between gap-2">
        <span className="flex min-w-0 items-baseline gap-1.5">
          {symbol && <span className="truncate text-[11px] font-bold text-white">{symbol}</span>}
          <span className="text-[13px] font-extrabold tabular-nums text-white">{fmtPrice(last)}</span>
          <span className="flex items-center gap-1 text-[9px] font-bold uppercase tracking-wide text-[#8b938b]">
            <span
              className={cn("h-1.5 w-1.5 rounded-full", live ? "animate-pulse bg-[#4ade80]" : "bg-[#646c64]")}
            />
            {live ? "Live" : "Demo"}
          </span>
        </span>
        <span
          role="group"
          aria-label="Chart view"
          className="inline-flex shrink-0 items-center gap-0.5 rounded-lg border border-[#232723] bg-[#0e100e] p-0.5"
        >
          {(["candles", "line"] as const).map((v) => (
            <button
              key={v}
              type="button"
              aria-pressed={view === v}
              onClick={() => setView(v)}
              className={cn(
                "h-6 rounded-md px-2 text-[10.5px] font-bold capitalize transition-colors duration-150",
                view === v ? PILL_ON : PILL_OFF
              )}
            >
              {v}
            </button>
          ))}
        </span>
      </div>
      <div className={cn("relative mt-1.5", compact ? "h-[130px]" : "h-[170px]")}>
        <div ref={wrapRef} className="absolute inset-0" />
        {/* Risk and reward bands, and entry zones. Never catches the pointer. */}
        <div
          className="pointer-events-none absolute inset-y-0 left-0 overflow-hidden"
          style={{ width: bands.width }}
          aria-hidden
        >
          {bands.list.map((b) => (
            <div
              key={b.key}
              className={cn("absolute inset-x-0", b.className)}
              style={{ top: b.top, height: b.height }}
            >
              {b.label && b.height >= 12 && (
                <span className="absolute left-1 top-0 text-[8.5px] font-bold uppercase tracking-wide text-[#c9d1c9]/80">
                  {b.label}
                </span>
              )}
            </div>
          ))}
        </div>
        {bars.length === 0 && (
          <p className="absolute inset-0 flex items-center justify-center text-[11.5px] text-[#8b938b]">
            Waiting for candles…
          </p>
        )}
      </div>
      <p className="mt-1 flex flex-wrap gap-x-2.5 gap-y-0.5 text-[9.5px] font-semibold text-[#8b938b]">
        {legend
          .filter(([, , on]) => on)
          .map(([color, label]) => (
            <span key={label} className="flex items-center gap-1">
              <span className="h-[2px] w-2.5 rounded-full" style={{ background: color }} />
              {label}
            </span>
          ))}
        {trend?.pass != null && (
          <span className={trend.pass ? "text-[#c9d1c9]" : "text-[#fb7185]"}>
            {trend.pass ? "With the trend" : "Against the trend"}
          </span>
        )}
      </p>
    </div>
  );
}
