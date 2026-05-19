"use client";

// LaunchCreateModal — focused, Pump.fun-style modal wrapper that
// hosts either the FairLaunchCreateForm or the
// CreateSigmaPresaleForm depending on context. Modal chrome is
// intentionally minimal: backdrop + dismiss + a portaled, scrollable
// dialog so the form's own two-column layout (form + LaunchPreview)
// reads cleanly without the page's chrome competing for space.
//
// Why a modal instead of inline:
//   • Polymarket-style three-column layout (left nav + middle cue
//     cards + right detail) leaves no room for an inline creation
//     form without crowding the cue-card grid. A modal opens cleanly
//     over the top.
//   • The "Create" affordance on every page (rocket button in
//     PageChrome's right cluster) follows the same convention as the
//     "Suggest a market" plus chip on /prediction-markets — discrete,
//     out of the way, no surface real estate cost.
//
// Two kinds, one wrapper:
//   • kind="FAIR_LAUNCH" → renders FairLaunchCreateForm
//   • kind="PUMP_MAX"    → renders CreateSigmaPresaleForm
// Pages dispatch by passing their kind. Modal owns open/close state
// via props (parent retains the trigger).

import { useEffect } from "react";
import { Coins, Flame, X } from "lucide-react";
import { cn } from "@/lib/utils";
import {
  CreateSigmaPresaleForm,
  type SigmaPresaleSubmitPayload,
} from "./CreateSigmaPresaleForm";
import {
  FairLaunchCreateForm,
  type FairLaunchSubmitPayload,
} from "./FairLaunchCreateForm";

/** Discriminator the modal dispatches on. Matches the on-chain
 *  enum values (PUMP_MAX is the Sigma Presale backend identity). */
export type LaunchCreateKind = "FAIR_LAUNCH" | "PUMP_MAX";

interface LaunchCreateModalProps {
  open: boolean;
  onClose: () => void;
  kind: LaunchCreateKind;
  /** Optional success callback. Fires after the pipeline lands a
   *  confirmed on-chain create. We DON'T auto-close on success here
   *  — the inner form shows a success banner with the mint + tx
   *  hash; users dismiss explicitly when they're ready. Matches
   *  Pump.fun's create flow which keeps you on the confirmation
   *  view until you navigate away. */
  onFairLaunchSubmit?: (payload: FairLaunchSubmitPayload) => Promise<void> | void;
  onPresaleSubmit?: (payload: SigmaPresaleSubmitPayload) => Promise<void> | void;
}

export function LaunchCreateModal({
  open,
  onClose,
  kind,
  onFairLaunchSubmit,
  onPresaleSubmit,
}: LaunchCreateModalProps) {
  // ESC-to-close — matches the SuggestMarketDrawer + every other
  // dismissable surface in the app. Body scroll-lock so the cue
  // cards behind the modal don't drift on a phone scroll.
  useEffect(() => {
    if (!open) return;
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") onClose();
    }
    document.addEventListener("keydown", onKey);
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.removeEventListener("keydown", onKey);
      document.body.style.overflow = prevOverflow;
    };
  }, [open, onClose]);

  if (!open) return null;

  const isPresale = kind === "PUMP_MAX";

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="launch-create-title"
      className="fixed inset-0 z-[120] flex items-start justify-center p-4 sm:p-6 overflow-y-auto"
    >
      {/* Backdrop — click anywhere outside the dialog to dismiss.
          Heavy blur + dim so the modal reads as a fully separate
          surface from the cue cards behind it. */}
      <button
        type="button"
        aria-label="Close create modal"
        onClick={onClose}
        className="fixed inset-0 bg-black/75 backdrop-blur-md cursor-default"
      />

      {/* Dialog body — the form's outer container is already a
          rounded plate, so we only need to give it a width cap and
          let the inner content provide its own chrome. The form
          internally renders a two-column form+LaunchPreview grid
          on lg+, so the modal width breathes accordingly:
            • below sm: full bleed (modal padding handles edges)
            • sm..lg: ~640px (form-only, preview stacks below)
            • lg+: ~960px (form + preview side-by-side) */}
      <div className="relative w-full max-w-[960px] my-4 sm:my-8">
        {/* Header — sticky inside the scroll container so the title
            + close button stay visible while the user scrolls a
            long form. Pure black bg so it visually merges with the
            page chrome instead of looking like a stacked card. */}
        <header className="sticky top-0 z-10 mb-3 px-4 py-3 rounded-2xl bg-ink-900/95 backdrop-blur-md border border-ink-700 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2 min-w-0">
            <span
              className={cn(
                "inline-flex items-center justify-center h-8 w-8 rounded-full border shrink-0",
                isPresale
                  ? "bg-green-500/15 border-green-400/55"
                  : "bg-green-500/15 border-green-400/40"
              )}
              aria-hidden
            >
              {isPresale ? (
                <Flame
                  size={15}
                  className="text-green-300"
                  strokeWidth={2}
                  style={{ filter: "drop-shadow(0 0 4px rgba(74,222,128,0.6))" }}
                />
              ) : (
                <Coins size={15} className="text-green-300" strokeWidth={2} />
              )}
            </span>
            <div className="min-w-0">
              <h2
                id="launch-create-title"
                className="text-[15px] font-extrabold text-white tracking-tight leading-tight"
              >
                {isPresale ? "Start a Sigma Presale" : "Launch a Fair Launch token"}
              </h2>
              <p className="text-[10px] text-ink-400 leading-tight">
                {isPresale
                  ? "3 SOL fee · 1000 SOL graduation · 10 / 21 / 69 split"
                  : "No creation fee · 2% trade fee · graduates ~$100K MC"}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="h-8 w-8 rounded-full inline-flex items-center justify-center bg-white/5 border border-white/15 text-ink-200 hover:bg-white/10 hover:text-white transition shrink-0"
          >
            <X size={14} />
          </button>
        </header>

        {/* Form — the inner form components already render their own
            rounded plates + two-column form+LaunchPreview grids, so
            the modal just provides the outer frame. */}
        <div>
          {isPresale ? (
            <CreateSigmaPresaleForm onSubmit={onPresaleSubmit} />
          ) : (
            <FairLaunchCreateForm onSubmit={onFairLaunchSubmit} />
          )}
        </div>
      </div>
    </div>
  );
}
