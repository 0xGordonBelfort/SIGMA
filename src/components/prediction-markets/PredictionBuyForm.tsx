"use client";

// PredictionBuyForm — the actual stake-entry form. Extracted from
// PredictionBetModal so it can also mount inline in the
// /prediction-markets page's right rail without an extra modal hop.
//
// Owns:
//   - stake state (slider + number input + quick picks all bound)
//   - submitting state
//   - inline error
//   - POST to /api/prediction-markets/bet
//   - Friendly error mapping
//   - Calls onSuccess on a 200 response with the server's full
//     payload (updated outcome rows, bet id, etc.) so the caller
//     can refresh displayed prices without a refetch
//
// Does NOT own: portal mounting, ESC handling, body scroll lock,
// modal chrome. Those live in PredictionBetModal which wraps this
// component when the form needs the modal treatment.
//
// `compact` prop tightens spacing + drops the giant glow text-shadow
// for inline rendering in cramped surfaces (the right rail).
//
// PAPER TRADING — this form posts EXCLUSIVELY to the play-money AMM
// ledger at /api/prediction-markets/bet, so its paper labeling is
// intrinsic to the surface (not a per-market conditional): every
// market that reaches this form is a paper market by construction.
// On-chain (escrow) markets route to the wallet-signed
// ParimutuelBetSheet instead and never mount this component.

import { useEffect, useMemo, useState } from "react";
import { Loader2 } from "lucide-react";
import { thesisShares } from "@/lib/thesis/fee";
import { cn } from "@/lib/utils";
import { phoneLayoutNow } from "@/components/feed/home/usePhoneLayout";
import { PhoneWords } from "@/components/ui/PhoneWords";
import { PaperBadge, PaperExplainerLine } from "./PaperBadge";

/* ── Re-exported types ─────────────────────────────────────────
 * Mirrors of the modal's types — kept here so consumers can import
 * from the form file without dragging the modal in. */

export interface BuyFormOutcome {
  id: string;
  label: string;
  /** Decimal string — same shape as LivePredictionCardData. */
  currentPrice: string;
}

export interface BuyFormSuccessOutcome {
  id: string;
  label: string;
  currentPrice: string;
  volumeUsdc: string;
}

export interface BuyFormSuccessPayload {
  betId: string;
  shares: number;
  priceAtBet: number;
  stakeUsdc: number;
  market: {
    volumeUsdc: string;
    betCount: number;
    outcomes: BuyFormSuccessOutcome[];
  };
}

export interface PredictionBuyFormProps {
  marketId: string;
  outcome: BuyFormOutcome;
  onSuccess: (result: BuyFormSuccessPayload) => void;
  /** A thesis market: its five percent comes out of the stake before the
   *  rest buys shares (lib/thesis/fee), as the ledger will take it. */
  thesis?: boolean;
  /** Tightens spacing + drops the giant glow display for inline use. */
  compact?: boolean;
  /** Round 18 (Terminal embed): suppress the paper CHIP and the explainer
   *  line, which do not fit the Terminal's dense rows.
   *
   *  It deliberately no longer suppresses the commit-path copy. This form
   *  posts exclusively to the play-money ledger (see the header), so the
   *  Terminal used to render the identical AMM form with "Place Bet · $250"
   *  and confirm it with "Bet placed — $250" while nothing was ever debited
   *  and nothing can ever pay out. A chip can be dropped for density; the
   *  label on the button a user commits with cannot. */
  hidePaper?: boolean;
}

const MIN_STAKE = 1;
const MAX_STAKE = 10_000;
const STEP = 1;
const DEFAULT_STAKE = 10;
const QUICK_PICKS = [5, 25, 100, 500] as const;

