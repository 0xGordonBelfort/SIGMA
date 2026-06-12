"use client";

// PurchaseDexBoostsModal — buy Dex Boosts for a token. The more boosts a
// project buys, the higher its Boost Score: the Top 10 ride the permanent Dex
// Boost carousel and every boosted token glows gold across the DEX board.
//
// Opened from the glowing-yellow lightning bolt in the top nav. Boosts are
// keyed by ticker (so they line up across the table + the carousel) and applied
// via the shared useDexBoosts store. The "purchase" is presentational — it
// updates the boost store so the whole feature is demonstrable; wiring a real
// payment rail (SOL charge / escrow) is a separate backend step.

import { useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import { X } from "lucide-react";
import { cn } from "@/lib/utils";
import { SigmaBadge } from "@/components/ui/SigmaBadge";
import {
  useDexBoosts,
  SOL_PER_BOOST,
  boostMultiplierMs,
} from "@/lib/launchpad/useDexBoosts";
import { useSolUsd } from "@/lib/launchpad/useSolUsd";
import { buildDexRows } from "./dexScreenerData";

// Fallback SOL price for the ~$ estimate while the live oracle loads.
const SOL_USD = 171.41;
const QTY_PRESETS = [10, 50, 100, 500];

export function PurchaseDexBoostsModal({
  open,
  onClose,
}: {
  open: boolean;
  onClose: () => void;
}) {
  const boosts = useDexBoosts();
  const { price: liveSolUsd } = useSolUsd();
  // The boostable token universe — same set the DEX table shows.
  const tokens = useMemo(
    () =>
      buildDexRows().map((r) => ({
        ticker: r.launch.ticker,
        name: r.launch.name,
        emoji: r.launch.emoji,
      })),
    []
  );

  const [ticker, setTicker] = useState(tokens[0]?.ticker ?? "");
  const [qty, setQty] = useState(50);
  const [done, setDone] = useState<{
    ticker: string;
    qty: number;
    score: number;
  } | null>(null);

  useEffect(() => {
    if (open) {
      setQty(50);
      setDone(null);
      setTicker((t) => t || tokens[0]?.ticker || "");
    }
  }, [open, tokens]);
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  if (!open) return null;

  const currentScore = boosts.scoreOf(ticker);
  const safeQty = Math.max(0, Math.floor(qty) || 0);
  const costSol = safeQty * SOL_PER_BOOST;
  // 2× Diamonds-on-buys window this quantity unlocks (10→1h … 500→4h).
  const windowH = Math.round(boostMultiplierMs(safeQty) / 3_600_000);

  const purchase = () => {
    if (!ticker || safeQty <= 0) return;
    const newScore = boosts.addBoosts(ticker, safeQty);
    setDone({ ticker, qty: safeQty, score: newScore });
  };
  const reset = () => setDone(null);

  return createPortal(
    <div
      className="fixed inset-0 z-[140] flex items-center justify-center bg-black/65 p-4 backdrop-blur-sm"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-[460px] max-w-[94vw] rounded-2xl border border-amber-400/30 bg-ink-800 p-5 shadow-[0_30px_80px_-20px_rgba(0,0,0,0.85),0_0_44px_-14px_rgba(250,204,21,0.4)]"
      >
        {/* Header */}
        <div className="mb-1.5 flex items-center justify-between">
          <div className="flex items-center gap-2">
            {/* Gold Sigma-E (single ring — no wrapping bordered tile). */}
            <SigmaBadge gold size={28} title="Dex Boost" />
            <h2 className="text-[18px] font-extrabold tracking-tight text-white">
              Purchase Dex Boosts
            </h2>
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
        <p className="mb-4 text-[13px] leading-snug text-ink-400">
          Boost a token up the{" "}
          <span className="font-semibold text-amber-300">Dex Boost</span>{" "}
          leaderboard. The more boosts a project buys, the higher its Boost
          Score — the Top 10 ride the permanent Dex Boost carousel, and every
          boosted token glows gold across the board.
        </p>

        {/* Token select */}
        <div className="mb-1.5 text-[12px] font-bold text-amber-300">Token</div>
        <select
          value={ticker}
          onChange={(e) => {
            setTicker(e.target.value);
            reset();
          }}
          className="mb-4 h-11 w-full appearance-none rounded-xl border border-ink-700 bg-ink-900 px-3.5 text-[14px] font-bold text-white focus:border-amber-400/55 focus:outline-none"
        >
          {tokens.map((t) => (
            <option key={t.ticker} value={t.ticker}>
              {t.emoji} ${t.ticker} — {t.name}
            </option>
          ))}
        </select>

        {/* Current score */}
        <div className="mb-4 flex items-center justify-between rounded-xl border border-ink-700 bg-ink-900 px-3.5 py-2.5">
          <span className="text-[12px] font-semibold text-ink-400">
            Current Boost Score
          </span>
          <span className="flex items-center gap-1 text-[14px] font-extrabold tabular-nums text-amber-300">
            <span aria-hidden className="text-[13px] font-black leading-none">
              Σ
            </span>
            {currentScore.toLocaleString()}
          </span>
        </div>

        {/* Quantity */}
        <div className="mb-1.5 text-[12px] font-bold text-amber-300">
          Boosts to buy
        </div>
        <div className="mb-3 grid grid-cols-4 gap-2">
          {QTY_PRESETS.map((p) => (
            <button
              key={p}
              type="button"
              onClick={() => {
                setQty(p);
                reset();
              }}
              className={cn(
                "h-9 rounded-lg text-[13px] font-bold transition-colors",
                qty === p
                  ? "bg-amber-400/20 text-amber-200 shadow-[inset_0_0_0_1px_rgba(250,204,21,0.4)]"
                  : "bg-ink-900 text-ink-400 hover:text-white"
              )}
            >
              {p}
            </button>
          ))}
        </div>
        <div className="mb-5 flex items-center gap-2 rounded-xl border border-ink-700 bg-ink-900 px-3.5 py-3 focus-within:border-amber-400/55">
          <input
            type="number"
            inputMode="numeric"
            min={1}
            step={1}
            value={Number.isFinite(qty) ? qty : ""}
            onChange={(e) => {
              setQty(parseInt(e.target.value, 10) || 0);
              reset();
            }}
            className="min-w-0 flex-1 bg-transparent text-[15px] font-bold text-white focus:outline-none"
            placeholder="Custom amount"
          />
          <span className="shrink-0 text-[12px] font-bold uppercase tracking-wide text-ink-500">
            boosts
          </span>
        </div>

        {/* Cost */}
        <div className="mb-3 flex items-center justify-between text-[13px]">
          <span className="font-semibold text-ink-400">Cost</span>
          <span className="font-extrabold tabular-nums text-white">
            {costSol.toFixed(2)} SOL{" "}
            <span className="font-semibold text-ink-500">
              (~${(costSol * (liveSolUsd ?? SOL_USD)).toFixed(2)})
            </span>
          </span>
        </div>

        {/* Reward perk this quantity unlocks. */}
        {windowH > 0 && (
          <div className="mb-3 flex items-center justify-center gap-1.5 rounded-lg bg-amber-400/10 px-2 py-1.5 text-[12px] font-bold text-amber-200">
            <span aria-hidden className="font-black text-amber-300">
              Σ
            </span>
            Grants 2× Diamonds on buys for {windowH}h
          </div>
        )}

        {done ? (
          <div className="rounded-xl border border-amber-400/40 bg-amber-400/10 px-3.5 py-3 text-center">
            <div className="text-[13px] font-bold text-amber-200">
              Boosted ${done.ticker} with {done.qty.toLocaleString()} boosts
            </div>
            <div className="mt-0.5 text-[12px] text-ink-300">
              New Boost Score:{" "}
              <span className="font-extrabold text-amber-300">
                {done.score.toLocaleString()}
              </span>
            </div>
            {boostMultiplierMs(done.qty) > 0 && (
              <div className="mt-1 text-[12px] font-bold text-amber-300">
                2× Diamonds on buys active for{" "}
                {Math.round(boostMultiplierMs(done.qty) / 3_600_000)}h
              </div>
            )}
          </div>
        ) : (
          <button
            type="button"
            onClick={purchase}
            disabled={!ticker || safeQty <= 0}
            className="h-11 w-full rounded-xl bg-gradient-to-r from-amber-300 to-yellow-500 text-[15px] font-extrabold text-black transition hover:from-amber-200 hover:to-yellow-400 active:scale-[0.99] disabled:cursor-not-allowed disabled:opacity-50"
          >
            Purchase {safeQty.toLocaleString()} {safeQty === 1 ? "Boost" : "Boosts"}
          </button>
        )}
      </div>
    </div>,
    document.body
  );
}
