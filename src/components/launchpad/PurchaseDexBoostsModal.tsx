"use client";

// PurchaseDexBoostsModal — buy Dex Boosts for a token (round-21 redesign:
// the COMPETITIVE bidding-war surface). Score = PURCHASED boosts only; the
// Top 10 ride the permanent carousel AND hold the "2× Diamonds on buys"
// rank privilege (no time limit — it lasts exactly as long as the rank).
//
// Layout: widened two-column shell — LIVE Top-10 leaderboard on the left
// (live-updating off the shared store events, selected token highlighted),
// purchase controls on the right. Below the board: the selected token's
// current rank/score plus the bidding-war readout — outside the Top 10 it
// shows "Buy N boosts to enter the Top 10" (tap = quick-fill N); inside it
// shows the cushion over the rank below + the price of the next rank up.
// The success state celebrates the NEW live rank ("now #7").
//
// Opened from the gold Σ in the top nav. Boosts are keyed by ticker via the
// shared useDexBoosts store. The "purchase" is presentational — wiring a
// real payment rail (SOL charge / escrow) is a separate backend step.

import { useEffect, useMemo, useState } from "react";
import { DEMO_MODE } from "@/lib/demoMode";
import { createPortal } from "react-dom";
import { ChevronUp, X } from "lucide-react";
import { cn } from "@/lib/utils";
import { SigmaBadge } from "@/components/ui/SigmaBadge";
import { useDexBoosts, SOL_PER_BOOST } from "@/lib/launchpad/useDexBoosts";
import { useSolUsd } from "@/lib/launchpad/useSolUsd";
import { buildDexRows } from "./dexScreenerData";

// Fallback SOL price for the ~$ estimate while the live oracle loads.
const SOL_USD = 171.41;
const QTY_PRESETS = [10, 50, 100, 500];

