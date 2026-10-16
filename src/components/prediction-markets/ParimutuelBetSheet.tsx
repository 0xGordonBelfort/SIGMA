"use client";

// ParimutuelBetSheet — the V3 (real-money parimutuel) bet flow. Opened from a
// card's YES / NO button when the market is `engine = PARIMUTUEL`. Replaces the
// AMM PredictionBetModal/PredictionBuyForm for these markets.
//
//   side header (YES green / NO red)
//   → stake (currency-aware slider + presets + input)
//   → LIVE projected payout & multiple (accounts for your own stake joining
//     the pool — same math the escrow program runs)
//   → wallet-signed deposit
//
// ── MONEY SAFETY ────────────────────────────────────────────────────────────
// Presentational. It ASSEMBLES the place_bet deposit intent; it does NOT move
// funds itself. The real deposit is a wallet-signed `place_bet` to the audited
// escrow program (verifiable on Solscan), executed by the host's `onPlaced`
// handler. When `onPlaced` is wired (every production mount) the success state
// is a REAL receipt — the bet executed, with the tx signature when the handler
// returns it. Only the default no-op stub keeps the legacy "activates once the
// escrow program is deployed" copy.
// ─────────────────────────────────────────────────────────────────────────────

import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Check, Loader2, ShieldCheck, X } from "lucide-react";
import { cn } from "@/lib/utils";
import { useSolUsd } from "@/lib/launchpad/useSolUsd";
import { EXPLORER_CLUSTER_PARAM } from "@/lib/solanaConfig";
import {
  computeOdds,
  DEFAULT_TOTAL_FEE_BPS,
  formatAmountUsd,
  formatMultiple,
  projectWin,
  tokensToRaw,
  type PredictionCurrency,
} from "@/lib/parimutuel";

type Side = "YES" | "NO";

export interface PlaceBetIntent {
  marketId: string;
  side: Side;
  currency: PredictionCurrency;
  stakeRaw: string; // base units, serialized
}

export interface PlacedBetResult {
  /** Confirmed on-chain tx signature of the escrow deposit, when available —
   *  shown in the success receipt with an explorer link. */
  signature?: string;
}

export interface ParimutuelBetSheetProps {
  open: boolean;
  onClose: () => void;
  marketId: string;
  question: string;
  side: Side;
  currency: PredictionCurrency;
  poolYesRaw?: string | number | null;
  poolNoRaw?: string | number | null;
  totalFeeBps?: number;
  /** Wallet-sign seam — see MONEY SAFETY. Default no-op resolves instantly.
   *  Wired handlers may return the confirmed tx signature so the success
   *  state can link the on-chain receipt. */
  onPlaced?: (
    intent: PlaceBetIntent
  ) => Promise<PlacedBetResult | void> | PlacedBetResult | void;
}

// USD-FIRST (founder 2026-08-23): the stake is DOLLARS for BOTH
// currencies — SOL markets size the on-chain leg at the live rate (fail
// closed while it's down). CURRENCY_MIN keeps the program's own floor.
const PRESETS_USD = [5, 25, 100, 500];
const BOUNDS_USD = { min: 1, max: 10_000, step: 1, default: 25 };
const CURRENCY_MIN: Record<PredictionCurrency, number> = {
  SOL: 0.01,
  USDC: 5,
};

