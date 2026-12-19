"use client";

// Tv2Chart — the REAL TradingView chart (lightweight-charts v4, the same engine
// as the rest of the app's token charts) for /trade-view-v2. It replaces the old
// hand-rolled <div> candlestick chart while keeping the exact same look: the
// vivid #4ade80 / #fb7185 palette, transparent background, faint white grid, a
// K-formatted right price scale (no bottom time axis), a dashed green last-price
// line, and pronounced Pump.fun-style volume bars. The candle data is OUR
// per-timeframe series, so the caller-"callout" avatar bubbles anchor to the
// same candles — re-mapped from the old cx(i)%/y(price)% math onto the real
// chart's coordinate system (timeScale.timeToCoordinate + series.priceToCoordinate).
//
// Loaded via a dynamic ssr:false import (see ChartPanel) so lightweight-charts
// never runs on the server — the same guard the app's TradingViewCandles uses.

import { useCallback, useEffect, useRef, useState } from "react";
import {
  createChart,
  CrosshairMode,
  LineStyle,
  PriceScaleMode,
  type IChartApi,
  type ISeriesApi,
  type CandlestickData,
  type HistogramData,
  type LineData,
  type UTCTimestamp,
} from "lightweight-charts";
import { Megaphone, Zap} from "lucide-react";
import {
  CalloutPopover,
  type SelectedCallout,
} from "@/components/launchpad/CalloutDetailModal";
import { isDemoCalloutId } from "@/lib/hearts/postCalloutHeart";
import { DiamondGlyph } from "@/components/ui/DiamondGlyph";
import {
  INDICATORS,
  TV2_SUPPLY,
  tv2Ema,
  tv2FmtK,
  tv2FmtPrice,
  tv2Rsi,
  tv2Sma,
  type ChartUi,
  type Series,
} from "./TradeViewV2";
import { useTv2Display, useTv2Launch } from "./tokenContext";

// "when they called" — from the REAL call timestamp. This used to be derived
// from the bubble's normalized position along the series against a hardcoded
// 12h span, so a call made 8 months ago read "8h ago" on the 1Y range while the
// Recent-callouts card beside it showed the true age.
function tv2CalledAgo(iso: string | undefined): string | null {
  if (!iso) return null;
  const ms = new Date(iso).getTime();
  if (!Number.isFinite(ms)) return null;
  const s = Math.max(0, Math.floor((Date.now() - ms) / 1000));
  if (s < 60) return `${s}s ago`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m ago`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h}h ago`;
  return `${Math.floor(h / 24)}d ago`;
}

const AVATAR = 26; // callout avatar size (px)
const STACK_GAP = 36; // vertical gap between same-candle stacked bubbles (#3: roomier)
// Bubbles render ABOVE their anchor (-100% - stack*GAP), so an unclamped
// near-peak anchor pushed them over the OHLC legend block (~64px tall) and
// clean off the pane. Clamp anchors so the highest rendered pixel stays
// below the legend (founder 2026-08-10).
const TOP_GUARD = 64;
const BAR_INTERVAL = 3600; // synthetic seconds/candle — the time axis is hidden
// Up = the exact left-sidebar-nav green (Tailwind green-400). Down = red with
// the brightness toned down (softer than #fb7185). Volume bars get lower opacity
// (a slight transparency, like normal volume bars).
const UP = "#4ade80";
const DOWN = "#dd6b76";
const UP_VOL = "rgba(74,222,128,0.5)";
const DOWN_VOL = "rgba(221,107,118,0.5)";

export interface Tv2ChartHandle {
  chart: IChartApi;
  getPriceSeries: () => ISeriesApi<"Candlestick"> | ISeriesApi<"Area"> | null;
  /** The synthetic bar times this chart is drawing, in candle order. */
  getTimes: () => number[];
}

interface Placed {
  co: Series["callouts"][number]["co"];
  i: number;
  stack: number;
  x: number;
  y: number;
  /** The called-at market cap (candle high), captured at compute time from the
   *  in-sync series so the render never indexes series.candles[i] with an index
   *  that may be stale after a timeframe switch (shorter series). */
  calledAt: number;
}

