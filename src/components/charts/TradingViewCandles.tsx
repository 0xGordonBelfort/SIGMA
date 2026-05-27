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
  type UTCTimestamp,
} from "lightweight-charts";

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
}) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const chartRef = useRef<IChartApi | null>(null);
  const candleRef = useRef<ISeriesApi<"Candlestick"> | null>(null);
  const volRef = useRef<ISeriesApi<"Histogram"> | null>(null);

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
      volumes.push({
        time,
        value,
        color:
          close >= open
            ? vivid
              ? "rgba(74,222,128,0.95)"
              : "rgba(34,197,94,0.72)"
            : vivid
              ? "rgba(251,113,133,0.95)"
              : "rgba(239,68,68,0.72)",
      });
    });
    return { candles, volumes };
  }, [seed, up, candleCount, intervalSecs, priceUsd, vivid]);

  // Mount the chart once per config (showVolume / interactive / compact).
  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    const chart = createChart(container, {
      width: container.clientWidth || 1,
      height: container.clientHeight || 1,
      layout: {
        background: { color: "transparent" },
        textColor: "rgba(255,255,255,0.55)",
        fontSize: 10,
        // TODO(licensing): restore attribution before production — the
        // Lightweight Charts license requires the visible logo.
        attributionLogo: false,
      },
      grid: minimal
        ? {
            vertLines: { visible: false },
            horzLines: { visible: false },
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
      handleScroll: interactive,
      handleScale: interactive,
      ...(compactPrice
        ? { localization: { priceFormatter: formatCompactPrice } }
        : {}),
    });
    // Vivid mode brightens the candles so they read clearly when the
    // chart floats over a video; the default palette stays for the
    // dark-background charts (rail / modal main / live room).
    const upColor = vivid ? "#4ade80" : "#22c55e";
    const downColor = vivid ? "#fb7185" : "#ef4444";
    const candle = chart.addCandlestickSeries({
      upColor,
      downColor,
      borderUpColor: upColor,
      borderDownColor: downColor,
      wickUpColor: upColor,
      wickDownColor: downColor,
    });
    chartRef.current = chart;
    candleRef.current = candle;

    if (showVolume) {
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
      volRef.current = null;
    };
  }, [showVolume, interactive, compactPrice, vivid, minimal]);

  // Re-feed data on change.
  useEffect(() => {
    const candle = candleRef.current;
    const chart = chartRef.current;
    if (!candle || !chart) return;
    candle.setData(candles);
    if (volRef.current) volRef.current.setData(volumes);
    if (candles.length > 0) chart.timeScale().fitContent();
  }, [candles, volumes]);

  if (!seed) {
    return (
      <div className="absolute inset-0 flex items-center justify-center text-ink-400 text-xs font-bold tracking-wide">
        No chart data
      </div>
    );
  }

  return <div ref={containerRef} className="absolute inset-0 w-full h-full" />;
}

/** Deterministic synthetic OHLC walk seeded by string. Momentum-based so
 *  it produces realistic runs + reversals (not pure noise). NOTE: the
 *  rand() call sequence here is load-bearing — the live room's TA drawing
 *  layer regenerates the same candles to align its overlay, so do not
 *  add/remove rand() calls without updating that layer. */
export function generateCandles(
  seed: string,
  n: number,
  up: boolean
): { open: number; high: number; low: number; close: number }[] {
  let h = 2166136261;
  for (let i = 0; i < seed.length; i++) {
    h ^= seed.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  const rand = () => {
    h ^= h << 13;
    h ^= h >>> 17;
    h ^= h << 5;
    return (h >>> 0) / 0xffffffff;
  };

  const candles: {
    open: number;
    high: number;
    low: number;
    close: number;
  }[] = [];
  let price = 100;
  let momentum = 0;
  const trendBias = up ? 0.012 : -0.012;
  const baseVol = 1.3;

  for (let i = 0; i < n; i++) {
    const open = price;
    momentum = clamp(momentum * 0.7 + (rand() - 0.5) * 0.55 + trendBias, -1, 1);
    const isSpike = rand() < 0.08;
    const volMult = isSpike ? 3.2 : 0.55 + rand() * 1.1;
    const volatility = baseVol * volMult;
    const directional = momentum * volatility * 1.6;
    const noise = (rand() - 0.5) * volatility * 1.1;
    const close = Math.max(0.5, open + directional + noise);
    const bodyRange = Math.abs(close - open);
    const wickReach = bodyRange * 0.35 + volatility * (0.4 + rand() * 0.6);
    const wickHi = Math.max(open, close) + rand() * wickReach;
    const wickLo = Math.max(0.5, Math.min(open, close) - rand() * wickReach);
    candles.push({ open, high: wickHi, low: wickLo, close });
    price = close;
  }
  return candles;
}

function clamp(n: number, min: number, max: number) {
  return n < min ? min : n > max ? max : n;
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
