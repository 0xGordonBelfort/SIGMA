"use client";

// PredictionBetModal — center-screen modal chrome around the
// extracted <PredictionBuyForm />.
//
// This file used to own the stake-entry logic inline; that's now in
// PredictionBuyForm.tsx so the same form can mount inline in the
// /prediction-markets page right rail without going through a modal.
// The modal here is just the wrapper: portal mount, backdrop, ESC,
// scroll lock, header copy, theme-tinted glow chrome.
//
// External API is unchanged from the previous version — same props,
// same onSuccess shape — so callers (LivePredictionCard etc.) don't
// need to change.

import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { X } from "lucide-react";
import { cn } from "@/lib/utils";
import {
  PredictionBuyForm,
  type BuyFormOutcome,
  type BuyFormSuccessOutcome,
  type BuyFormSuccessPayload,
} from "./PredictionBuyForm";
import { PaperBadge } from "./PaperBadge";

// Type aliases re-exported for back-compat with existing imports
// (LivePredictionCard, page right rail) — they keep importing
// BetSuccessOutcome / BetSuccessPayload from this file.
export type BetSuccessOutcome = BuyFormSuccessOutcome;
export type BetSuccessPayload = BuyFormSuccessPayload;

export interface PredictionBetModalProps {
  open: boolean;
  marketId: string;
  /** Headline question shown as the modal subhead. */
  question: string;
  /** The outcome the user tapped — Yes or No (binary v1). */
  outcome: BuyFormOutcome;
  onClose: () => void;
  /** Fires AFTER a successful 200 from /bet. Modal auto-closes
   *  after this fires. */
  onSuccess: (result: BuyFormSuccessPayload) => void;
  /** A thesis market, whose buys pay a fee (PredictionBuyForm). */
  thesis?: boolean;
  /** Round 18 (Terminal embed): suppress the paper chip + the form's
   *  paper copy. Default false — standalone surfaces unchanged. */
  hidePaper?: boolean;
}

export function PredictionBetModal({
  open,
  marketId,
  question,
  outcome,
  onClose,
  onSuccess,
  thesis = false,
  hidePaper = false,
}: PredictionBetModalProps) {
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);

  // ESC closes, body scroll lock — same hygiene as the rest of
  // the in-app modals.
  useEffect(() => {
    if (!open) return;
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => {
      document.body.style.overflow = prev;
      window.removeEventListener("keydown", onKey);
    };
  }, [open, onClose]);

  if (!mounted || !open) return null;

  const isYes = outcome.label.toLowerCase() === "yes";
  const pct = priceToPct(outcome.currentPrice);

  const tone = isYes
    ? {
        ring: "ring-emerald-500/15",
        border: "border-emerald-500/30",
        glow:
          "0 24px 70px -20px rgba(16,185,129,0.5), 0 0 0 1px rgba(16,185,129,0.08)",
        text: "text-emerald-300",
        headerBg:
          "bg-gradient-to-b from-emerald-500/10 via-emerald-500/5 to-transparent",
      }
    : {
        ring: "ring-red-500/15",
        border: "border-red-500/30",
        glow:
          "0 24px 70px -20px rgba(239,68,68,0.45), 0 0 0 1px rgba(239,68,68,0.08)",
        text: "text-red-300",
        headerBg:
          "bg-gradient-to-b from-red-500/10 via-red-500/5 to-transparent",
      };

  return createPortal(
    <div
      // z-[350] sits above every in-room drawer / scrim so the modal
      // always reads as the active surface. fixed inset-0 resolves
      // to the viewport (NOT the live-room frame) because we portal
      // to document.body.
      className="fixed inset-0 z-[350] bg-black/85 backdrop-blur-md flex items-center justify-center px-4 py-6"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      role="dialog"
      aria-modal="true"
      aria-label={`Place a bet on ${outcome.label}`}
    >
      <div
        className={cn(
          "w-full max-w-[420px] rounded-3xl bg-ink-800 overflow-hidden",
          "border",
          tone.border,
          "ring-1",
          tone.ring
        )}
        style={{ boxShadow: tone.glow }}
      >
        {/* Header */}
        <div className={cn("relative px-6 pt-6 pb-4", tone.headerBg)}>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="absolute top-4 right-4 h-9 w-9 rounded-full hover:bg-ink-800 inline-flex items-center justify-center text-ink-300"
          >
            <X size={18} />
          </button>
          {/* Paper chip in the title row — this modal only ever
              wraps PredictionBuyForm, which posts to the play-money
              AMM ledger; escrow markets use ParimutuelBetSheet and
              never open this modal. The form body carries the full
              explainer line, so the header keeps just the chip. */}
          <h3 className="text-[17px] font-extrabold tracking-tight text-white pr-12 flex items-center gap-2 flex-wrap">
            <span>
              Betting <span className={tone.text}>{outcome.label}</span> at{" "}
              <span className={tone.text}>{pct}%</span>
            </span>
            {!hidePaper && <PaperBadge />}
          </h3>
          <p className="text-[12px] text-ink-300 leading-snug mt-1 line-clamp-3">
            {question}
          </p>
        </div>

        {/* Body — the extracted form does all the heavy lifting.
            Modal closes on success after invoking the caller's
            onSuccess so the caller can refresh its displayed
            prices before the modal disappears. */}
        <div className="px-6 pb-6 pt-3">
          <PredictionBuyForm
            marketId={marketId}
            outcome={outcome}
            thesis={thesis}
            hidePaper={hidePaper}
            onSuccess={(result) => {
              onSuccess(result);
              onClose();
            }}
          />
        </div>
      </div>
    </div>,
    document.body
  );
}

function priceToPct(price: string): number {
  const n = Number(price);
  if (!Number.isFinite(n)) return 0;
  return Math.round(Math.max(0, Math.min(1, n)) * 100);
}
