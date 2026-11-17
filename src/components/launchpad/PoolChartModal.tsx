"use client";

// PoolChartModal — the per-pool Volume / Liquidity bar-chart modal, opened by
// the squiggly "Chart" icon on each pool row. Mirrors the Raydium pool-stats
// popup: pool name + fee header, Volume/Liquidity tabs, timeframe buttons (on
// Volume), a bar chart that switches series, hover tooltips (date + value), and
// a Close button. All data is synthetic + deterministic per pool (seeded by the
// pool's mint, scaled to its real TVL / 24h volume) — no API.

import { useMemo, useState } from "react";
import { createPortal } from "react-dom";
import { X } from "lucide-react";
import { cn } from "@/lib/utils";
import type { SigmaPool } from "./liquidityMock";
import { feeLabel } from "@/lib/launchpad/fees";

type Mode = "volume" | "liquidity";
type TF = "15m" | "1h" | "4h" | "1d" | "1w";

const TIMEFRAMES: { id: TF; label: string; bars: number; stepMs: number }[] = [
  { id: "15m", label: "15m", bars: 48, stepMs: 15 * 60_000 },
  { id: "1h", label: "1H", bars: 48, stepMs: 60 * 60_000 },
  { id: "4h", label: "4H", bars: 42, stepMs: 4 * 60 * 60_000 },
  { id: "1d", label: "1D", bars: 30, stepMs: 24 * 60 * 60_000 },
  { id: "1w", label: "1W", bars: 26, stepMs: 7 * 24 * 60 * 60_000 },
];
const DAY_MS = 24 * 60 * 60_000;

// Deterministic [0,1) hash — same FNV-style walk as liquidityMock.seed().
function seed(s: string, salt: number): number {
  let h = 2166136261 ^ salt;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0) / 0xffffffff;
}

function fmtUsd(n: number): string {
  if (n >= 1e9) return `$${(n / 1e9).toFixed(2)}B`;
  if (n >= 1e6) return `$${(n / 1e6).toFixed(2)}M`;
  if (n >= 1e3) return `$${(n / 1e3).toFixed(1)}K`;
  return `$${Math.round(n).toLocaleString()}`;
}

interface Bar {
  value: number;
  date: Date;
}

function buildSeries(
  pool: SigmaPool,
  mode: Mode,
  tf: TF,
  now: number
): Bar[] {
  const cfg = mode === "liquidity"
    ? { bars: 30, stepMs: DAY_MS }
    : TIMEFRAMES.find((t) => t.id === tf)!;
  const out: Bar[] = [];
  // Volume per bucket scales with the bucket's share of a day; liquidity is the
  // pool's TVL drifting smoothly around its current value.
  const volPerBucket =
    pool.volume24hUsd * Math.max(0.05, cfg.stepMs / DAY_MS);
  for (let i = cfg.bars - 1; i >= 0; i--) {
    const idx = cfg.bars - 1 - i;
    const r = seed(`${pool.mint}:${mode}:${tf}:${idx}`, idx * 7 + 3);
    let value: number;
    if (mode === "liquidity") {
      // Smooth drift 0.78 → 1.12 of TVL with a gentle trend.
      const trend = 1 + (idx / cfg.bars - 0.5) * 0.18;
      value = pool.tvlUsd * (0.82 + r * 0.3) * trend;
    } else {
      value = volPerBucket * (0.35 + r * 1.3);
    }
    out.push({ value, date: new Date(now - i * cfg.stepMs) });
  }
  return out;
}

function labelFor(d: Date, intraday: boolean): string {
  const md = `${d.getMonth() + 1}/${d.getDate()}`;
  if (!intraday) return md;
  return md;
}
function tooltipDate(d: Date, intraday: boolean): string {
  const md = `${d.getMonth() + 1}/${d.getDate()}`;
  if (!intraday) return d.toLocaleDateString(undefined, { month: "short", day: "numeric" });
  const hh = String(d.getHours()).padStart(2, "0");
  const mm = String(d.getMinutes()).padStart(2, "0");
  return `${md} ${hh}:${mm}`;
}

