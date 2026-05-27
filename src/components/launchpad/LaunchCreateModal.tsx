"use client";

// LaunchCreateModal — centered creation modal opened from the Rocket
// chip on /launchpad or the Flame chip on /presale. Mirrors the
// canonical DesktopLiveRoomModal chrome EXACTLY — same backdrop
// treatment, same rounded-3xl frame, same sigma-green ring boxShadow,
// same containment trick — so the two surfaces feel like siblings
// even though one hosts a live room and the other a creation form.
//
// Visual mirror reference (src/components/nav/DesktopLiveRoomModal.tsx):
//   • Backdrop = a full-viewport <button> at bg-black/70 + backdrop-
//     blur-sm. Click anywhere to close. role="dialog" + aria-modal.
//   • Frame = rounded-3xl, border-ink-600, bg-black, overflow-hidden.
//     Inline boxShadow combines a heavy drop ("0 24px 60px black/70")
//     with a 1px sigma-green ring inset ("0 0 0 1px rgba(74,222,128,
//     0.15)") so the modal reads as a Sigma surface, not a generic
//     dialog.
//   • Frame uses `transform: translateZ(0)`, `contain: layout style
//     paint`, and `isolation: isolate` so any descendant
//     `position: fixed` (the form's LaunchPreview sticky aside, for
//     instance) stays scoped to the frame instead of escaping to
//     document.body. Same containment trick the live-room modal
//     uses for MobileLiveLayout's drawers.
//   • Floating top-right close button at z-[140] above the form
//     chrome. bg-black/65 + backdrop-blur + white/30 border so it
//     reads as a separate control regardless of the form's
//     internal scroll state.
//
// Differences from the live-room modal:
//   • Width cap is wider (920px vs 520px) — the form's lg+ two-
//     column layout (form + LaunchPreview sticky aside) needs the
//     real estate. Below lg the modal pads down naturally because
//     the form's grid collapses to one column.
//   • Always-visible (no `hidden lg:flex`) — creation should work
//     on phones too. The live-room modal's lg-only gate is because
//     mobile gets a different bottom-sheet drawer; we don't have
//     that here.
//   • Inner content scrolls — the form is taller than the viewport
//     on most screens, so `overflow-y-auto` lets users scroll within
//     the frame while the chrome stays static.
//
// Kind dispatch:
//   • kind="FAIR_LAUNCH" → FairLaunchCreateForm (no creation fee)
//   • kind="PUMP_MAX"    → CreateSigmaPresaleForm (3 SOL fee,
//                          1000 SOL graduation)

import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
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
 *  enum values (PUMP_MAX is the Sigma Presale backend identity;
 *  preserved across the frontend rebrand). */
export type LaunchCreateKind = "FAIR_LAUNCH" | "PUMP_MAX";

interface LaunchCreateModalProps {
  open: boolean;
  onClose: () => void;
  kind: LaunchCreateKind;
  /** Optional success callback. Fires after the pipeline lands a
   *  confirmed on-chain create. We DON'T auto-close on success —
   *  the inner form shows a success banner with the mint + tx
   *  hash; users dismiss explicitly when they're ready. */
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
  // ESC-to-close + body scroll-lock. Same lifecycle the SuggestMarketDrawer
  // and other dismissable surfaces use across the app.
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

  // Portal mount — gate the first paint on the client. The modal
  // renders to document.body so it escapes the launchpad page's
  // sticky header stacking context (`sticky top-0 z-20` on
  // PageChrome). Without this, the modal could land beneath the
  // header even at z-[120] because the parent middle column's
  // transform/contain ancestor scoped the z-index.
  const [mounted, setMounted] = useState(false);
  useEffect(() => {
    setMounted(true);
  }, []);

  if (!open || !mounted) return null;

  const isPresale = kind === "PUMP_MAX";

