"use client";

// SwapChartPanel — the SOL/USDC chart that sits to the right of the Swap box.
// Wraps LaunchCandleChart with a Raydium-style control toolbar (pair picker,
// timeframe buttons, indicators, chart settings, screenshot, fullscreen) in the
// Sigma dark + green theme. The chart canvas uses a muted charcoal background
// (not the near-black Pump.fun palette) so it blends with the page surface.

import { useCallback, useEffect, useRef, useState } from "react";
import {
  Camera,
  ChevronDown,
  Maximize2,
  Minimize2,
  Settings2,
  TrendingUp,
} from "lucide-react";
import type {
  ChartType,
  ChartIndicators,
} from "@/components/charts/TradingViewCandles";
import type { ChartRange } from "@/lib/launchpad/useTokenChart";
import { LaunchCandleChart } from "./LaunchCandleChart";
import { cn } from "@/lib/utils";

// Muted charcoal that sits a touch below the card surface (ink-800 #242429)
// so the plot reads as a recessed well rather than a black box.
const CHART_BG = "#1d1d22";
const CHART_GRID = "#2c2c33";

// Tradeable pairs for the picker. The seed just drives the deterministic
// candle walk + the displayed pair label.
const PAIRS: { label: string; base: string; quote: string; seed: string }[] = [
  { label: "SOL / USDC", base: "SOL", quote: "USDC", seed: "So11111111111111111111111111111111111111112" },
  { label: "SOL / USDT", base: "SOL", quote: "USDT", seed: "Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB" },
  { label: "BTC / USDC", base: "BTC", quote: "USDC", seed: "9n4nbM75f5Ui33ZbPYXn59EwSgE8CGsHtAeTH5YFeJ9" },
  { label: "ETH / USDC", base: "ETH", quote: "USDC", seed: "7vfCXTUXx5WJV5JADk17DUJ4ksgau7utNKj4b963voxsZ" },
];

const TIMEFRAMES: { id: ChartRange; label: string }[] = [
  { id: "15m", label: "15m" },
  { id: "1h", label: "1H" },
  { id: "4h", label: "4H" },
  { id: "24h", label: "1D" },
  { id: "7d", label: "1W" },
];

const INDICATOR_OPTIONS: { id: keyof ChartIndicators; label: string; swatch: string }[] = [
  { id: "ema9", label: "9 EMA", swatch: "#f472b6" },
  { id: "ema21", label: "21 EMA", swatch: "#fde047" },
  { id: "ema50", label: "50 EMA", swatch: "#fb923c" },
  { id: "ema200", label: "200 EMA", swatch: "#c084fc" },
  { id: "rsi", label: "RSI", swatch: "#22d3ee" },
];

const DEFAULT_INDICATORS: ChartIndicators = {
  rsi: false,
  ema9: false,
  ema21: false,
  ema50: false,
  ema200: false,
};

/** Small dropdown shell — toggled by a trigger, closes on outside-click/Esc. */
function useDropdown() {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const onPointer = (e: PointerEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    document.addEventListener("pointerdown", onPointer);
    window.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onPointer);
      window.removeEventListener("keydown", onKey);
    };
  }, [open]);
  return { open, setOpen, ref };
}

const ICON_BTN =
  "inline-flex h-8 w-8 items-center justify-center rounded-lg border border-ink-700 bg-ink-900/60 text-ink-300 transition-colors hover:border-green-400/45 hover:text-white";

type PairInfo = { base: string; quote: string; seed: string };

