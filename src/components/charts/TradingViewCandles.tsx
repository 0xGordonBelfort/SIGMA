"use client";

// TradingViewCandles — the single source of truth for the app's
// candlestick charts (TradingView `lightweight-charts`). Configurable so
// one engine serves both surfaces:
//   • Live-room trade view — PASSIVE (no volume, no crosshair, no
//     scroll/scale). A TA drawing layer is pixel-aligned to these
//     candles, so this mode's geometry must stay identical.
//   • Launchpad modal — FULL Pump.fun match (candles + volume bars +
//     crosshair + scroll/zoom + compact MC price axis).
//
// OHLC is synthetic + deterministic per `seed` (generateCandles); volume
// is DERIVED from each candle's geometry with NO extra RNG calls, so the
// OHLC sequence the live room's TA layer depends on is byte-identical.
// Timestamps are synthetic, spaced by the timeframe's bar interval.

import { useEffect, useMemo, useRef } from "react";
import {
  createChart,
  CrosshairMode,
  type IChartApi,
  type ISeriesApi,
  type CandlestickData,
  type HistogramData,
  type LineData,
  type UTCTimestamp,
} from "lightweight-charts";
import { generateCandles } from "@/lib/charts/generateCandles";
import {
  computeRSI,
  computeEMA,
  scaleRSIToPriceRange,
  type TimedCandle,
} from "@/lib/charts/indicators";

// Re-export so existing consumers that imported it from this module
// keep working. New code should import from "@/lib/charts/generateCandles"
// directly so it doesn't drag `lightweight-charts` into its bundle.
export { generateCandles };

export type ChartType = "candles" | "line";

// Active-indicator flags wired to the Chart Tools dropdown above
// the live Trading View chart. Each flag toggles a coloured line
// series overlaid on the price axis. RSI is an oscillator and is
// visually scaled into a chosen band of the price range so its
// shape (peaks/troughs/divergences) reads on-chart. EMAs sit
// naturally on the price axis.
//
// Volume is NOT in this shape — the candle histogram is always on
// for the candle view (gated by `chartType` in the engine below).
export interface ChartIndicators {
  rsi: boolean;
  ema9: boolean;
  ema21: boolean;
  ema50: boolean;
  ema200: boolean;
}

const DEFAULT_INDICATORS: ChartIndicators = {
  rsi: false,
  ema9: false,
  ema21: false,
  ema50: false,
  ema200: false,
};

// Single source of truth for the indicator palette so it stays in
// sync between the in-modal chart and the video overlay copy. Per
// the user-supplied palette spec: neon yellow, neon purple, orange,
// neon cyan — plus an additional bright pink for the 4th EMA. None
// of these are red, by request.
const INDICATOR_COLORS = {
  rsi: "#22d3ee", // neon cyan
  ema9: "#f472b6", // bright pink
  ema21: "#fde047", // neon yellow
  ema50: "#fb923c", // orange
  ema200: "#c084fc", // neon purple
} as const;

// Candle count + bar interval per timeframe. Covers the launchpad's full
// ChartRange set plus the live room's subset ("1m" | "5m" | "15m" | "4h").
const CANDLE_COUNT: Record<string, number> = {
  "1m": 120,
  "5m": 96,
  "15m": 64,
  "30m": 48,
  "1h": 48,
  "4h": 42,
  "6h": 36,
  "24h": 30,
  "7d": 28,
};
const BAR_INTERVAL_SECS: Record<string, number> = {
  "1m": 60,
  "5m": 5 * 60,
  "15m": 15 * 60,
  "30m": 30 * 60,
  "1h": 60 * 60,
  "4h": 4 * 60 * 60,
  "6h": 6 * 60 * 60,
  "24h": 24 * 60 * 60,
  "7d": 7 * 24 * 60 * 60,
};