export default function Tv2Chart({
  series,
  ui,
  tradeMarks,
  wheelScrollsPage = false,
  onChartHandle,
}: {
  /** Optional, additive (design/max-ai-standalone): hands the live chart to an
   *  overlay that needs time/price → pixel mapping — the flagged Max AI
   *  widget. Called with null when the chart is torn down. Unset on every
   *  existing mount, so nothing changes for them. */
  onChartHandle?: (handle: Tv2ChartHandle | null) => void;
  series: Series;
  ui: ChartUi;
  /** This session's fills, pinned to the candles (founder 2026-08-16). Same
   *  contract as TradingViewCandles' `ChartTradeMark`: a TIME and a side, never
   *  a fill price — y is the value this chart was drawing then.
   *
   *  ⚠️ IMPLEMENTED HERE **AS WELL AS** IN TradingViewCandles, and it has to
   *  be. ChartSurface renders TWO different engines — line goes to
   *  TradingViewCandles, candles + a resolved launch goes to the dock card and
   *  lands here — so a mark built in only one of them vanishes the moment the
   *  reader flips chart type. */
  tradeMarks?: { id: string; at: number; side: "buy" | "sell"; label?: string }[];
  /** Set on a mount that lives inside a SCROLLING page (the expanded
   *  /trade-view-v2 view). lightweight-charts calls preventDefault() on every
   *  wheel event over the chart while its mouseWheel handlers are on, so on a
   *  page whose chart card fills most of the fold the wheel is swallowed and
   *  the document cannot scroll to the cards below it. This frees the wheel —
   *  and ONLY the wheel: drag-to-pan, pinch, axis-drag scaling and
   *  double-click reset all stay on. Default false, so the fixed-height
   *  mounts (dock ticket, live room, swap panel) keep wheel zoom exactly as
   *  it is. Same opt-in TradingViewCandles carries as `wheelScrollsPage`. */
  wheelScrollsPage?: boolean;
}) {
  const TOKEN = useTv2Display();
  // Emoji fallback for the creator-perch bubble when the token has no art.
  const launch = useTv2Launch();
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const onChartHandleRef = useRef(onChartHandle);
  onChartHandleRef.current = onChartHandle;
  const chartRef = useRef<IChartApi | null>(null);
  const priceRef = useRef<ISeriesApi<"Candlestick"> | ISeriesApi<"Area"> | null>(null);
  const volRef = useRef<ISeriesApi<"Histogram"> | null>(null);
  const indRef = useRef<Record<string, ISeriesApi<"Line"> | null>>({});
  // Latest series data in a ref so the timeScale subscription (set up once per
  // chart build) always reads fresh candles after a timeframe switch.
  const dataRef = useRef<{
    candles: Series["candles"];
    callouts: Series["callouts"];
    peak: number;
    times: UTCTimestamp[];
  }>({ candles: [], callouts: [], peak: 0, times: [] });

  /** Marks read through a ref for the same reason the series data is: the
   *  chart's own range/resize subscriptions call `reposition` long after the
   *  closure that registered it was created. */
  const marksRef = useRef(tradeMarks ?? []);
  marksRef.current = tradeMarks ?? [];
  const [placedMarks, setPlacedMarks] = useState<
    { id: string; side: "buy" | "sell"; label?: string; x: number; y: number }[]
  >([]);

  const [placed, setPlaced] = useState<Placed[]>([]);
  const [creator, setCreator] = useState<{ x: number; y: number } | null>(null);
  const [hoverId, setHoverId] = useState<string | null>(null);
  const [selected, setSelected] = useState<SelectedCallout | null>(null);

  const { chartType, showVolume, showGrid, crosshair, indicators, showBubbles, priceMode, scaleMode } = ui;
  const CLOSE = series.close;
  // Axis formatter follows the Price/MCap toggle (same data, relabelled units).
  // Real circulating supply (indexer cap/price), not the 1e9 fixture constant.
  const supply =
    TOKEN.priceUsd > 0 && TOKEN.marketCapUsd > 0
      ? TOKEN.marketCapUsd / TOKEN.priceUsd
      : TV2_SUPPLY;
  const priceFormatter = (v: number) =>
    priceMode ? tv2FmtPrice(v / supply) : tv2FmtK(v);

  // Re-map every callout (+ the creator perch) to pixel coordinates on the real
  // chart. Reads from dataRef so it stays correct when called from the chart's
  // range/resize subscriptions after a timeframe change.
  const lastFitRef = useRef<unknown>(null);
  const reposition = useCallback(() => {
    const chart = chartRef.current;
    const priceSeries = priceRef.current;
    const { candles, callouts, peak, times } = dataRef.current;
    if (!chart || !priceSeries || times.length === 0) {
      setPlaced([]);
      setCreator(null);
      setPlacedMarks([]);
      return;
    }
    const ts = chart.timeScale();
    const at = (i: number, price: number): { x: number; y: number } | null => {
      const x = ts.timeToCoordinate(times[i]);
      const y = priceSeries.priceToCoordinate(price);
      return x == null || y == null ? null : { x, y };
    };
    const next: Placed[] = [];
    for (const { i, co, stack } of callouts) {
      if (!candles[i]) continue; // defensive: index must be in range
      const p = at(i, candles[i].high);
      if (p)
        next.push({
          co,
          i,
          stack,
          x: p.x,
          // Anchor floor: rendered top = y − AVATAR − stack·GAP must clear
          // the legend block.
          y: Math.max(p.y, TOP_GUARD + AVATAR + stack * STACK_GAP),
          calledAt: candles[i].high,
        });
    }
    setPlaced(next);
    const perch = candles[peak] ? at(peak, candles[peak].high) : null;
    setCreator(
      perch ? { x: perch.x, y: Math.max(perch.y, TOP_GUARD + AVATAR) } : null
    );

    /* ── FILLS, ON THE CANDLES ────────────────────────────────────────────
       Snapped to the bar whose window contains the fill: lightweight-charts
       only has coordinates for times it holds data for, so an arbitrary ms
       maps nowhere. A fill outside the drawn range is DROPPED, never clamped
       to an edge — an edge would put it at a time it did not happen. */
    const step =
      times.length > 1 ? Number(times[1]) - Number(times[0]) : 3600;
    const t0 = Number(times[0]);
    const marksOut: {
      id: string;
      side: "buy" | "sell";
      label?: string;
      x: number;
      y: number;
    }[] = [];
    for (const m of marksRef.current) {
      const secs = Math.floor(m.at / 1000);
      const idx = Math.round((secs - t0) / step);
      if (idx < 0 || idx >= times.length || !candles[idx]) continue;
      const p = at(idx, candles[idx].close);
      if (!p) continue;
      marksOut.push({ id: m.id, side: m.side, label: m.label, x: p.x, y: p.y });
    }
    setPlacedMarks(marksOut);
  }, []);

  // Build the chart engine. Rebuilt only when the series TYPE or volume toggle
  // changes (grid/crosshair are applied live below without a rebuild).
  useEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    const chart = createChart(el, {
      width: el.clientWidth || 1,
      height: el.clientHeight || 1,
      layout: {
        background: { color: "transparent" },
        textColor: "#8b938b",
        fontSize: 11,
        attributionLogo: true, // required by the lightweight-charts license
      },
      grid: {
        vertLines: { color: "rgba(255,255,255,0.028)", visible: showGrid },
        horzLines: { color: "rgba(255,255,255,0.04)", visible: showGrid },
      },
      // No bottom time axis — matches the old static chart (footer owns ranges).
      timeScale: { visible: false, borderVisible: false },
      rightPriceScale: {
        borderVisible: false,
        visible: true,
        scaleMargins:
          showVolume && chartType !== "line"
            ? { top: 0.08, bottom: 0.26 }
            : { top: 0.08, bottom: 0.08 },
      },
      crosshair: crosshair
        ? { mode: CrosshairMode.Normal }
        : {
            vertLine: { visible: false, labelVisible: false },
            horzLine: { visible: false, labelVisible: false },
          },
      // Wheel/touch pan + zoom ON (founder 2026-08-10: the chart wasn't
      // scrollable at all — both were hard-disabled). vertTouchDrag stays
      // off so touch page-scrolling over the chart still works.
      //
      // `wheelScrollsPage` is the ONE amendment (founder 2026-08-12: "make
      // the page scrollable so all features and metrics are visible"). A
      // pane widget preventDefault()s any wheel event it handles, so with
      // BOTH mouseWheel flags on the chart ate every wheel tick over its
      // canvas — 46% of the fold at 1440×790 — and the document could not
      // reach About / Holders / Audit / Recent callouts. Both flags have to
      // drop together: lightweight-charts routes deltaX through
      // handleScroll.mouseWheel and deltaY through handleScale.mouseWheel,
      // and a trackpad swipe carries both, so leaving either on re-arms the
      // preventDefault. This is exactly TradingViewCandles' wheelScrollsPage
      // config; every other pan/zoom affordance is untouched, and the
      // fixed-height mounts (default false) keep wheel zoom.
      handleScroll: {
        mouseWheel: !wheelScrollsPage,
        pressedMouseMove: true,
        horzTouchDrag: true,
        vertTouchDrag: false,
      },
      handleScale: {
        mouseWheel: !wheelScrollsPage,
        pinch: true,
        axisPressedMouseMove: true,
        axisDoubleClickReset: true,
      },
      localization: { priceFormatter },
    });
    chartRef.current = chart;

    if (chartType === "line") {
      priceRef.current = chart.addAreaSeries({
        lineColor: UP,
        topColor: "rgba(74,222,128,0.20)",
        bottomColor: "rgba(74,222,128,0)",
        lineWidth: 2,
        priceLineVisible: true,
        priceLineColor: UP,
        priceLineStyle: LineStyle.Dashed,
        lastValueVisible: true,
        crosshairMarkerVisible: crosshair,
      });
    } else {
      priceRef.current = chart.addCandlestickSeries({
        upColor: UP,
        downColor: DOWN,
        borderUpColor: UP,
        borderDownColor: DOWN,
        wickUpColor: UP,
        wickDownColor: DOWN,
        priceLineVisible: true,
        priceLineColor: UP,
        priceLineStyle: LineStyle.Dashed,
        priceLineWidth: 1,
        lastValueVisible: true,
      });
      if (showVolume) {
        const vol = chart.addHistogramSeries({
          priceFormat: { type: "volume" },
          priceScaleId: "", // overlay scale, no visible axis
        });
        // Pronounced Pump.fun-style band pinned to the bottom ~22% (#2).
        vol.priceScale().applyOptions({ scaleMargins: { top: 0.78, bottom: 0 } });
        volRef.current = vol;
      }
    }

    chart.timeScale().subscribeVisibleTimeRangeChange(reposition);
    const ro = new ResizeObserver(() => {
      const c = wrapRef.current;
      const ch = chartRef.current;
      if (!c || !ch) return;
      ch.applyOptions({ width: c.clientWidth, height: c.clientHeight });
      reposition();
    });
    ro.observe(el);
    onChartHandleRef.current?.({
      chart,
      getPriceSeries: () => priceRef.current,
      getTimes: () => dataRef.current.times.map(Number),
    });

    return () => {
      onChartHandleRef.current?.(null);
      ro.disconnect();
      chart.timeScale().unsubscribeVisibleTimeRangeChange(reposition);
      chart.remove();
      chartRef.current = null;
      priceRef.current = null;
      volRef.current = null;
      indRef.current = {};
      // The next chart INSTANCE must fit once even when the series object is
      // unchanged (Volume/Candles toggle rebuilds the chart; without this the
      // fresh instance sat at library-default zoom, right-anchored).
      lastFitRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [chartType, showVolume, wheelScrollsPage]);

  // `crosshairMarkerVisible` is baked in at series-construction time above, so
  // toggling the crosshair in line mode did nothing until the chart happened to
  // rebuild. Push the option on every change instead.
  useEffect(() => {
    const s = priceRef.current;
    if (!s) return;
    try {
      (s as ISeriesApi<"Area">).applyOptions({
        crosshairMarkerVisible: crosshair,
      });
    } catch {
      /* candlestick series ignores this option */
    }
  }, [crosshair, chartType]);

  // Feed the price + volume data whenever the timeframe series changes (or the
  // chart was just rebuilt), then re-anchor the callouts.
  useEffect(() => {
    const chart = chartRef.current;
    const priceSeries = priceRef.current;
    if (!chart || !priceSeries) return;
    const { candles } = series;
    const n = candles.length;
    const nowSlot = Math.floor(Date.now() / 1000 / BAR_INTERVAL) * BAR_INTERVAL;
    const base = nowSlot - (n - 1) * BAR_INTERVAL;
    const times = candles.map((_, i) => (base + i * BAR_INTERVAL) as UTCTimestamp);
    dataRef.current = {
      candles,
      callouts: series.callouts,
      peak: series.peak,
      times,
    };

    if (chartType === "line") {
      const data: LineData[] = candles.map((c, i) => ({ time: times[i], value: c.close }));
      (priceRef.current as ISeriesApi<"Area">).setData(data);
    } else {
      const data: CandlestickData[] = candles.map((c, i) => ({
        time: times[i],
        open: c.open,
        high: c.high,
        low: c.low,
        close: c.close,
      }));
      (priceRef.current as ISeriesApi<"Candlestick">).setData(data);
      if (volRef.current) {
        const vols: HistogramData[] = candles.map((c, i) => ({
          time: times[i],
          value: c.vol,
          color: c.up ? UP_VOL : DOWN_VOL,
        }));
        volRef.current.setData(vols);
      }
    }
    // fitContent only when the SERIES itself changes — with zoom enabled
    // (2026-08-10) an unconditional fit reset the user's view on every
    // Volume/Candles toggle.
    if (lastFitRef.current !== series) {
      lastFitRef.current = series;
      chart.timeScale().fitContent();
    }
    // Coordinates are valid after the series lays out.
    reposition();
  }, [series, chartType, showVolume, reposition]);

  // A new fill must land without waiting for a pan or a resize.
  useEffect(() => {
    reposition();
  }, [tradeMarks, reposition]);

  // Live grid + crosshair toggles — applied without rebuilding the chart.
  useEffect(() => {
    chartRef.current?.applyOptions({
      grid: {
        vertLines: { color: "rgba(255,255,255,0.028)", visible: showGrid },
        horzLines: { color: "rgba(255,255,255,0.04)", visible: showGrid },
      },
    });
  }, [showGrid]);
  useEffect(() => {
    chartRef.current?.applyOptions({
      crosshair: crosshair
        ? { mode: CrosshairMode.Normal }
        : {
            vertLine: { visible: false, labelVisible: false },
            horzLine: { visible: false, labelVisible: false },
          },
    });
  }, [crosshair]);
  // Price/MCap toggle — re-apply the axis formatter (also forces a redraw so the
  // price scale + last-value tag relabel immediately).
  useEffect(() => {
    chartRef.current?.applyOptions({ localization: { priceFormatter } });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [priceMode]);
  // %/log/auto price-scale mode (the footer trio). Depends on chartType +
  // showVolume too so a chart REBUILD (which resets the scale to Normal)
  // re-applies the active mode — this effect is declared after the rebuild
  // effect, so it runs once the fresh chart exists.
  useEffect(() => {
    chartRef.current?.applyOptions({
      rightPriceScale: {
        mode:
          scaleMode === "log"
            ? PriceScaleMode.Logarithmic
            : scaleMode === "percent"
              ? PriceScaleMode.Percentage
              : PriceScaleMode.Normal,
      },
    });
  }, [scaleMode, chartType, showVolume]);

  // Indicator line series (EMA / SMA overlaid on price; RSI scaled into a bottom
  // band) — added/removed per toggle, re-fed on data change.
  useEffect(() => {
    const chart = chartRef.current;
    if (!chart) return;
    const { candles } = series;
    const closes = candles.map((c) => c.close);
    const { times } = dataRef.current;
    const bandBottom = series.min + (series.max - series.min) * 0.02;
    const bandTop = series.min + (series.max - series.min) * 0.24;
    for (const ind of INDICATORS) {
      const on = indicators.includes(ind.key);
      const existing = indRef.current[ind.key] ?? null;
      if (on && !existing) {
        indRef.current[ind.key] = chart.addLineSeries({
          color: ind.color,
          lineWidth: 1,
          priceLineVisible: false,
          lastValueVisible: false,
          crosshairMarkerVisible: false,
        });
      } else if (!on && existing) {
        chart.removeSeries(existing);
        indRef.current[ind.key] = null;
      }
      const series2 = indRef.current[ind.key];
      if (on && series2 && times.length === closes.length) {
        const raw =
          ind.key === "rsi14"
            ? tv2Rsi(closes, ind.n)
            : ind.key.startsWith("ema")
              ? tv2Ema(closes, ind.n)
              : tv2Sma(closes, ind.n);
        const data: LineData[] = [];
        raw.forEach((v, i) => {
          if (v == null) return;
          const value =
            ind.key === "rsi14" ? bandBottom + (v / 100) * (bandTop - bandBottom) : v;
          data.push({ time: times[i], value });
        });
        series2.setData(data);
      }
    }
  }, [series, indicators, chartType, showVolume]);

  const openCallout = (p: Placed) => {
    // REAL call time + at-call cap when the callout carries them (same
    // preference order as the hover tooltip below) — this used to hardcode
    // atSec = now − 3600, so every popover said "Called 1h ago" while the
    // bubble's own tooltip showed the true age. Fixture callouts without a
    // timestamp fall back to their anchor candle's synthetic slot time.
    const calledMs = p.co.calledAtIso ? Date.parse(p.co.calledAtIso) : NaN;
    setSelected({
      ...p.co,
      calledAtMc: p.co.calledAtMcUsd ?? p.calledAt,
      atSec: Number.isFinite(calledMs)
        ? Math.floor(calledMs / 1000)
        : dataRef.current.times[p.i] ?? Math.floor(Date.now() / 1000),
      anchorX: 0,
      anchorY: 0,
    });
  };

  return (
    <div className="pointer-events-none absolute inset-0">
      {/* Real lightweight-charts canvas */}
      <div ref={wrapRef} className="pointer-events-auto absolute inset-0 h-full w-full" />

      {/* Fills, pinned to the candle they happened on. Same bolt, same colours
          and same pointer-events-none rule as the line engine's. */}
      {placedMarks.length > 0 && (
        <div
          className="pointer-events-none absolute inset-0 z-[6] overflow-hidden"
          data-testid="chart-trade-marks"
        >
          {placedMarks.map((m) => (
            <span
              key={m.id}
              data-testid="chart-trade-mark"
              data-side={m.side}
              role="img"
              aria-label={m.label ?? `${m.side} marker`}
              className={
                "pointer-events-none absolute inline-flex h-[15px] w-[15px] -translate-x-1/2 -translate-y-1/2 " +
                "items-center justify-center rounded-full border shadow-[0_0_0_2px_rgba(0,0,0,0.55)] " +
                (m.side === "buy"
                  ? "bg-green-500 border-green-200/80 text-black"
                  : "bg-rose-500 border-rose-200/80 text-black")
              }
              style={{ left: m.x, top: m.y }}
            >
              <Zap size={9} strokeWidth={3} fill="currentColor" />
            </span>
          ))}
        </div>
      )}

      {/* Creator avatar perched on the peak candle (part of the Bubbles toggle).
          THIS token's art (imageUrl, else its emoji) — it used to be a hardcoded
          🍞 left over from the $Bread fixture, riding every token's peak. */}
      {showBubbles && creator && (
        <div
          className="pointer-events-none absolute z-[5] flex h-6 w-6 -translate-x-1/2 -translate-y-full items-center justify-center rounded-lg bg-[#1e221e] text-[13px] ring-2 ring-[#4ade80]"
          style={{ left: creator.x, top: creator.y }}
        >
          {TOKEN.imageUrl ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={TOKEN.imageUrl}
              alt=""
              aria-hidden
              className="h-full w-full rounded-lg object-cover"
            />
          ) : (
            launch.emoji
          )}
        </div>
      )}

      {/* Callout avatar bubbles — re-mapped to real chart coordinates. Their
          z-index sits ABOVE the (now un-z-indexed) chart header, so bubbles that
          rise over the top of the chart paint ON TOP of the header row (#2).
          Gated by the Bubbles toggle (#1). */}
      {showBubbles &&
        placed.map((p) => {
        const hovered = hoverId === p.co.id;
        const calledAt = p.calledAt;
        const mult = calledAt > 0 ? CLOSE / calledAt : 1;
        const gained = mult >= 1;
        return (
          <div
            key={p.co.id}
            className="pointer-events-auto absolute"
            style={{
              left: p.x,
              top: p.y,
              transform: `translate(-50%, calc(-100% - ${p.stack * STACK_GAP}px))`,
              // Capped below the legend's z-10 so the OHLC row always wins
              // the paint order.
              zIndex: hovered ? 9 : Math.min(9, 6 + p.stack),
            }}
          >
            <button
              type="button"
              aria-label={`Callout by @${p.co.handle}`}
              onMouseEnter={() => setHoverId(p.co.id)}
              onMouseLeave={() =>
                setHoverId((prev) => (prev === p.co.id ? null : prev))
              }
              onFocus={() => setHoverId(p.co.id)}
              onBlur={() => setHoverId((prev) => (prev === p.co.id ? null : prev))}
              onClick={() => openCallout(p)}
              className="block rounded-lg transition hover:scale-110"
              style={{
                width: AVATAR,
                height: AVATAR,
                boxShadow: `0 0 0 2px ${hovered ? "#a78bfa" : "#4ade80"}, 0 2px 8px rgba(0,0,0,0.65)`,
              }}
            >
              {/* useTv2Series sets avatarUrl to "" when a caller has none, and
                  an empty src makes the browser re-request THE PAGE as an image
                  and paint a broken-image glyph inside the green ring. The hover
                  tooltip below already branches on falsy and renders an initial;
                  this bubble did not. Same branch, same fallback. */}
              {p.co.avatarUrl ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  src={p.co.avatarUrl}
                  alt=""
                  aria-hidden
                  className="h-full w-full rounded-lg object-cover"
                />
              ) : (
                <span
                  aria-hidden
                  className="flex h-full w-full items-center justify-center rounded-lg bg-[#1e221e] text-[13px] font-bold uppercase text-white/80"
                >
                  {(p.co.name || p.co.handle || "?").slice(0, 1)}
                </span>
              )}
            </button>
            {hovered && (
              // Enhanced hover tooltip (#2): banner + square-rounded pfp, BLUE
              // @handle, ◆ diamond count, when-called + multiple, and whether the
              // caller is still holding.
              <div className="pointer-events-none absolute bottom-full left-1/2 z-[9] mb-2 w-[240px] -translate-x-1/2 overflow-hidden rounded-xl border border-violet-400/25 bg-ink-900/95 shadow-[0_20px_50px_-16px_rgba(0,0,0,0.92)] backdrop-blur-xl animate-sigma-pop-in">
                {/* banner background */}
                {/* No banner: a caller's profile banner isn't part of the
                    callout payload and has no backing store here. This used to
                    hash the @handle into one of four stock photos and present it
                    as that real user's banner. */}
                <div className="relative h-12 w-full overflow-hidden bg-gradient-to-br from-[#1b2a20] to-[#141814]">
                  <div className="absolute inset-0 bg-gradient-to-t from-ink-900 via-ink-900/40 to-transparent" />
                  <div className="absolute left-2 top-1.5 flex items-center gap-1 text-[8.5px] font-extrabold uppercase tracking-wide text-violet-200">
                    <Megaphone size={9} /> Callout
                  </div>
                </div>
                <div className="px-3 pb-2.5">
                  {/* square-rounded pfp (over the banner) + ◆ diamonds */}
                  <div className="-mt-5 flex items-end justify-between">
                    {p.co.avatarUrl ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img
                        src={p.co.avatarUrl}
                        alt=""
                        className="relative z-10 h-11 w-11 rounded-lg object-cover ring-2 ring-ink-900"
                      />
                    ) : (
                      <span
                        aria-hidden
                        className="relative z-10 flex h-11 w-11 items-center justify-center rounded-lg bg-[#1e221e] text-[16px] font-bold uppercase text-white/80 ring-2 ring-ink-900"
                      >
                        {(p.co.name || p.co.handle || "?").slice(0, 1)}
                      </span>
                    )}
                    {p.co.diamonds != null && (
                      <span className="mb-0.5 inline-flex items-center gap-1 rounded-md bg-black/40 px-1.5 py-0.5 text-[10px] font-bold tabular-nums text-green-300">
                        <DiamondGlyph size={11} /> {p.co.diamonds.toLocaleString()}
                      </span>
                    )}
                  </div>
                  <div className="mt-1.5 truncate text-[12px] font-extrabold text-white">
                    {p.co.name}
                  </div>
                  <div className="truncate text-[11px] font-semibold text-[#4d9fff]">
                    @{p.co.handle}
                  </div>
                  {/* when they called + their multiple */}
                  <div className="mt-2 flex items-center justify-between gap-2 whitespace-nowrap text-[10px]">
                    <span className="text-ink-400">
                      {tv2CalledAgo(p.co.calledAtIso)
                        ? `Called ${tv2CalledAgo(p.co.calledAtIso)}`
                        : "Called"}{" "}
                      ·{" "}
                      <span className="font-semibold text-white">
                        {/* Prefer the cap RECORDED at call time; fall back to the
                            candle only when the callout carries none. */}
                        {p.co.calledAtMcUsd != null
                          ? priceMode
                            ? tv2FmtPrice(p.co.calledAtMcUsd / supply)
                            : tv2FmtK(p.co.calledAtMcUsd)
                          : priceMode
                            ? tv2FmtPrice(calledAt / supply)
                            : tv2FmtK(calledAt)}
                        {priceMode ? "" : " MC"}
                      </span>
                    </span>
                    <span
                      className={`font-extrabold tabular-nums ${gained ? "text-[#4ade80]" : "text-[#fb7185]"}`}
                    >
                      {gained ? "▲" : "▼"} {mult.toFixed(2)}×
                    </span>
                  </div>
                  {/* still holding or not */}
                  <div className="mt-1.5 flex items-center gap-1.5 whitespace-nowrap border-t border-white/10 pt-1.5 text-[10px]">
                    {p.co.positionKnown === false ? (
                      <>
                        <span className="h-1.5 w-1.5 rounded-full bg-[#5f665f]" />
                        <span className="text-ink-400">Position not tracked</span>
                      </>
                    ) : p.co.hasPosition ? (
                      <>
                        <span className="h-1.5 w-1.5 rounded-full bg-[#4ade80]" />
                        <span className="font-bold text-[#4ade80]">Still holding</span>
                        <span className="text-ink-400">
                          · ${p.co.positionUsd.toLocaleString()} ({p.co.pnlPct >= 0 ? "+" : ""}
                          {p.co.pnlPct.toFixed(1)}%)
                        </span>
                      </>
                    ) : (
                      <>
                        <span className="h-1.5 w-1.5 rounded-full bg-[#8b938b]" />
                        <span className="font-bold text-ink-400">Not holding anymore</span>
                      </>
                    )}
                  </div>
                </div>
              </div>
            )}
          </div>
        );
      })}

      {/* Click-expand — the app's real CalloutPopover (portals to <body>, z-300). */}
      {selected && (
        <CalloutPopover
          callout={selected}
          token={{
            ticker: TOKEN.ticker.replace(/^\$/, ""),
            // Real circulating supply (the local `supply` above), not the
            // deprecated 1e9 fixture constant — the popover's token-amount
            // line (positionUsd / priceUsd) was off by supply/1e9 for every
            // token whose supply isn't exactly 1e9.
            priceUsd: CLOSE / supply,
            marketCapUsd: CLOSE,
          }}
          onClose={() => setSelected(null)}
          // M2: only a real Callout row's heart is posted. A bubble read from
          // /api/callouts/by-mint carries its real call time; the procedural
          // fixture's bubbles carry none, and the demo cohort's ids
          // (`demo-callout-…`) match no row.
          canPersist={selected.calledAtIso != null && !isDemoCalloutId(selected.id)}
        />
      )}
    </div>
  );
}