export function SwapChartPanel({
  height = 440,
  pair: pairProp,
}: {
  height?: number;
  /** Externally-selected pair (e.g. from a pool's Swap button). Overrides the
   *  internal dropdown selection and re-syncs whenever it changes. */
  pair?: PairInfo;
}) {
  const [activePair, setActivePair] = useState<PairInfo>(pairProp ?? PAIRS[0]);
  const [range, setRange] = useState<ChartRange>("15m");
  const [chartType, setChartType] = useState<ChartType>("candles");
  const [indicators, setIndicators] = useState<ChartIndicators>(DEFAULT_INDICATORS);
  const [fullscreen, setFullscreen] = useState(false);

  // Re-point the chart when the caller selects a new pair (e.g. clicking Swap
  // on a different pool).
  useEffect(() => {
    if (pairProp) setActivePair(pairProp);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pairProp?.base, pairProp?.quote, pairProp?.seed]);

  const pair = activePair;
  const pairMenu = useDropdown();
  const indMenu = useDropdown();
  const gearMenu = useDropdown();
  const cardRef = useRef<HTMLDivElement>(null);

  const activeIndicators = INDICATOR_OPTIONS.filter((o) => indicators[o.id]).length;

  // ── Fullscreen ──
  useEffect(() => {
    const onChange = () =>
      setFullscreen(document.fullscreenElement === cardRef.current);
    document.addEventListener("fullscreenchange", onChange);
    return () => document.removeEventListener("fullscreenchange", onChange);
  }, []);
  const toggleFullscreen = useCallback(() => {
    if (document.fullscreenElement) document.exitFullscreen?.();
    else cardRef.current?.requestFullscreen?.();
  }, []);

  // ── Screenshot — grab the largest canvas in the chart area + download. ──
  const screenshot = useCallback(() => {
    const root = cardRef.current;
    if (!root) return;
    const canvases = Array.from(root.querySelectorAll("canvas"));
    if (canvases.length === 0) return;
    const best = canvases.reduce((a, b) =>
      a.width * a.height >= b.width * b.height ? a : b
    );
    try {
      const url = best.toDataURL("image/png");
      const a = document.createElement("a");
      a.href = url;
      a.download = `${pair.base}-${pair.quote}-chart.png`;
      a.click();
    } catch {
      /* canvas export can fail in rare sandboxed contexts — no-op */
    }
  }, [pair]);

  return (
    <div
      ref={cardRef}
      className={cn(
        "flex flex-col rounded-2xl border border-white/[0.06] bg-ink-800 p-3 shadow-[0_16px_40px_-22px_rgba(0,0,0,0.8)]",
        fullscreen && "h-screen w-screen justify-center rounded-none p-6"
      )}
    >
      {/* ── Header row 1: pair picker + live chip ── */}
      <div className="mb-2 flex items-center justify-between px-0.5">
        <div ref={pairMenu.ref} className="relative">
          <button
            type="button"
            onClick={() => pairMenu.setOpen((o) => !o)}
            aria-haspopup="listbox"
            aria-expanded={pairMenu.open}
            className="inline-flex items-center gap-1.5 rounded-lg px-1.5 py-1 text-[15px] font-extrabold tracking-tight text-white transition-colors hover:bg-white/[0.06]"
          >
            <span>
              {pair.base} <span className="text-ink-500">/</span> {pair.quote}
            </span>
            <ChevronDown
              size={15}
              className={cn(
                "text-ink-400 transition-transform",
                pairMenu.open && "rotate-180"
              )}
            />
          </button>
          {pairMenu.open && (
            <div
              role="listbox"
              className="absolute left-0 top-full z-30 mt-1 w-44 overflow-hidden rounded-xl border border-ink-700 bg-ink-800 p-1 shadow-[0_20px_50px_-16px_rgba(0,0,0,0.85)]"
            >
              {PAIRS.map((p) => {
                const selected =
                  p.base === pair.base && p.quote === pair.quote;
                return (
                  <button
                    key={p.label}
                    type="button"
                    role="option"
                    aria-selected={selected}
                    onClick={() => {
                      setActivePair(p);
                      pairMenu.setOpen(false);
                    }}
                    className={cn(
                      "flex w-full items-center justify-between rounded-lg px-2.5 py-1.5 text-[13px] font-semibold transition-colors",
                      selected
                        ? "bg-green-500/15 text-green-200"
                        : "text-ink-200 hover:bg-white/[0.06] hover:text-white"
                    )}
                  >
                    {p.label}
                  </button>
                );
              })}
            </div>
          )}
        </div>
        <span className="inline-flex items-center gap-1.5 rounded-md bg-green-500/15 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide text-green-300">
          <span className="h-1.5 w-1.5 rounded-full bg-green-400 shadow-[0_0_6px_rgba(74,222,128,0.9)]" />
          Live
        </span>
      </div>

      {/* ── Header row 2: timeframe (left) + tools (right) ── */}
      <div className="mb-2 flex items-center gap-2 px-0.5">
        {/* Timeframe buttons */}
        <div className="inline-flex items-center gap-0.5 rounded-lg border border-ink-700 bg-ink-900/60 p-0.5">
          {TIMEFRAMES.map((tf) => (
            <button
              key={tf.id}
              type="button"
              onClick={() => setRange(tf.id)}
              className={cn(
                "rounded-md px-2 py-1 text-[11px] font-bold transition-colors",
                range === tf.id
                  ? "bg-green-500/20 text-green-200"
                  : "text-ink-400 hover:text-white"
              )}
            >
              {tf.label}
            </button>
          ))}
        </div>

        <div className="ml-auto flex items-center gap-1.5">
          {/* Indicators */}
          <div ref={indMenu.ref} className="relative">
            <button
              type="button"
              onClick={() => indMenu.setOpen((o) => !o)}
              aria-haspopup="menu"
              aria-expanded={indMenu.open}
              className={cn(
                "inline-flex h-8 items-center gap-1.5 rounded-lg border px-2.5 text-[11px] font-bold transition-colors",
                activeIndicators > 0 || indMenu.open
                  ? "border-green-400/45 bg-green-500/10 text-green-200"
                  : "border-ink-700 bg-ink-900/60 text-ink-300 hover:border-green-400/45 hover:text-white"
              )}
            >
              <TrendingUp size={14} />
              Indicators
              {activeIndicators > 0 && (
                <span className="rounded bg-green-500/25 px-1 text-[10px] text-green-200">
                  {activeIndicators}
                </span>
              )}
            </button>
            {indMenu.open && (
              <div
                role="menu"
                className="absolute right-0 top-full z-30 mt-1 w-48 rounded-xl border border-ink-700 bg-ink-800 p-1.5 shadow-[0_20px_50px_-16px_rgba(0,0,0,0.85)]"
              >
                <div className="px-2 py-1 text-[10px] font-bold uppercase tracking-wide text-ink-500">
                  Indicators
                </div>
                {INDICATOR_OPTIONS.map((o) => {
                  const on = indicators[o.id];
                  return (
                    <button
                      key={o.id}
                      type="button"
                      role="menuitemcheckbox"
                      aria-checked={on}
                      onClick={() =>
                        setIndicators((prev) => ({ ...prev, [o.id]: !prev[o.id] }))
                      }
                      className="flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-[12px] font-semibold text-ink-200 transition-colors hover:bg-white/[0.06] hover:text-white"
                    >
                      <span
                        className="h-2.5 w-2.5 rounded-full"
                        style={{ background: o.swatch }}
                      />
                      <span className="flex-1 text-left">{o.label}</span>
                      <span
                        className={cn(
                          "h-3.5 w-3.5 rounded border",
                          on
                            ? "border-green-400 bg-green-500/30"
                            : "border-ink-600"
                        )}
                      />
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          {/* Settings / gear — chart type */}
          <div ref={gearMenu.ref} className="relative">
            <button
              type="button"
              onClick={() => gearMenu.setOpen((o) => !o)}
              aria-haspopup="menu"
              aria-expanded={gearMenu.open}
              aria-label="Chart settings"
              title="Chart settings"
              className={cn(ICON_BTN, gearMenu.open && "border-green-400/45 text-white")}
            >
              <Settings2 size={15} />
            </button>
            {gearMenu.open && (
              <div
                role="menu"
                className="absolute right-0 top-full z-30 mt-1 w-44 rounded-xl border border-ink-700 bg-ink-800 p-1.5 shadow-[0_20px_50px_-16px_rgba(0,0,0,0.85)]"
              >
                <div className="px-2 py-1 text-[10px] font-bold uppercase tracking-wide text-ink-500">
                  Chart type
                </div>
                {(["candles", "line"] as ChartType[]).map((t) => (
                  <button
                    key={t}
                    type="button"
                    role="menuitemradio"
                    aria-checked={chartType === t}
                    onClick={() => {
                      setChartType(t);
                      gearMenu.setOpen(false);
                    }}
                    className={cn(
                      "flex w-full items-center justify-between rounded-lg px-2.5 py-1.5 text-[12px] font-semibold capitalize transition-colors",
                      chartType === t
                        ? "bg-green-500/15 text-green-200"
                        : "text-ink-200 hover:bg-white/[0.06] hover:text-white"
                    )}
                  >
                    {t}
                  </button>
                ))}
              </div>
            )}
          </div>

          {/* Screenshot */}
          <button
            type="button"
            onClick={screenshot}
            aria-label="Screenshot chart"
            title="Screenshot chart"
            className={ICON_BTN}
          >
            <Camera size={15} />
          </button>

          {/* Fullscreen */}
          <button
            type="button"
            onClick={toggleFullscreen}
            aria-label={fullscreen ? "Exit fullscreen" : "Fullscreen"}
            title={fullscreen ? "Exit fullscreen" : "Fullscreen"}
            className={ICON_BTN}
          >
            {fullscreen ? <Minimize2 size={15} /> : <Maximize2 size={15} />}
          </button>
        </div>
      </div>

      {/* ── Chart ── */}
      <div className={cn("min-h-0", fullscreen && "flex-1")}>
        <LaunchCandleChart
          mint={pair.seed}
          height={fullscreen ? Math.max(height, 640) : height}
          range={range}
          onRangeChange={setRange}
          chartType={chartType}
          onChartTypeChange={setChartType}
          indicators={indicators}
          onIndicatorsChange={setIndicators}
          bgColor={CHART_BG}
          gridColor={CHART_GRID}
        />
      </div>
    </div>
  );
}