export function PurchaseDexBoostsModal({
  open,
  onClose,
  variant = "modal",
}: {
  open: boolean;
  onClose: () => void;
  /** "modal" (default) portals a full-screen overlay to <body> — the
   *  behaviour every existing call site relies on, unchanged.
   *
   *  "inline" renders the SAME panel with no portal, no fixed backdrop and
   *  no width cap, so it can fill a Docking Station takeover. This exists
   *  because the overlay portals UNCONDITIONALLY to document.body and does
   *  not consume PortalRootContext: mounting the modal inside the dock
   *  would send the overlay to <body>, covering the page while the dock
   *  column sat empty. A `variant` was the only way to reuse this paid
   *  purchase flow in the dock without forking 300 lines of it. */
  variant?: "modal" | "inline";
}) {
  const boosts = useDexBoosts();
  const { price: liveSolUsd } = useSolUsd();
  // The boostable token universe — same set the DEX table shows.
  // buildDexRows() is the FIXTURE universe. Offering invented tokens in a
  // paid boost flow is the worst place for mock data, so outside demo the
  // picker starts empty and the modal says why (below).
  const tokens = useMemo(
    () =>
      !DEMO_MODE
        ? []
        : buildDexRows().map((r) => ({
            ticker: r.launch.ticker,
            name: r.launch.name,
            emoji: r.launch.emoji,
          })),
    []
  );
  const tokenByTicker = useMemo(() => {
    const m = new Map<string, { ticker: string; name: string; emoji: string }>();
    for (const t of tokens) m.set(t.ticker.toUpperCase(), t);
    return m;
  }, [tokens]);

  const [ticker, setTicker] = useState(tokens[0]?.ticker ?? "");
  const [qty, setQty] = useState(50);
  const [done, setDone] = useState<{ ticker: string; qty: number } | null>(null);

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

  // ── Live board math (recomputes on every store event) ────────────
  const board = boosts.leaderboard(10);
  const selectedKey = ticker.toUpperCase();
  const currentScore = boosts.scoreOf(ticker);
  const currentRank = boosts.rankOf(ticker);
  const inTopTen = currentRank !== null && currentRank <= 10;
  const tenth = board.length >= 10 ? board[9] : null;
  // Outside the board (or board not full): boosts needed to claim a Top-10
  // slot. A not-full board means ANY purchase ranks — need max(1, 1−score).
  const needForTopTen = inTopTen
    ? 0
    : tenth
      ? tenth.score - currentScore + 1
      : Math.max(1, 1 - currentScore);
  // Inside the board: cushion over the rank below + price of the rank above.
  const below = inTopTen && currentRank! < board.length ? board[currentRank!] : null;
  const above = inTopTen && currentRank! > 1 ? board[currentRank! - 2] : null;
  const needForNextRank = above ? above.score - currentScore + 1 : 0;

  const safeQty = Math.max(0, Math.floor(qty) || 0);
  const costSol = safeQty * SOL_PER_BOOST;

  const purchase = () => {
    if (!ticker || safeQty <= 0) return;
    boosts.addBoosts(ticker, safeQty);
    setDone({ ticker, qty: safeQty });
  };
  const reset = () => setDone(null);
  // Success rank reads LIVE post-purchase state (the store event re-renders
  // this modal), so "now #N" is the real new position — the dopamine beat.
  const doneRank = done ? boosts.rankOf(done.ticker) : null;
  const doneScore = done ? boosts.scoreOf(done.ticker) : 0;

  // ONE body, TWO presentations. `panel` is the entire purchase surface;
  // only its wrapper differs, so the docked and modal versions cannot drift.
  const panel = (
    <>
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
          Boost Score = boosts bought — nothing else. The{" "}
          <span className="font-semibold text-amber-300">Top 10</span> ride the
          permanent carousel and every buy on them earns{" "}
          <span className="font-semibold text-amber-300">2× Diamonds</span> for
          as long as they hold rank.
        </p>

        <div className="grid grid-cols-[212px_1fr] gap-5">
          {/* ── LEFT — live Top 10 + the bidding-war readout ── */}
          <div>
            <div
              data-testid="boost-leaderboard"
              className="rounded-xl border border-ink-700 bg-ink-900 p-1.5"
            >
              <div className="mb-1 flex items-center justify-between px-1 pt-0.5">
                <span className="font-mono text-[9.5px] font-bold uppercase tracking-[0.14em] text-amber-300">
                  Top 10 · Live
                </span>
                <span className="font-mono text-[8.5px] font-bold uppercase tracking-wider text-ink-500">
                  2× Diamonds
                </span>
              </div>
              {board.length === 0 ? (
                <div className="px-1.5 py-5 text-center text-[12px] text-ink-400">
                  No boosts purchased yet — be the first on the board.
                </div>
              ) : (
                board.map((e, i) => {
                  const t = tokenByTicker.get(e.ticker);
                  const selected = e.ticker === selectedKey;
                  return (
                    <div
                      key={e.ticker}
                      data-rank={i + 1}
                      className={cn(
                        "flex items-center gap-1.5 rounded-md px-1 py-[3px]",
                        selected
                          ? "bg-amber-400/15 shadow-[inset_0_0_0_1px_rgba(250,204,21,0.35)]"
                          : "hover:bg-white/[0.03]"
                      )}
                    >
                      <span className="w-4 shrink-0 text-right font-mono text-[10px] font-black tabular-nums text-ink-500">
                        {i + 1}
                      </span>
                      <span aria-hidden className="shrink-0 text-[12px] leading-none">
                        {t?.emoji ?? "🪙"}
                      </span>
                      <span
                        className={cn(
                          "min-w-0 flex-1 truncate text-[11px] font-extrabold",
                          selected ? "text-amber-200" : "text-white"
                        )}
                      >
                        ${e.ticker}
                      </span>
                      <span className="shrink-0 font-mono text-[10px] font-extrabold tabular-nums text-amber-300">
                        Σ {e.score.toLocaleString()}
                      </span>
                    </div>
                  );
                })
              )}
            </div>

            {/* Bidding-war readout for the SELECTED token. */}
            <div className="mt-2 rounded-xl border border-ink-700 bg-ink-900 px-2.5 py-2">
              <div
                className="flex items-center justify-between text-[11.5px]"
                data-testid="boost-position"
              >
                <span className="font-semibold text-ink-400">Your token</span>
                <span className="font-extrabold tabular-nums text-white">
                  {currentRank ? `#${currentRank}` : "Unranked"}
                  <span className="ml-1.5 text-amber-300">
                    Σ {currentScore.toLocaleString()}
                  </span>
                </span>
              </div>
              {!inTopTen ? (
                <button
                  type="button"
                  data-testid="boost-breakin"
                  onClick={() => {
                    setQty(needForTopTen);
                    reset();
                  }}
                  title="Set the quantity to exactly what breaking in takes"
                  className="mt-2 flex w-full items-center justify-center gap-1.5 rounded-lg bg-amber-400/10 px-2 py-1.5 text-[11.5px] font-bold text-amber-200 transition hover:bg-amber-400/20"
                >
                  <ChevronUp size={13} className="text-amber-300" />
                  Buy {needForTopTen.toLocaleString()} boosts to enter the Top 10
                </button>
              ) : (
                <div className="mt-2 space-y-1.5" data-testid="boost-warfare">
                  {below && (
                    <div className="flex items-center justify-between text-[11.5px]">
                      <span className="text-ink-400">
                        Cushion over #{currentRank! + 1} ${below.ticker}
                      </span>
                      <span className="font-extrabold tabular-nums text-green-300">
                        Σ {(currentScore - below.score).toLocaleString()}
                      </span>
                    </div>
                  )}
                  {above ? (
                    <button
                      type="button"
                      data-testid="boost-climb"
                      onClick={() => {
                        setQty(needForNextRank);
                        reset();
                      }}
                      title="Set the quantity to exactly what the next rank takes"
                      className="flex w-full items-center justify-between rounded-lg bg-amber-400/10 px-2 py-1.5 text-[11.5px] font-bold text-amber-200 transition hover:bg-amber-400/20"
                    >
                      <span>
                        #{currentRank} → #{currentRank! - 1} past ${above.ticker}
                      </span>
                      <span className="font-mono tabular-nums text-amber-300">
                        needs Σ {needForNextRank.toLocaleString()}
                      </span>
                    </button>
                  ) : (
                    <div className="rounded-lg bg-amber-400/10 px-2 py-1.5 text-center text-[11.5px] font-bold text-amber-200">
                      👑 Holding #1 — defend the crown
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>

          {/* ── RIGHT — purchase controls ── */}
          <div>
            <div className="mb-1.5 text-[12px] font-bold text-amber-300">Token</div>
            <select
              value={ticker}
              onChange={(e) => {
                setTicker(e.target.value);
                reset();
              }}
              className="mb-4 h-11 w-full appearance-none rounded-xl border border-ink-700 bg-ink-900 px-3.5 text-[14px] font-bold text-white focus:border-amber-400/55 focus:outline-none"
            >
              {tokens.length === 0 && (
                <option value="">No boostable tokens yet</option>
              )}
              {tokens.map((t) => (
                <option key={t.ticker} value={t.ticker}>
                  {t.emoji} ${t.ticker} — {t.name}
                </option>
              ))}
            </select>
            {tokens.length === 0 && (
              <p className="-mt-3 mb-4 text-[11.5px] leading-snug text-ink-400">
                Boosts need a live token feed — none is wired yet, so there is
                nothing to boost. Nothing will be charged.
              </p>
            )}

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
            <div className="mb-4 flex items-center gap-2 rounded-xl border border-ink-700 bg-ink-900 px-3.5 py-3 focus-within:border-amber-400/55">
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
                data-testid="boost-qty"
                className="min-w-0 flex-1 bg-transparent text-[15px] font-bold text-white focus:outline-none"
                placeholder="Custom amount"
              />
              <span className="shrink-0 text-[12px] font-bold uppercase tracking-wide text-ink-500">
                boosts
              </span>
            </div>

            {/* Cost */}
            <div className="mb-4 flex items-center justify-between text-[13px]">
              <span className="font-semibold text-ink-400">Cost</span>
              <span className="font-extrabold tabular-nums text-white">
                {costSol.toFixed(2)} SOL{" "}
                <span className="font-semibold text-ink-500">
                  (~${(costSol * (liveSolUsd ?? SOL_USD)).toFixed(2)})
                </span>
              </span>
            </div>

            {done ? (
              <div
                data-testid="boost-success"
                className="rounded-xl border border-amber-400/40 bg-amber-400/10 px-3.5 py-3 text-center"
              >
                <div className="text-[13px] font-bold text-amber-200">
                  Boosted ${done.ticker} with {done.qty.toLocaleString()} boosts
                </div>
                <div className="mt-1 text-[15px] font-extrabold text-white">
                  {doneRank ? (
                    <>
                      now{" "}
                      <span className="text-amber-300">#{doneRank}</span>
                      {doneRank <= 10 && (
                        <span className="ml-1.5 text-[12px] font-bold text-amber-200">
                          · 2× Diamonds live
                        </span>
                      )}
                    </>
                  ) : (
                    "on the board"
                  )}
                </div>
                <div className="mt-0.5 text-[12px] text-ink-300">
                  Boost Score:{" "}
                  <span className="font-extrabold text-amber-300">
                    Σ {doneScore.toLocaleString()}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={reset}
                  className="mt-2 text-[11.5px] font-bold text-ink-400 transition hover:text-white"
                >
                  Buy more
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={purchase}
                disabled={!ticker || safeQty <= 0}
                className="h-11 w-full rounded-xl bg-gradient-to-r from-amber-300 to-yellow-500 text-[15px] font-extrabold text-black transition hover:from-amber-200 hover:to-yellow-400 active:scale-[0.99] disabled:cursor-not-allowed disabled:opacity-50"
              >
                Purchase {safeQty.toLocaleString()}{" "}
                {safeQty === 1 ? "Boost" : "Boosts"}
              </button>
            )}
          </div>
        </div>
    </>
  );

  if (variant === "inline") {
    // No portal, no backdrop, no width cap — the dock column IS the frame,
    // and DockTakeoverFrame already supplies its own header + close.
    return <div className="h-full overflow-y-auto p-4">{panel}</div>;
  }

  return createPortal(
    <div
      className="fixed inset-0 z-[140] flex items-center justify-center bg-black/65 p-4 backdrop-blur-sm"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        // Round 22 rebalance: 640px shell + a slimmer 212px board column
        // so the purchase column breathes.
        className="w-[640px] max-w-[94vw] rounded-2xl border border-amber-400/30 bg-ink-800 p-5 shadow-[0_30px_80px_-20px_rgba(0,0,0,0.85),0_0_44px_-14px_rgba(250,204,21,0.4)]"
      >
        {panel}
      </div>
    </div>,
    document.body
  );
}