export function PoolChartModal({
  pool,
  onClose,
}: {
  pool: SigmaPool | null;
  onClose: () => void;
}) {
  const [mode, setMode] = useState<Mode>("volume");
  const [tf, setTf] = useState<TF>("15m");
  const [hover, setHover] = useState<number | null>(null);

  // Stamp "now" once per open so the bar dates are stable across re-renders.
  const now = useMemo(() => Date.now(), [pool?.id]);

  const series = useMemo(
    () => (pool ? buildSeries(pool, mode, tf, now) : []),
    [pool, mode, tf, now]
  );
  const max = useMemo(
    () => Math.max(1, ...series.map((b) => b.value)),
    [series]
  );

  if (!pool) return null;
  const intraday = mode === "volume" && tf !== "1d" && tf !== "1w";
  const labelEvery = Math.ceil(series.length / 13);

  return createPortal(
    <div
      className="fixed inset-0 z-[120] flex items-center justify-center bg-black/65 p-4 backdrop-blur-sm"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-[580px] max-w-[94vw] rounded-2xl border border-ink-700 bg-ink-800 p-5 shadow-[0_30px_80px_-20px_rgba(0,0,0,0.85)]"
      >
        {/* Header */}
        <div className="mb-4 flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <span className="flex h-7 items-center -space-x-2">
              <span className="flex h-7 w-7 items-center justify-center rounded-full bg-ink-900 text-[14px] ring-1 ring-inset ring-white/10">
                {pool.emoji}
              </span>
              <span className="flex h-7 w-7 items-center justify-center rounded-full bg-ink-900 text-[11px] font-bold text-ink-300 ring-1 ring-inset ring-white/10">
                {pool.quote}
              </span>
            </span>
            <span className="text-[16px] font-extrabold tracking-tight text-white">
              {pool.ticker} <span className="text-ink-500">/</span> {pool.quote}
            </span>
            {/* The LP fee — the same figure and tooltip as the pool row's
                badge (pool.feeBps is the whole DEX fee on real pools and a
                fixture tier on demo ones, so it disagreed with the row). */}
            <span
              className="rounded-md bg-white/[0.06] px-1.5 py-0.5 text-[11px] font-bold text-ink-300"
              title={`LP fee — your share of the ${feeLabel(pool.dexFeeBps)} DEX trade fee`}
            >
              {feeLabel(pool.lpFeeBps)} LP
            </span>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-ink-400 transition-colors hover:bg-white/[0.06] hover:text-white"
          >
            <X size={18} />
          </button>
        </div>

        {/* Mode tabs */}
        <div className="mb-3 inline-flex rounded-xl border border-ink-700 bg-ink-900/60 p-1">
          {(["volume", "liquidity"] as Mode[]).map((m) => (
            <button
              key={m}
              type="button"
              onClick={() => {
                setMode(m);
                setHover(null);
              }}
              className={cn(
                "rounded-lg px-3.5 py-1.5 text-[12px] font-bold capitalize transition-colors",
                mode === m
                  ? "bg-ink-700 text-white shadow-[0_2px_8px_-3px_rgba(0,0,0,0.7)]"
                  : "text-ink-400 hover:text-white"
              )}
            >
              {m === "volume" ? "Volume" : "Liquidity"}
            </button>
          ))}
        </div>

        {/* Chart */}
        <div className="relative">
          {/* Timeframe buttons — Volume only (Liquidity is a fixed daily view). */}
          {mode === "volume" && (
            <div className="absolute right-1 top-1 z-10 inline-flex items-center gap-0.5 rounded-lg border border-ink-700 bg-ink-900/80 p-0.5">
              {TIMEFRAMES.map((t) => (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => {
                    setTf(t.id);
                    setHover(null);
                  }}
                  className={cn(
                    "rounded-md px-2 py-0.5 text-[11px] font-bold transition-colors",
                    tf === t.id
                      ? "bg-ink-700 text-white"
                      : "text-ink-400 hover:text-white"
                  )}
                >
                  {t.label}
                </button>
              ))}
            </div>
          )}

          {/* Plot */}
          <div className="relative h-[280px] w-full pt-10">
            {/* baseline grid lines */}
            <div className="pointer-events-none absolute inset-x-0 top-10 bottom-6 flex flex-col justify-between">
              {[0, 1, 2].map((i) => (
                <div key={i} className="h-px w-full bg-white/[0.06]" />
              ))}
            </div>

            {/* bars — each slot is a full-height flex column so the bar's
                percentage height resolves against the plot height and aligns
                to the baseline. */}
            <div className="absolute inset-x-0 bottom-6 top-10 flex items-end gap-[2px]">
              {series.map((b, i) => (
                <div
                  key={i}
                  className="group flex h-full flex-1 items-end"
                  onMouseEnter={() => setHover(i)}
                  onMouseLeave={() => setHover((h) => (h === i ? null : h))}
                >
                  <div
                    className={cn(
                      "w-full rounded-t-[2px] bg-gradient-to-b transition-colors",
                      hover === i
                        ? "from-green-300 to-green-400"
                        : "from-green-400 to-green-500"
                    )}
                    style={{ height: `${Math.max(2, (b.value / max) * 100)}%` }}
                  />
                </div>
              ))}
            </div>

            {/* hover tooltip */}
            {hover != null && series[hover] && (
              <div
                className="pointer-events-none absolute top-0 z-20 -translate-x-1/2 rounded-lg border border-ink-700 bg-ink-900 px-2.5 py-1.5 text-center shadow-[0_12px_30px_-12px_rgba(0,0,0,0.9)]"
                style={{
                  left: `${((hover + 0.5) / series.length) * 100}%`,
                }}
              >
                <div className="text-[13px] font-extrabold tabular-nums text-white">
                  {fmtUsd(series[hover].value)}
                </div>
                <div className="text-[10px] font-medium text-ink-400">
                  {tooltipDate(series[hover].date, intraday)}
                </div>
              </div>
            )}

            {/* x-axis labels */}
            <div className="absolute inset-x-0 bottom-0 flex justify-between text-[9px] font-medium text-ink-500">
              {series.map((b, i) =>
                i % labelEvery === 0 ? (
                  <span key={i}>{labelFor(b.date, intraday)}</span>
                ) : null
              )}
            </div>
          </div>
        </div>

        {/* Close */}
        <div className="mt-4 flex justify-center">
          <button
            type="button"
            onClick={onClose}
            className="h-10 w-44 rounded-xl bg-green-500 text-[14px] font-extrabold text-black transition-colors hover:bg-green-400"
          >
            Close
          </button>
        </div>
      </div>
    </div>,
    document.body
  );
}