  return createPortal(
    <div
      className="fixed inset-0 z-[200] flex items-center justify-center px-4 py-6"
      role="dialog"
      aria-modal="true"
      aria-labelledby="launch-create-title"
    >
      {/* Backdrop — 70% black, click-to-close. Same as the
          DesktopLiveRoomModal backdrop. */}
      <button
        type="button"
        aria-label="Close create modal"
        onClick={onClose}
        className="absolute inset-0 bg-black/70 backdrop-blur-sm cursor-default"
      />

      {/* Frame — borrowed wholesale from DesktopLiveRoomModal:
          rounded-3xl + ink-600 border + black bg + sigma-green ring
          boxShadow. Containment via transform/contain/isolation so
          the inner LaunchPreview's sticky positioning resolves
          against the frame, not the viewport. Width caps at 920px
          on lg+ to fit the form's two-column layout. */}
      <div
        className={cn(
          "relative w-full max-w-[520px] rounded-3xl border border-ink-600 bg-black overflow-hidden flex flex-col"
        )}
        style={{
          // Matches the live audio/video space modal envelope —
          // same 520px phone-shape so every major modal in the
          // app (Create, Live Room, Detail) reads as one system.
          maxWidth: 520,
          height: "min(960px, 96vh)",
          transform: "translateZ(0)",
          contain: "layout style paint",
          isolation: "isolate",
          boxShadow:
            "0 24px 60px rgba(0, 0, 0, 0.7), 0 0 0 1px rgba(74, 222, 128, 0.15)",
        }}
      >
        {/* Floating close button — top-right, z-[140] above the
            scrolling form chrome. Exact same chip as the live-room
            modal's close button. */}
        <button
          type="button"
          aria-label="Close create modal"
          onClick={onClose}
          className="absolute top-3 right-3 z-[140] h-8 w-8 rounded-full bg-black/65 backdrop-blur border border-white/30 inline-flex items-center justify-center text-white hover:bg-black/85 transition"
        >
          <X size={14} />
        </button>

        {/* Header — icon + title + economics subhead. Sits inside
            the frame's overflow:hidden so it never scrolls; the
            form content below gets its own scroll container. */}
        <header className="shrink-0 px-5 pt-4 pb-3 border-b border-ink-700/70 flex items-center gap-2.5">
          <span
            className={cn(
              "inline-flex items-center justify-center h-9 w-9 rounded-full border shrink-0",
              // Presale halo flips to blue to match the rest of the
              // presale color story; fair launches stay green.
              isPresale
                ? "bg-blue-500/15 border-blue-400/55"
                : "bg-green-500/15 border-green-400/40"
            )}
            aria-hidden
          >
            {isPresale ? (
              <Flame
                size={16}
                className="text-blue-300"
                strokeWidth={2}
                style={{ filter: "drop-shadow(0 0 4px rgba(59,130,246,0.6))" }}
              />
            ) : (
              <Coins size={16} className="text-green-300" strokeWidth={2} />
            )}
          </span>
          <div className="min-w-0">
            <h2
              id="launch-create-title"
              className="text-[15px] font-extrabold text-white tracking-tight leading-tight"
            >
              {isPresale ? "Create Sigma Presale" : "Launch a Fair Launch token"}
            </h2>
            <p className="text-[10px] text-ink-400 leading-tight">
              {isPresale
                ? "3 SOL fee · 1000 SOL graduation · 10 / 21 / 69 split"
                : "No creation fee · 1.5% trade fee · graduates at ~$69K MC"}
            </p>
          </div>
        </header>

        {/* Scroll container — the form's two-column grid + sticky
            LaunchPreview live in here. overflow-y-auto so long forms
            (description + socials + first buy) scroll without the
            modal frame stretching past the viewport. */}
        <div className="flex-1 min-h-0 overflow-y-auto p-4">
          {isPresale ? (
            <CreateSigmaPresaleForm onSubmit={onPresaleSubmit} />
          ) : (
            <FairLaunchCreateForm onSubmit={onFairLaunchSubmit} />
          )}
        </div>
      </div>
    </div>,
    document.body
  );
}
