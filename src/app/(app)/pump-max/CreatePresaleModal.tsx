"use client";

// CreatePresaleModal — modal wrapper around the full Pump.Max
// CreateForm so the live-room Presale drawer can fire it without
// navigating away from the live room.
//
// Why this exists: the main /pump-max page renders CreateForm as
// the "Create" tab. Inside the live-room drawer we need the same
// flow without losing the live-audio / live-video session, so the
// form sits inside a portal'd modal sheet here. The form itself
// is unchanged — this file only owns the chrome (backdrop, sheet
// container, header with X, body scroll).
//
// Mount lifecycle:
//   • `open === false` → returns null. Mount/unmount is what drives
//     the form's reset (CreateForm holds its own `useState` slots).
//   • `open === true`  → portals into <body> at z-[210] (above the
//     Presale drawer's z-30 so it lands cleanly on top, and above
//     the live-room scrim so taps don't bleed through to the room
//     behind).
//
// Tap-out closes via the backdrop. Esc-to-close is wired so users
// can dismiss without aiming at the X.

import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { X } from "lucide-react";
import { CreateForm } from "./CreateForm";

interface Props {
  open: boolean;
  onClose: () => void;
}

export function CreatePresaleModal({ open, onClose }: Props) {
  // Portal-mount: SSR can't reference document.body, so we wait
  // for the first client render to flip `mounted` and only then
  // call createPortal. Same pattern the live-room drawers use.
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);

  // Esc-to-close + body scroll lock while open. Same pattern as
  // CreateClipModal so the global behaviors stay consistent.
  useEffect(() => {
    if (!open) return;
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") onClose();
    }
    window.addEventListener("keydown", onKey);
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      window.removeEventListener("keydown", onKey);
      document.body.style.overflow = prevOverflow;
    };
  }, [open, onClose]);

  if (!mounted || !open) return null;

  return createPortal(
    <div
      // z-[210] — above the Presale drawer (z-30) and above the
      // live-room scrim layers, but below absolute-top toasts.
      className="fixed inset-0 z-[210] flex items-end sm:items-center justify-center bg-black/80 backdrop-blur-sm p-0 sm:p-4"
      onClick={(e) => {
        // Close on backdrop click — but not when the click bubbled
        // out of the inner sheet (which stops propagation below).
        if (e.target === e.currentTarget) onClose();
      }}
      role="dialog"
      aria-modal="true"
      aria-labelledby="create-presale-modal-title"
    >
      {/* Sheet — bottom-rounded only on mobile (slide-up feel),
          fully rounded on desktop. Width caps at sm:max-w-2xl so
          the form's max-w-2xl interior + sheet padding don't fight
          for room. The body scrolls; the sticky header with the
          close button stays anchored at the top so the user can
          dismiss from anywhere down the form. */}
      <div
        className="relative w-full sm:max-w-2xl max-h-[92vh] overflow-y-auto sm:rounded-3xl rounded-t-3xl bg-ink-950 border border-ink-700 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Sticky header — title + close (X). Same chrome as the
            CreateClipModal header so the two modals read as a
            family. */}
        <div className="sticky top-0 z-10 flex items-center justify-between px-5 py-3 bg-ink-950/95 backdrop-blur border-b border-ink-700/60">
          <h2
            id="create-presale-modal-title"
            className="text-base font-extrabold text-white tracking-tight"
          >
            Launch on Pump.Max
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="h-9 w-9 rounded-full hover:bg-ink-800 inline-flex items-center justify-center text-ink-200 transition"
          >
            <X size={18} />
          </button>
        </div>

        {/* Body — render the existing CreateForm verbatim. The
            form's own padding / max-w-2xl handle layout; we just
            add a small wrapping inset so the form doesn't crash
            into the sheet's rounded corners. */}
        <div className="px-4 sm:px-6 pt-5 pb-8">
          <CreateForm />
        </div>
      </div>
    </div>,
    document.body
  );
}
