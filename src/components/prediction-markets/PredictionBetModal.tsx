"use client";

// PredictionBetModal — center-screen stake-entry modal, opened from
// the Bet Yes / Bet No buttons on LivePredictionCard.
//
// Chrome is modeled on GiftPointsModal (the closest in-app analog):
// rounded-3xl, soft tinted glow + ring, big tabular-nums amount
// display as the visual anchor, slider + quick-pick chips, a single
// full-width primary CTA. Theme color flips green ↔ red based on
// the chosen outcome so Yes / No reads instantly.
//
// Portal target is document.body. The live-room frame establishes
// its own containing block (`transform: translateZ(0)`) which
// captures `position: fixed`, so the modal would otherwise be
// trapped behind the frame's rounded corners + drawer chrome.
// Portalling escapes the frame; z-[350] sits above every in-room
// drawer (chat z-200, stage chat z-310, presale-panel z-30).
//
// Submit POSTs to /api/prediction-markets/bet (server route already
// shipped). The server returns the updated outcome rows; the modal
// forwards them via onSuccess so the parent card can refresh its
// displayed prices without a refetch round-trip.

import { useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import { Loader2, X } from "lucide-react";
import { cn } from "@/lib/utils";

/* ── Types ──────────────────────────────────────────────────── */

export interface BetSuccessOutcome {
  id: string;
  label: string;
  /** Decimal string — same shape as LivePredictionCardData. */
  currentPrice: string;
  volumeUsdc: string;
}

export interface BetSuccessPayload {
  betId: string;
  shares: number;
  priceAtBet: number;
  stakeUsdc: number;
  market: {
    volumeUsdc: string;
    betCount: number;
    outcomes: BetSuccessOutcome[];
  };
}

export interface PredictionBetModalProps {
  open: boolean;
  marketId: string;
  /** Headline question shown as the modal subhead. */
  question: string;
  /** The outcome the user tapped — Yes or No (binary v1). */
  outcome: {
    id: string;
    label: string;
    /** Decimal string from the card; we read it for the live
     *  price + shares estimate. */
    currentPrice: string;
  };
  onClose: () => void;
  /** Fires AFTER a successful 200 from /bet. Server payload is
   *  forwarded verbatim so the card can update its outcomes
   *  state without a refetch. */
  onSuccess: (result: BetSuccessPayload) => void;
}

/* ── Constants ──────────────────────────────────────────────── */

const MIN_STAKE = 1;
const MAX_STAKE = 10_000;
const STEP = 1;
const DEFAULT_STAKE = 10;
const QUICK_PICKS = [5, 25, 100, 500] as const;

/* ── Component ──────────────────────────────────────────────── */

export function PredictionBetModal({
  open,
  marketId,
  question,
  outcome,
  onClose,
  onSuccess,
}: PredictionBetModalProps) {
  // SSR-safe portal gate — document.body doesn't exist on the
  // server.
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);

  // Stake state — slider + number input share the same source of
  // truth. Reset on every open so a previous session's value
  // doesn't bleed into a fresh bet on a different outcome.
  const [stake, setStake] = useState<number>(DEFAULT_STAKE);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setStake(DEFAULT_STAKE);
    setSubmitting(false);
    setError(null);
  }, [open, outcome.id]);

  // ESC closes (unless mid-flight), body scroll lock — same
  // hygiene as the rest of the in-app modals.
  useEffect(() => {
    if (!open) return;
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !submitting) onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => {
      document.body.style.overflow = prev;
      window.removeEventListener("keydown", onKey);
    };
  }, [open, onClose, submitting]);

  // Derived values — keep them out of state since they're pure
  // functions of stake + outcome.currentPrice.
  const pct = useMemo(() => priceToPct(outcome.currentPrice), [
    outcome.currentPrice,
  ]);
  const priceNum = useMemo(() => {
    const n = Number(outcome.currentPrice);
    return Number.isFinite(n) && n > 0 ? n : 0.5;
  }, [outcome.currentPrice]);
  const estimatedShares = useMemo(
    () => (priceNum > 0 ? stake / priceNum : 0),
    [stake, priceNum]
  );
  // Max payout on a winning binary share is $1.0 per share — same
  // math the server uses at resolution time.
  const maxPayout = estimatedShares;

  const isYes = outcome.label.toLowerCase() === "yes";

  // Stake handlers — clamp on both the slider and the number
  // input so out-of-range typed values can't bypass the bounds.
  const setClampedStake = (next: number) => {
    if (!Number.isFinite(next)) return;
    const clamped = Math.max(MIN_STAKE, Math.min(MAX_STAKE, Math.round(next)));
    setStake(clamped);
  };

  async function placeBet() {
    if (submitting) return;
    setSubmitting(true);
    setError(null);
    try {
      const res = await fetch("/api/prediction-markets/bet", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          marketId,
          outcomeId: outcome.id,
          stakeUsdc: stake,
        }),
      });
      if (!res.ok) {
        const body = (await res.json().catch(() => ({}))) as {
          error?: string;
          message?: string;
        };
        setError(friendlyError(res.status, body));
        return;
      }
      const data = (await res.json()) as {
        ok?: boolean;
        bet?: {
          id: string;
          stakeUsdc: number;
          priceAtBet: number;
          shares: number;
        };
        market?: {
          volumeUsdc: string;
          betCount: number;
          outcomes: BetSuccessOutcome[];
        };
      };
      if (!data.ok || !data.bet || !data.market) {
        setError("Server returned an unexpected response.");
        return;
      }
      onSuccess({
        betId: data.bet.id,
        shares: data.bet.shares,
        priceAtBet: data.bet.priceAtBet,
        stakeUsdc: data.bet.stakeUsdc,
        market: data.market,
      });
      // Parent owns the close gesture — they'll flip `open` false
      // after handling onSuccess.
      onClose();
    } catch (err) {
      setError(
        err instanceof Error
          ? `Network error — ${err.message}`
          : "Network error placing bet."
      );
    } finally {
      setSubmitting(false);
    }
  }

  if (!mounted || !open) return null;

  // Theme tokens — green for Yes, red for No. Kept in one place so
  // the slider accent, big-amount glow, outcome chip, and CTA all
  // share one source of truth.
  const tone = isYes
    ? {
        ring: "ring-emerald-500/15",
        border: "border-emerald-500/30",
        glow:
          "0 24px 70px -20px rgba(16,185,129,0.5), 0 0 0 1px rgba(16,185,129,0.08)",
        text: "text-emerald-300",
        textShadow: "0 0 18px rgba(74, 222, 128, 0.45)",
        chipBg: "bg-emerald-500/15",
        chipBorder: "border-emerald-500/45",
        chipText: "text-emerald-200",
        accent: "accent-emerald-400",
        cta:
          "bg-emerald-400 hover:bg-emerald-300 text-black shadow-[0_8px_24px_-8px_rgba(74,222,128,0.5)]",
        headerBg:
          "bg-gradient-to-b from-emerald-500/10 via-emerald-500/5 to-transparent",
      }
    : {
        ring: "ring-red-500/15",
        border: "border-red-500/30",
        glow:
          "0 24px 70px -20px rgba(239,68,68,0.45), 0 0 0 1px rgba(239,68,68,0.08)",
        text: "text-red-300",
        textShadow: "0 0 18px rgba(248, 113, 113, 0.45)",
        chipBg: "bg-red-500/15",
        chipBorder: "border-red-500/45",
        chipText: "text-red-200",
        accent: "accent-red-400",
        cta:
          "bg-red-400 hover:bg-red-300 text-black shadow-[0_8px_24px_-8px_rgba(248,113,113,0.5)]",
        headerBg:
          "bg-gradient-to-b from-red-500/10 via-red-500/5 to-transparent",
      };

  return createPortal(
    <div
      // z-[350] sits above every in-room drawer / scrim so the
      // modal always reads as the active surface. `fixed inset-0`
      // resolves to the viewport (NOT the live-room frame)
      // because we portal to document.body — no containing-block
      // games to fight here.
      className="fixed inset-0 z-[350] bg-black/85 backdrop-blur-md flex items-center justify-center px-4 py-6"
      onClick={(e) => {
        if (submitting) return;
        if (e.target === e.currentTarget) onClose();
      }}
      role="dialog"
      aria-modal="true"
      aria-label={`Place a bet on ${outcome.label}`}
    >
      <div
        className={cn(
          "w-full max-w-[420px] rounded-3xl bg-black overflow-hidden",
          "border",
          tone.border,
          "ring-1",
          tone.ring
        )}
        style={{ boxShadow: tone.glow }}
      >
        {/* ── Header ───────────────────────────────────────────── */}
        <div
          className={cn(
            "relative px-6 pt-6 pb-4",
            tone.headerBg
          )}
        >
          <button
            type="button"
            onClick={onClose}
            disabled={submitting}
            aria-label="Close"
            className="absolute top-4 right-4 h-9 w-9 rounded-full hover:bg-ink-800 inline-flex items-center justify-center text-ink-300 disabled:opacity-50"
          >
            <X size={18} />
          </button>
          <h3 className="text-[17px] font-extrabold tracking-tight text-white pr-12">
            Betting{" "}
            <span className={tone.text}>{outcome.label}</span>
            {" "}at{" "}
            <span className={tone.text}>{pct}%</span>
          </h3>
          {/* Question subhead — line-clamped so a long question
              never blows out the modal height. */}
          <p className="text-[12px] text-ink-300 leading-snug mt-1 line-clamp-3">
            {question}
          </p>
        </div>

        {/* ── Body ─────────────────────────────────────────────── */}
        <div className="px-6 pb-6 pt-3 space-y-5">
          {/* Big amount display — currency-prefix + tabular nums
              so dragging the slider lands on satisfying chunky
              integers. */}
          <div className="flex items-center justify-center py-2">
            <span
              className="text-5xl font-extrabold text-white tabular-nums tracking-tight inline-flex items-baseline"
              style={{ textShadow: tone.textShadow }}
            >
              <span className="text-3xl mr-1 text-white/85">$</span>
              {stake.toLocaleString()}
            </span>
          </div>

          {/* Slider + number input — share the same `stake` state.
              The number input lets the user type precise values
              the slider can't easily land on (e.g. $137). */}
          <div className="space-y-2">
            <input
              type="range"
              min={MIN_STAKE}
              max={MAX_STAKE}
              step={STEP}
              value={stake}
              onChange={(e) => setClampedStake(Number(e.target.value))}
              disabled={submitting}
              className={cn(
                "w-full cursor-pointer disabled:opacity-50",
                tone.accent
              )}
            />
            <div className="flex items-center justify-between text-[10px] uppercase tracking-[0.16em] font-bold text-ink-400">
              <span>${MIN_STAKE}</span>
              <span>${MAX_STAKE.toLocaleString()}</span>
            </div>
          </div>

          {/* Number input — short row beneath the slider, lets the
              user type any exact integer in range. */}
          <label className="flex items-center gap-2 text-[11px] uppercase tracking-wider font-bold text-ink-400">
            <span>Stake</span>
            <span className="text-ink-500">·</span>
            <input
              type="number"
              inputMode="numeric"
              min={MIN_STAKE}
              max={MAX_STAKE}
              step={STEP}
              value={stake}
              onChange={(e) => setClampedStake(Number(e.target.value))}
              disabled={submitting}
              className="flex-1 min-w-0 h-9 rounded-lg bg-ink-900 border border-ink-700 px-2 text-sm text-white tabular-nums focus:outline-none focus:border-white/40 disabled:opacity-50"
            />
          </label>

          {/* Quick-pick chips — single-tap common amounts. */}
          <div className="flex items-center justify-center gap-2">
            {QUICK_PICKS.map((v) => {
              const selected = stake === v;
              return (
                <button
                  key={v}
                  type="button"
                  onClick={() => setStake(v)}
                  disabled={submitting}
                  className={cn(
                    "h-8 px-3 rounded-full text-[11px] font-extrabold uppercase tracking-wider transition disabled:opacity-50 border",
                    selected
                      ? cn(tone.chipBg, tone.chipBorder, tone.chipText)
                      : "bg-ink-900 text-ink-300 border-ink-700 hover:border-ink-500 hover:text-white"
                  )}
                >
                  ${v}
                </button>
              );
            })}
          </div>

          {/* Estimated shares + max payout — surface the trade
              math the server will freeze on submit. Same
              `shares = stake / price` formula the route uses. */}
          <div className="rounded-xl border border-ink-700 bg-ink-900/55 px-3 py-2.5 flex items-center justify-between text-[12px]">
            <span className="text-ink-300">
              <span className="text-ink-400 mr-1.5">Shares</span>
              <span className="font-bold text-white tabular-nums">
                {estimatedShares.toFixed(2)}
              </span>
            </span>
            <span className="text-ink-300">
              <span className="text-ink-400 mr-1.5">Max payout</span>
              <span className="font-bold text-white tabular-nums">
                ${maxPayout.toFixed(2)}
              </span>
            </span>
          </div>

          {error && (
            <p className="text-[12px] text-red-300 leading-relaxed text-center">
              {error}
            </p>
          )}

          {/* CTA — full-width, theme-tinted. Disabled while in
              flight so a fast double-tap can't double-bet. */}
          <button
            type="button"
            onClick={placeBet}
            disabled={submitting}
            className={cn(
              "w-full h-12 rounded-2xl text-[14px] font-extrabold transition disabled:opacity-60 inline-flex items-center justify-center gap-2",
              tone.cta
            )}
          >
            {submitting && <Loader2 size={14} className="animate-spin" />}
            {submitting
              ? "Placing bet…"
              : `Place Bet · $${stake.toLocaleString()}`}
          </button>
        </div>
      </div>
    </div>,
    document.body
  );
}

/* ── Helpers ───────────────────────────────────────────────── */

function priceToPct(price: string): number {
  const n = Number(price);
  if (!Number.isFinite(n)) return 0;
  return Math.round(Math.max(0, Math.min(1, n)) * 100);
}

/** Maps the route's typed error codes to a friendly one-liner. */
function friendlyError(
  status: number,
  body: { error?: string; message?: string }
): string {
  // Prefer the server's human message when present.
  if (body.message) return body.message;
  switch (body.error) {
    case "UNAUTHORIZED":
      return "Sign in to place a bet.";
    case "MARKET_NOT_FOUND":
      return "This market no longer exists.";
    case "MARKET_CLOSED":
      return "This market isn't open for bets.";
    case "MARKET_PAST_CLOSE":
      return "Betting has closed on this market.";
    case "OUTCOME_NOT_FOUND":
      return "That outcome can't be matched to the market.";
    case "PRICE_INVALID":
      return "Price is in a bad state — try again in a moment.";
    case "VALIDATION":
      return "Something about that stake didn't pass validation.";
    default:
      return `Couldn't place bet (status ${status}).`;
  }
}