export function TradingViewCandles({
  seed,
  up,
  priceUsd,
  timeframe = "5m",
  showVolume = false,
  interactive = false,
  compactPrice = false,
  vivid = false,
  minimal = false,
  chartType = "candles",
  indicators = DEFAULT_INDICATORS,
  bgColor,
  gridColor,
  wheelScrollsPage = false,
}: {
  seed: string;
  up: boolean;
  /** Anchor for the rightmost close, so axis labels read as real values
   *  (price or, for the launchpad, market cap). */
  priceUsd?: number;
  timeframe?: string;
  /** Render a volume histogram in the bottom band. */
  showVolume?: boolean;
  /** Enable crosshair + scroll/zoom (vs a passive indicator chart). */
  interactive?: boolean;
  /** Format the price axis compactly (e.g. 14.0M) — used when anchoring
   *  to market cap. */
  compactPrice?: boolean;
  /** Brighter candles + higher-opacity volume so the chart pops when
   *  it floats over a video (the DEX "Overlay chart"). Off elsewhere so
   *  the dark-background charts keep their calmer palette. */
  vivid?: boolean;
  /** Strip all chrome — no time axis (the bottom label row), no price
   *  axis, no grid lines. Just the candles + volume floating cleanly,
   *  for the on-video Overlay chart. */
  minimal?: boolean;
  /** Series type. "candles" (default) renders the candlestick view;
   *  "line" renders a thin green close-price line and skips volume. */
  chartType?: ChartType;
  /** Toggled indicator overlays — driven by the Chart Tools dropdown.
   *  Each flag adds a coloured line series on top of the price axis. */
  indicators?: ChartIndicators;
  /** Override the canvas background (default is the near-black Pump.fun
   *  `#02060E`). The Swap-page chart passes a muted charcoal so it blends
   *  with the page surface instead of reading as a black box. */
  bgColor?: string;
  /** Override the grid line color to match a custom background. */
  gridColor?: string;
  /** When the (interactive) chart is embedded in a VERTICALLY SCROLLABLE sheet
   *  — the live-room DEX detail, where the chart fills the viewport and the
   *  stats live below the fold — the chart otherwise swallows the mouse wheel
   *  (zoom) and vertical touch-drag, trapping the user on the chart. Setting
   *  this frees the vertical wheel + vertical touch-drag to bubble up and
   *  scroll the page, while KEEPING crosshair, drag-to-pan, pinch-zoom, and
   *  horizontal touch-drag. No effect when `interactive` is false. */
  wheelScrollsPage?: boolean;
}) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const chartRef = useRef<IChartApi | null>(null);
  const candleRef = useRef<ISeriesApi<"Candlestick"> | null>(null);
  const lineRef = useRef<ISeriesApi<"Area"> | null>(null);
  const volRef = useRef<ISeriesApi<"Histogram"> | null>(null);
  // Indicator series refs — null when the indicator is off. Cleared
  // alongside the rest of the chart in the mount-effect cleanup so a
  // chartType flip rebuilds them cleanly against the new chart.
  const rsiSeriesRef = useRef<ISeriesApi<"Line"> | null>(null);
  const ema9Ref = useRef<ISeriesApi<"Line"> | null>(null);
  const ema21Ref = useRef<ISeriesApi<"Line"> | null>(null);
  const ema50Ref = useRef<ISeriesApi<"Line"> | null>(null);
  const ema200Ref = useRef<ISeriesApi<"Line"> | null>(null);

  const candleCount = CANDLE_COUNT[timeframe] ?? 60;
  const intervalSecs = BAR_INTERVAL_SECS[timeframe] ?? 300;

  const { candles, volumes } = useMemo(() => {
    const empty = {
      candles: [] as CandlestickData[],
      volumes: [] as HistogramData[],
    };
    if (!seed) return empty;
    const ohlc = generateCandles(seed, candleCount, up);
    if (ohlc.length === 0) return empty;
    const lastClose = ohlc[ohlc.length - 1].close;
    const scale =
      priceUsd != null && priceUsd > 0 && lastClose > 0
        ? priceUsd / lastClose
        : 1;
    const nowSecs = Math.floor(Date.now() / 1000);
    const anchor = Math.floor(nowSecs / intervalSecs) * intervalSecs;
    const baseTime = anchor - (ohlc.length - 1) * intervalSecs;
    const candles: CandlestickData[] = [];
    const volumes: HistogramData[] = [];
    ohlc.forEach((c, i) => {
      const time = (baseTime + i * intervalSecs) as UTCTimestamp;
      const open = c.open * scale;
      const high = c.high * scale;
      const low = c.low * scale;
      const close = c.close * scale;
      candles.push({ time, open, high, low, close });
      // Derived purely from candle geometry — no extra RNG so the OHLC
      // walk stays identical for the TA-aligned live-room chart.
      const value = (c.high - c.low + Math.abs(c.close - c.open)) * 1000;
      const isUpBar = close >= open;
      // Per-bar color tracks the active palette:
      //   • vivid    — saturated green/red (over-video overlay)
      //   • default  — Pump.fun toxic green / red on near-black,
      //                applied to every regular candles chart so
      //                Candles mode matches the look spec'd by
      //                the Pump.fun reference.
      const barColor = vivid
        ? isUpBar
          ? "rgba(74,222,128,0.95)"
          : "rgba(251,113,133,0.95)"
        : isUpBar
          ? "rgba(30,255,138,0.60)" // toxic green @60%
          : "rgba(230,76,76,0.60)"; // Pump.fun red @60%
      volumes.push({ time, value, color: barColor });
    });
    return { candles, volumes };
    // NB: chartType intentionally NOT a dep — the OHLC/volume data is identical
    // across candle↔line, so flipping the type must not regenerate the walk
    // (the refeed effect below keeps chartType and re-feeds the same data).
  }, [seed, up, candleCount, intervalSecs, priceUsd, vivid]);

  // Mount the chart once per config (showVolume / interactive / compact).
  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    // Palette selection. The Pump.fun look (near-black canvas +
    // muted gray-blue text + tight blue grid) is now the DEFAULT
    // for every standalone Candles chart. The over-video overlay
    // still uses the transparent / minimal treatment via the
    // `vivid` + `minimal` flags so the video reads through.
    const usePumpFunPalette = chartType === "candles" && !vivid;
    const chart = createChart(container, {
      width: container.clientWidth || 1,
      height: container.clientHeight || 1,
      layout: {
        background: {
          // Platform-wide chart background: a muted charcoal that blends with
          // the app surface instead of reading as a pitch-black box. Callers
          // can still override via `bgColor`. (vivid/overlay charts stay
          // transparent so they float over video.)
          color: bgColor ?? (usePumpFunPalette ? "#1d1d22" : "transparent"),
        },
        textColor: usePumpFunPalette ? "#68738D" : "rgba(255,255,255,0.55)",
        fontSize: 10,
        // Attribution logo disabled app-wide by product decision (owner
        // opted to remove the bottom watermark from every chart). NOTE: the
        // Lightweight Charts license may require this attribution — this is a
        // deliberate override, not an oversight; do not "restore" it without
        // checking with the owner.
        attributionLogo: false,
      },
      grid: minimal
        ? {
            vertLines: { visible: false },
            horzLines: { visible: false },
          }
        : usePumpFunPalette
          ? {
              vertLines: { color: gridColor ?? "#2c2c33" },
              horzLines: { color: gridColor ?? "#2c2c33" },
            }
          : {
              vertLines: { color: "rgba(255,255,255,0.04)" },
              horzLines: { color: "rgba(255,255,255,0.06)" },
            },
      timeScale: {
        borderVisible: false,
        timeVisible: true,
        secondsVisible: false,
        // Hide the whole bottom axis (the date/time label row) in minimal.
        visible: !minimal,
      },
      rightPriceScale: {
        borderVisible: false,
        // No price-axis labels in minimal — just the candles + volume.
        visible: !minimal,
        // Leave room at the bottom for the volume band when shown.
        scaleMargins: showVolume
          ? { top: 0.08, bottom: 0.26 }
          : { top: 0.08, bottom: 0.08 },
      },
      crosshair: interactive
        ? { mode: CrosshairMode.Normal }
        : {
            vertLine: { visible: false, labelVisible: false },
            horzLine: { visible: false, labelVisible: false },
          },
      // Interactive charts pan/zoom on drag + wheel. In a scrollable sheet we
      // free the vertical wheel + vertical touch-drag so the page can scroll to
      // the stats below, but keep drag-to-pan, pinch, and horizontal touch-drag.
      handleScroll:
        interactive && wheelScrollsPage
          ? {
              mouseWheel: false,
              pressedMouseMove: true,
              horzTouchDrag: true,
              vertTouchDrag: false,
            }
          : interactive,
      handleScale:
        interactive && wheelScrollsPage
          ? {
              mouseWheel: false,
              pinch: true,
              axisPressedMouseMove: false,
              axisDoubleClickReset: true,
            }
          : interactive,
      ...(compactPrice
        ? { localization: { priceFormatter: formatCompactPrice } }
        : {}),
    });
    // Vivid mode brightens the candles so they read clearly when
    // the chart floats over a video; the default palette stays for
    // the dark-background charts (rail / modal main / live room).
    // Gray mode mirrors the EXACT Pump.fun palette — bright green
    // bullish, red bearish, on top of the dark blue-black canvas
    // configured above (#071321 background, #0d2035 grid, #68738D
    // text). The mode name carried over from an earlier iteration;
    // the look is now the Pump.fun green-and-red on dark blue.
    // Candle body color follows the same split as the layout
    // palette above: vivid (over-video overlay) keeps the bright
    // saturated greens/pinks; everything else gets the Pump.fun
    // toxic green / red on near-black.
    const upColor = vivid ? "#4ade80" : "#1EFF8A";
    const downColor = vivid ? "#fb7185" : "#E64C4C";
    chartRef.current = chart;
    if (chartType === "line") {
      // AreaSeries — matches the Sigma Creator Token cue-card sparkline:
      // a thin sigma-green stroke with a soft gradient fill underneath.
      // Suppress the default last-value price-line + right-axis label so
      // we don't get the dotted horizontal indicator across the chart.
      //
      // In overlay (minimal) mode the chart floats over the video, so
      // we drop the green area fill — the user wants just the line +
      // the parent's subtle black gradient, with everything else
      // transparent so the footage reads through cleanly.
      const line = chart.addAreaSeries({
        lineColor: "rgb(74,222,128)",
        topColor: minimal ? "rgba(74,222,128,0)" : "rgba(74,222,128,0.28)",
        bottomColor: "rgba(74,222,128,0.0)",
        lineWidth: 2,
        priceLineVisible: false,
        lastValueVisible: false,
        crosshairMarkerVisible: interactive,
      });
      lineRef.current = line;
    } else {
      const candle = chart.addCandlestickSeries({
        upColor,
        downColor,
        borderUpColor: upColor,
        borderDownColor: downColor,
        wickUpColor: upColor,
        wickDownColor: downColor,
      });
      candleRef.current = candle;
    }

    // Volume rides with candles in BOTH the green/red ("candles")
    // mode and the gray mode — only the line view drops it. The
    // bar colors come from the per-bar `color` we wrote into
    // `volumes` upstream (palette varies by chartType — see the
    // memo above).
    if (showVolume && chartType !== "line") {
      const vol = chart.addHistogramSeries({
        priceFormat: { type: "volume" },
        priceScaleId: "", // overlay scale (no visible axis)
      });
      vol.priceScale().applyOptions({
        scaleMargins: { top: 0.78, bottom: 0 },
      });
      volRef.current = vol;
    }

    const ro = new ResizeObserver(() => {
      const c = containerRef.current;
      const ch = chartRef.current;
      if (!c || !ch) return;
      ch.applyOptions({ width: c.clientWidth, height: c.clientHeight });
    });
    ro.observe(container);
    return () => {
      ro.disconnect();
      chart.remove();
      chartRef.current = null;
      candleRef.current = null;
      lineRef.current = null;
      volRef.current = null;
      // Indicator series die with the chart; null the refs so the
      // indicator effect below treats the new chart as empty and
      // re-adds whatever's still toggled on.
      rsiSeriesRef.current = null;
      ema9Ref.current = null;
      ema21Ref.current = null;
      ema50Ref.current = null;
      ema200Ref.current = null;
    };
  }, [
    showVolume,
    interactive,
    compactPrice,
    vivid,
    minimal,
    chartType,
    bgColor,
    gridColor,
    wheelScrollsPage,
  ]);

  // Re-feed data on change. chartType is in the deps because flipping
  // between candles/line rebuilds the chart in the mount effect above,
  // but `candles`/`volumes` are memoized and don't change — without this,
  // the new series would stay empty after a switch.
  useEffect(() => {
    const chart = chartRef.current;
    if (!chart) return;
    if (lineRef.current) {
      const lineData: LineData[] = candles.map((c) => ({
        time: c.time,
        value: c.close,
      }));
      lineRef.current.setData(lineData);
    } else if (candleRef.current) {
      candleRef.current.setData(candles);
      if (volRef.current) volRef.current.setData(volumes);
    }
    if (candles.length > 0) chart.timeScale().fitContent();
  }, [candles, volumes, chartType]);

  // Indicator series — add/remove based on toggles + (re)feed data
  // whenever the candle set changes. Merged into one effect so the
  // series's existence and its data stay in lockstep: a toggle flip
  // adds the line + paints it in the same React commit.
  //
  // RSI is an oscillator scaled into the visible price range by
  // `scaleRSIToPriceRange` so it reads as an on-chart trace.
  // EMAs sit naturally on the price axis (they're moving averages
  // of close), so they're fed raw. EMAs whose period exceeds the
  // candle count silently emit no data — the line is added to the
  // chart but draws nothing, which is the right behaviour on a
  // short timeframe.
  //
  // Volume is handled separately via `showVolume` + the existing
  // histogram-series block in the mount effect.
  const {
    rsi: showRsi,
    ema9: showEma9,
    ema21: showEma21,
    ema50: showEma50,
    ema200: showEma200,
  } = indicators;
  useEffect(() => {
    const chart = chartRef.current;
    if (!chart) return;

    // ── add/remove series ─────────────────────────────────────────
    const toggleLine = (
      show: boolean,
      ref: React.MutableRefObject<ISeriesApi<"Line"> | null>,
      color: string
    ) => {
      if (show && !ref.current) {
        ref.current = chart.addLineSeries({
          color,
          lineWidth: 1,
          priceLineVisible: false,
          lastValueVisible: false,
          crosshairMarkerVisible: false,
        });
      } else if (!show && ref.current) {
        chart.removeSeries(ref.current);
        ref.current = null;
      }
    };
    toggleLine(showRsi, rsiSeriesRef, INDICATOR_COLORS.rsi);
    toggleLine(showEma9, ema9Ref, INDICATOR_COLORS.ema9);
    toggleLine(showEma21, ema21Ref, INDICATOR_COLORS.ema21);
    toggleLine(showEma50, ema50Ref, INDICATOR_COLORS.ema50);
    toggleLine(showEma200, ema200Ref, INDICATOR_COLORS.ema200);

    // ── feed data ────────────────────────────────────────────────
    if (candles.length === 0) return;
    const timed: TimedCandle[] = candles.map((c) => ({
      time: c.time as UTCTimestamp,
      open: c.open,
      high: c.high,
      low: c.low,
      close: c.close,
    }));
    let priceMin = Infinity;
    let priceMax = -Infinity;
    for (const c of timed) {
      if (c.low < priceMin) priceMin = c.low;
      if (c.high > priceMax) priceMax = c.high;
    }

    if (rsiSeriesRef.current) {
      const rsi = computeRSI(timed, 14);
      rsiSeriesRef.current.setData(
        scaleRSIToPriceRange(rsi, priceMin, priceMax, 0.5, 0.5)
      );
    }
    if (ema9Ref.current) ema9Ref.current.setData(computeEMA(timed, 9));
    if (ema21Ref.current) ema21Ref.current.setData(computeEMA(timed, 21));
    if (ema50Ref.current) ema50Ref.current.setData(computeEMA(timed, 50));
    if (ema200Ref.current) ema200Ref.current.setData(computeEMA(timed, 200));
  }, [candles, showRsi, showEma9, showEma21, showEma50, showEma200, chartType]);

  if (!seed) {
    return (
      <div className="absolute inset-0 flex items-center justify-center text-ink-400 text-xs font-bold tracking-wide">
        No chart data
      </div>
    );
  }

  return <div ref={containerRef} className="absolute inset-0 w-full h-full" />;
}

function formatCompactPrice(n: number): string {
  if (!Number.isFinite(n)) return "";
  const abs = Math.abs(n);
  if (abs >= 1_000_000_000) return `${(n / 1_000_000_000).toFixed(2)}B`;
  if (abs >= 1_000_000) return `${(n / 1_000_000).toFixed(2)}M`;
  if (abs >= 1_000) return `${(n / 1_000).toFixed(1)}K`;
  if (abs >= 1) return n.toFixed(2);
  return n.toPrecision(3);
}