export function PredictionBuyForm({
  marketId,
  outcome,
  onSuccess,
  thesis = false,
  compact = false,
  hidePaper = false,
}: PredictionBuyFormProps) {
  const [stake, setStake] = useState<number>(DEFAULT_STAKE);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Reset stake when the outcome target changes (user clicks a
  // different side without unmounting the form).
  useEffect(() => {
    setStake(DEFAULT_STAKE);
    setError(null);
  }, [outcome.id]);

  const pct = useMemo(() => priceToPct(outcome.currentPrice), [
    outcome.currentPrice,
  ]);
  const priceNum = useMemo(() => {
    const n = Number(outcome.currentPrice);
    return Number.isFinite(n) && n > 0 ? n : 0.5;
  }, [outcome.currentPrice]);
  const estimatedShares = useMemo(
    () => (thesis ? thesisShares(stake, priceNum) : priceNum > 0 ? stake / priceNum : 0),
    [stake, priceNum, thesis]
  );
  const maxPayout = estimatedShares;

  const isYes = outcome.label.toLowerCase() === "yes";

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
          outcomes: BuyFormSuccessOutcome[];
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

  // Theme tokens — green for Yes, red for No. Kept in one place so
  // the slider accent, the big-amount glow, and the CTA all share
  // one source of truth.
  const tone = isYes
    ? {
        text: "text-emerald-300",
        textShadow: compact
          ? undefined
          : "0 0 18px rgba(74, 222, 128, 0.45)",
        accent: "accent-emerald-400",
        chipBg: "bg-emerald-500/15",
        chipBorder: "border-emerald-500/45",
        chipText: "text-emerald-200",
        cta:
          "bg-emerald-400 hover:bg-emerald-300 text-black shadow-[0_8px_24px_-8px_rgba(74,222,128,0.5)]",
      }
    : {
        text: "text-red-300",
        textShadow: compact
          ? undefined
          : "0 0 18px rgba(248, 113, 113, 0.45)",
        accent: "accent-red-400",
        chipBg: "bg-red-500/15",
        chipBorder: "border-red-500/45",
        chipText: "text-red-200",
        cta:
          "bg-red-400 hover:bg-red-300 text-black shadow-[0_8px_24px_-8px_rgba(248,113,113,0.5)]",
      };

  return (
    <div className={cn("space-y-3", compact ? "" : "space-y-5")}>
      {/* Side + price header — tiny in compact, prominent in modal */}
      <div
        className={cn(
          "flex items-baseline justify-between",
          compact ? "text-[11px]" : "text-[13px]"
        )}
      >
        <span className={cn("font-extrabold uppercase tracking-wider", tone.text)}>
          {outcome.label} @ {pct}%
        </span>
        <span className="text-ink-400 tabular-nums">
          {compact ? null : "Cost per share"}
        </span>
      </div>

      {/* Big amount display — anchor of the modal flow; muted in
          compact mode where the right rail header already has its
          own big lead display. */}
      <div
        className={cn(
          "flex items-center justify-center",
          compact ? "py-1" : "py-2"
        )}
      >
        <span
          className={cn(
            "font-extrabold text-white tabular-nums tracking-tight inline-flex items-baseline",
            compact ? "text-2xl" : "text-5xl"
          )}
          style={tone.textShadow ? { textShadow: tone.textShadow } : undefined}
        >
          <span
            className={cn(
              "mr-1 text-white/85",
              compact ? "text-base" : "text-3xl"
            )}
          >
            $
          </span>
          {stake.toLocaleString()}
        </span>
      </div>

      {/* Slider */}
      <div className="space-y-1.5">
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

      {/* Number input — PaperBadge sits AT the stake entry so the
          play-money nature is visible exactly where the $ amount is
          typed, not just in a distant header. */}
      <label className="flex items-center gap-2 text-[10px] uppercase tracking-wider font-bold text-ink-400">
        <span>Stake</span>
        {!hidePaper && <PaperBadge />}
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
          className={cn(
            "flex-1 min-w-0 rounded-lg bg-ink-900 border border-ink-700 px-2 text-sm text-white tabular-nums focus:outline-none focus:border-white/40 disabled:opacity-50",
            compact ? "h-8" : "h-9"
          )}
        />
      </label>

      {/* Quick picks */}
      <div className="flex items-center justify-center gap-1.5 flex-wrap">
        {QUICK_PICKS.map((v) => {
          const selected = stake === v;
          return (
            <button
              key={v}
              type="button"
              onClick={() => setStake(v)}
              disabled={submitting}
              className={cn(
                "px-2.5 rounded-full text-[10px] font-extrabold uppercase tracking-wider transition disabled:opacity-50 border",
                compact ? "h-7" : "h-8",
                selected
                  ? cn(tone.chipBg, tone.chipBorder, tone.chipText)
                  : "bg-ink-800 text-ink-300 border-ink-700 hover:border-ink-500 hover:text-white"
              )}
            >
              ${v}
            </button>
          );
        })}
      </div>

      {/* Estimate strip */}
      <div
        className={cn(
          "rounded-xl border border-ink-700 bg-ink-900/55 flex items-center justify-between text-[11px]",
          compact ? "px-2.5 py-2" : "px-3 py-2.5 text-[12px]"
        )}
      >
        <span className="text-ink-300">
          <span className="text-ink-400 mr-1.5">Shares</span>
          <span className="font-bold text-white tabular-nums">
            {estimatedShares.toFixed(2)}
          </span>
        </span>
        <span className="text-ink-300">
          <span className="text-ink-400 mr-1.5">
            {/* Always "(paper)" — the payout figure comes from the
                play-money ledger regardless of embed. */}
            Max payout (paper)
          </span>
          <span className="font-bold text-white tabular-nums">
            ${maxPayout.toFixed(2)}
          </span>
        </span>
      </div>

      {/* One explainer line per surface — the badge above marks the
          input; this spells out what "paper" means before confirm.
          Suppressed in the Terminal embed (hidePaper). */}
      {!hidePaper && <PaperExplainerLine className="text-center" />}

      {error && (
        <p className="text-[12px] text-red-300 leading-relaxed text-center">
          {error}
        </p>
      )}

      <button
        type="button"
        onClick={placeBet}
        disabled={submitting}
        className={cn(
          "w-full rounded-2xl text-[13px] font-extrabold transition disabled:opacity-60 inline-flex items-center justify-center gap-2",
          compact ? "h-11" : "h-12 text-[14px]",
          tone.cta
        )}
      >
        {submitting && <Loader2 size={14} className="animate-spin" />}
        {/* Never varies on hidePaper — this is the commit control. */}
        {submitting ? (
          <PhoneWords desk="Placing paper bet…" phone="Placing bet…" />
        ) : (
          <PhoneWords
            desk={`Place Paper Bet · $${stake.toLocaleString()}`}
            phone={`Place Bet · $${stake.toLocaleString()}`}
          />
        )}
      </button>
    </div>
  );
}

/* ── Helpers — same shape as PredictionBetModal's so callers
 *    can move between the two without prop adjustments. */

function priceToPct(price: string): number {
  const n = Number(price);
  if (!Number.isFinite(n)) return 0;
  return Math.round(Math.max(0, Math.min(1, n)) * 100);
}

function friendlyError(
  status: number,
  body: { error?: string; message?: string }
): string {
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
    case "RATE_LIMITED":
      return phoneLayoutNow()
        ? "You've reached the limit for this hour. Try again in a bit."
        : "Paper-bet limit reached for this hour — try again in a bit.";
    case "VALIDATION":
      return "Something about that stake didn't pass validation.";
    default:
      return `Couldn't place bet (status ${status}).`;
  }
}