export function ParimutuelBetSheet({
  open,
  onClose,
  marketId,
  question,
  side,
  currency,
  poolYesRaw,
  poolNoRaw,
  totalFeeBps,
  onPlaced,
}: ParimutuelBetSheetProps) {
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);

  const bounds = BOUNDS_USD;
  // Live rate — sizes a SOL-market stake from the typed dollars.
  const { price: solUsd } = useSolUsd();
  const [stake, setStake] = useState(bounds.default);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  // Whether the success state reflects a REAL executed on-chain bet (onPlaced
  // was wired and resolved) vs the unwired no-op stub — and the tx signature
  // when the handler returned one. Drives which DoneState copy renders.
  const [placedOnChain, setPlacedOnChain] = useState(false);
  const [placedSig, setPlacedSig] = useState<string | null>(null);
  const closeTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Reset on open / when side/currency changes.
  useEffect(() => {
    if (!open) return;
    setStake(BOUNDS_USD.default);
    setSubmitting(false);
    setError(null);
    setDone(false);
    setPlacedOnChain(false);
    setPlacedSig(null);
    if (closeTimer.current) {
      clearTimeout(closeTimer.current);
      closeTimer.current = null;
    }
  }, [open, side, currency]);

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

  useEffect(
    () => () => {
      if (closeTimer.current) clearTimeout(closeTimer.current);
    },
    []
  );

  const isYes = side === "YES";
  // Dollars → currency tokens → raw. Null while a SOL market has no rate.
  const stakeTokens =
    currency === "USDC" ? stake : solUsd != null ? stake / solUsd : null;
  const stakeRaw =
    stakeTokens != null ? tokensToRaw(stakeTokens, currency) : 0n;
  const odds = useMemo(
    () => computeOdds(poolYesRaw, poolNoRaw, totalFeeBps ?? undefined),
    [poolYesRaw, poolNoRaw, totalFeeBps]
  );
  const projection = useMemo(
    () => projectWin(stakeRaw, side, poolYesRaw, poolNoRaw, totalFeeBps ?? undefined),
    [stakeRaw, side, poolYesRaw, poolNoRaw, totalFeeBps]
  );

  const tone = isYes
    ? {
        text: "text-emerald-300",
        soft: "bg-emerald-500/10 border-emerald-400/40",
        accent: "accent-emerald-400",
        glow: "0 -24px 64px -12px rgba(0,0,0,0.78), 0 0 36px -8px rgba(16,185,129,0.22)",
        cta: "from-emerald-400 to-emerald-500 border-emerald-300/60 hover:from-emerald-300 hover:to-emerald-400",
        ctaShadow: "0 10px 28px -8px rgba(16,185,129,0.55), 0 1px 0 0 rgba(255,255,255,0.25) inset",
      }
    : {
        text: "text-rose-300",
        soft: "bg-rose-500/10 border-rose-400/40",
        accent: "accent-rose-400",
        glow: "0 -24px 64px -12px rgba(0,0,0,0.78), 0 0 36px -8px rgba(244,63,94,0.22)",
        cta: "from-rose-400 to-rose-500 border-rose-300/60 hover:from-rose-300 hover:to-rose-400",
        ctaShadow: "0 10px 28px -8px rgba(244,63,94,0.55), 0 1px 0 0 rgba(255,255,255,0.25) inset",
      };

  function clampStake(v: number) {
    if (!Number.isFinite(v)) return;
    setStake(Math.min(bounds.max, Math.max(bounds.min, v)));
  }

  async function handlePlace() {
    if (submitting || done) return;
    if (currency === "SOL" && (solUsd == null || stakeTokens == null)) {
      setError("Live price unavailable — try again in a moment.");
      return;
    }
    if (stake < bounds.min || (stakeTokens ?? 0) < CURRENCY_MIN[currency]) {
      setError(
        `Minimum bet is ${formatAmountUsd(CURRENCY_MIN[currency], currency, solUsd)}.`
      );
      return;
    }
    setSubmitting(true);
    setError(null);
    try {
      const res = (await onPlaced?.({
        marketId,
        side,
        currency,
        stakeRaw: stakeRaw.toString(),
      })) as PlacedBetResult | undefined;
      setPlacedOnChain(!!onPlaced);
      setPlacedSig(res?.signature ?? null);
      setDone(true);
      // Real on-chain bets keep the receipt up until the user dismisses it —
      // auto-vanishing a receipt for moved funds invites a duplicate bet.
      // Only the unwired no-op stub keeps the legacy auto-close.
      if (!onPlaced) {
        closeTimer.current = setTimeout(() => onClose(), 2200);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not place bet.");
    } finally {
      setSubmitting(false);
    }
  }

  if (!mounted) return null;

  return createPortal(
    <>
      <div
        className={cn(
          "fixed inset-0 z-[300] bg-black/70 backdrop-blur-md transition-opacity duration-300",
          open ? "opacity-100" : "opacity-0 pointer-events-none"
        )}
        onClick={() => !submitting && onClose()}
        aria-hidden
      />
      <div
        role="dialog"
        aria-modal="true"
        aria-label={`Bet ${side}`}
        className={cn(
          "fixed inset-x-0 bottom-0 z-[310] rounded-t-[18px] bg-ink-900",
          "flex flex-col max-h-[92dvh] mx-auto max-w-[480px]",
          "transition-transform duration-300 ease-out",
          open ? "translate-y-0" : "translate-y-full"
        )}
        style={{ paddingBottom: "env(safe-area-inset-bottom)", boxShadow: tone.glow }}
      >
        <div className="flex items-center justify-center pt-2.5 pb-1 shrink-0">
          <div className="h-[5px] w-12 rounded-full bg-ink-600/80" />
        </div>

        {/* Header */}
        <div className="shrink-0 px-5 pt-1.5 pb-3 flex items-start justify-between gap-3">
          <div className="min-w-0">
            <h2 className="text-[19px] font-extrabold tracking-tight text-white">
              Betting <span className={tone.text}>{side}</span>
            </h2>
            <p className="text-[12px] text-ink-300 mt-1 leading-snug line-clamp-2">
              {question}
            </p>
          </div>
          <button
            type="button"
            onClick={() => !submitting && onClose()}
            aria-label="Close"
            className="h-9 w-9 rounded-full inline-flex items-center justify-center text-ink-300 hover:text-white bg-ink-800/70 hover:bg-ink-700 border border-ink-700/60 transition shrink-0"
          >
            <X size={15} />
          </button>
        </div>

        {done ? (
          <DoneState
            side={side}
            stake={stake}
            currency={currency}
            tone={tone}
            placed={placedOnChain}
            signature={placedSig}
            onClose={onClose}
          />
        ) : (
          <div className="flex flex-col flex-1 min-h-0">
            <div className="flex-1 overflow-y-auto px-5 py-3 space-y-4">
              {/* Big stake display */}
              <div className="text-center py-1">
                <span
                  className="text-[40px] font-extrabold text-white tabular-nums tracking-tight"
                  style={{ textShadow: isYes ? "0 0 20px rgba(16,185,129,0.4)" : "0 0 20px rgba(244,63,94,0.4)" }}
                >
                  {`$${stake.toLocaleString()}`}
                </span>
              </div>

              {/* Slider */}
              <div className="space-y-1.5">
                <input
                  type="range"
                  min={bounds.min}
                  max={bounds.max}
                  step={bounds.step}
                  value={stake}
                  onChange={(e) => clampStake(Number(e.target.value))}
                  disabled={submitting}
                  className={cn("w-full cursor-pointer disabled:opacity-50", tone.accent)}
                />
                <div className="flex items-center justify-between text-[10px] uppercase tracking-[0.16em] font-bold text-ink-500">
                  <span>{`$${bounds.min.toLocaleString()}`}</span>
                  <span>{`$${bounds.max.toLocaleString()}`}</span>
                </div>
              </div>

              {/* Presets + input */}
              <div className="flex items-center gap-1.5">
                {PRESETS_USD.map((v) => {
                  const on = stake === v;
                  return (
                    <button
                      key={v}
                      type="button"
                      onClick={() => setStake(v)}
                      disabled={submitting}
                      className={cn(
                        "flex-1 py-1.5 rounded-lg text-[11.5px] font-bold tabular-nums transition border disabled:opacity-50",
                        on
                          ? cn(tone.soft, tone.text)
                          : "bg-ink-900/50 border-ink-700/60 text-ink-400 hover:text-ink-200 hover:border-ink-600"
                      )}
                    >
                      {`$${v}`}
                    </button>
                  );
                })}
                <input
                  type="number"
                  inputMode="decimal"
                  min={bounds.min}
                  max={bounds.max}
                  step={bounds.step}
                  value={stake}
                  onChange={(e) => clampStake(Number(e.target.value))}
                  disabled={submitting}
                  className="w-[84px] h-8 rounded-lg bg-ink-950/70 border border-ink-700 px-2 text-[13px] text-white tabular-nums text-right focus:outline-none focus:border-white/40 disabled:opacity-50"
                />
              </div>

              {/* Projection */}
              <div className={cn("rounded-2xl border px-4 py-3 space-y-2", tone.soft)}>
                <div className="flex items-center justify-between">
                  <span className="text-[12px] text-ink-300">If {side} wins</span>
                  <span className="text-[12px] font-bold tabular-nums text-white">
                    {formatMultiple(projection.multiple)}
                  </span>
                </div>
                <div className="flex items-baseline justify-between">
                  <span className="text-[12px] text-ink-300">You receive</span>
                  <span className={cn("text-[20px] font-extrabold tabular-nums", tone.text)}>
                    {formatAmountUsd(projection.payoutRaw, currency, solUsd)}
                  </span>
                </div>
                <div className="flex items-center justify-between text-[11px] text-ink-500 pt-1 border-t border-white/5">
                  <span>
                    Profit {formatAmountUsd(projection.profitRaw, currency, solUsd)}
                  </span>
                  <span>{odds.empty ? "First bet sets the line" : `Pot ${formatAmountUsd(odds.potRaw, currency, solUsd)}`}</span>
                </div>
              </div>

              {/* Trust line */}
              <div className="flex items-center gap-2 px-1 text-[11px] text-ink-400">
                <ShieldCheck size={13} className="text-ink-300 shrink-0" />
                <span>
                  Your stake is escrowed on-chain. Winners split the pot minus{" "}
                  {/* The fallback is the CONSTANT, not a retyped 500 — and the
                      rate is not rounded. `.toFixed(0)` printed a 250-bps
                      market as "3%" and a 450-bps one as "5%", so the number
                      beside "verifiable on Solscan" was not the number the
                      chain charges. Number() drops trailing zeros without
                      rounding: 500 -> "5", 130 -> "1.3", 30 -> "0.3".
                      PARIMUTUEL take rate — not a swap fee. fees.ts has no
                      prediction tier; do not cross-wire the two models. */}
                  {String(Number(((totalFeeBps ?? DEFAULT_TOTAL_FEE_BPS) / 100).toFixed(2)))}% —
                  verifiable on Solscan.
                </span>
              </div>

              {error && (
                <div className="rounded-xl border border-red-500/40 bg-red-500/10 px-3.5 py-2.5 text-[12.5px] font-semibold text-red-200">
                  {error}
                </div>
              )}
            </div>

            {/* Footer CTA */}
            <div className="shrink-0 px-5 pt-2 pb-4">
              <button
                type="button"
                onClick={handlePlace}
                disabled={submitting}
                className={cn(
                  "w-full rounded-2xl py-3.5 text-[14px] font-extrabold tracking-tight transition-all duration-200 inline-flex items-center justify-center gap-2 bg-gradient-to-b text-black border active:scale-[0.985] disabled:opacity-70",
                  tone.cta
                )}
                style={{ boxShadow: tone.ctaShadow }}
              >
                {submitting ? (
                  <>
                    <Loader2 size={15} className="animate-spin" />
                    Preparing…
                  </>
                ) : (
                  `Bet $${stake.toLocaleString()} on ${side}`
                )}
              </button>
            </div>
          </div>
        )}
      </div>
    </>,
    document.body
  );
}

function DoneState({
  side,
  stake,
  currency,
  tone,
  placed,
  signature,
  onClose,
}: {
  side: Side;
  stake: number;
  currency: PredictionCurrency;
  tone: { text: string };
  /** True when `onPlaced` was wired and resolved — the bet EXECUTED on-chain
   *  (funds moved). False only for the unwired no-op stub. */
  placed: boolean;
  signature: string | null;
  onClose: () => void;
}) {
  return (
    <div className="flex-1 overflow-y-auto px-6 py-8 flex flex-col items-center text-center">
      <div
        className={cn(
          "h-16 w-16 rounded-full inline-flex items-center justify-center border mb-4",
          side === "YES"
            ? "bg-emerald-500/15 border-emerald-400/40"
            : "bg-rose-500/15 border-rose-400/40"
        )}
      >
        <Check size={28} className={tone.text} />
      </div>
      {placed ? (
        // Real executed bet — receipt copy + tx signature / explorer link
        // (grammar copied from MobileLiveLayout's trade-sheet success state).
        <>
          <h3 className="text-[18px] font-extrabold text-white">Bet placed</h3>
          <p className="text-[13px] text-ink-300 mt-1.5 max-w-[320px] leading-relaxed">
            <span className="font-semibold text-white">
              {`$${stake.toLocaleString()}`}
            </span>{" "}
            is escrowed on-chain on{" "}
            <span className={cn("font-semibold", tone.text)}>{side}</span>. Your
            bet PDA and payout are verifiable on Solscan.
          </p>
          {signature && (
            <div className="mt-4 w-full max-w-[320px] rounded-xl border border-green-400/50 bg-green-500/15 px-3 py-2 text-left space-y-1">
              <div className="font-mono text-[10px] text-green-100/90 break-all">
                tx: {signature.slice(0, 32)}…
              </div>
              <a
                href={`https://explorer.solana.com/tx/${signature}${EXPLORER_CLUSTER_PARAM}`}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-block text-[11px] underline text-green-300 hover:text-green-200"
              >
                View on Solana Explorer
              </a>
            </div>
          )}
          <button
            type="button"
            onClick={onClose}
            className="mt-5 w-full max-w-[320px] h-10 rounded-xl bg-white/10 border border-white/15 text-white text-[12px] font-extrabold tracking-wide hover:bg-white/15 transition"
          >
            Done
          </button>
        </>
      ) : (
        // Unwired no-op stub — nothing moved; keep the legacy pre-deploy copy.
        <>
          <h3 className="text-[18px] font-extrabold text-white">Bet ready</h3>
          <p className="text-[13px] text-ink-300 mt-1.5 max-w-[320px] leading-relaxed">
            Sign in your wallet to deposit{" "}
            <span className="font-semibold text-white">
              {`$${stake.toLocaleString()}`}
            </span>{" "}
            on <span className={cn("font-semibold", tone.text)}>{side}</span> to
            the market escrow. Your bet PDA and payout are verifiable on
            Solscan.
          </p>
          <div className="mt-4 px-3 py-1.5 rounded-full bg-ink-800/70 border border-ink-700 text-[11px] text-ink-400">
            On-chain betting activates once the escrow program is deployed.
          </div>
        </>
      )}
    </div>
  );
}
