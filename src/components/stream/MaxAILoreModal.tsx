"use client";

// MaxAILoreModal — mid-stream lore editor for the room's Co-Pilot.
//
// REWRITE — stripped back to basics after repeated conflicts with
// ChatDrawer. Previous attempts tried to share ChatDrawer's
// containment scope (frameRef + PortalRootProvider), which made
// the lore drawer's `position: fixed` auto-height resolution
// fragile and let the two drawers stack vertically when both were
// open. This version is fully independent:
//
//   • Portals to `document.body` — NOT to the modal frame ref.
//     That escapes every containment / transform / contain ancestor
//     between here and the viewport, so `position: fixed` resolves
//     to the actual viewport coordinate space. No more "two
//     drawers in the same containing block trip over each other".
//
//   • Bottom-anchored sheet — `fixed inset-x-0 bottom-0`. Height
//     is content-driven, capped at `max-h-[85vh]` so the drawer
//     never eats the whole screen. No `top:` anchor, no manual
//     height calc, no top+bottom auto-resolution to rely on.
//
//   • Centered at modal width on desktop via `mx-auto` +
//     `max-w-[520px]`. Full viewport width on mobile.
//
//   • z-[300] / z-[310] — well above ChatDrawer's z-[200] panel
//     and any other drawer in the room, so the lore drawer
//     always paints on top even when peers are mid-transition.
//
// Behavior remains the same: opened from the 3-dot menu's "Edit
// Max AI Lore" item (intent="edit"), or as the lore-collection
// step when the host flips Co-Pilot ON from the toggle row
// (intent="enable"). Save POSTs through to PUT
// /api/streams/{id}/copilot which writes `coPilotContext` and
// (in the enable path) flips `coPilotEnabled` true, firing the
// bot-spawn lifecycle hook server-side.

import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { X } from "lucide-react";
import { Textarea } from "@/components/ui/Input";
import { MaxOrb } from "@/components/max/MaxOrb";
import { cn } from "@/lib/utils";

interface MaxAILoreModalProps {
  open: boolean;
  /** Current lore from the Stream column. Hydrates the textarea on
   *  open. Empty string when null. */
  initialContext: string;
  /** Save handler — parent owns the actual PUT to
   *  /api/streams/{id}/copilot. Receives the trimmed string (or
   *  empty for "clear lore"). Returns a promise so the drawer can
   *  show a busy state during the request and close after success. */
  onSave: (nextContext: string) => Promise<void> | void;
  onClose: () => void;
}

export function MaxAILoreModal({
  open,
  initialContext,
  onSave,
  onClose,
}: MaxAILoreModalProps) {
  const [draft, setDraft] = useState(initialContext);
  const [busy, setBusy] = useState(false);
  const [mounted, setMounted] = useState(false);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);

  // SSR-safe mount gate. `document.body` doesn't exist on the
  // server, so the portal call has to wait for client-side mount.
  useEffect(() => {
    setMounted(true);
  }, []);

  // Hydrate the draft from `initialContext` whenever the drawer
  // opens — reopening after a previous edit shows the up-to-date
  // saved value, not the prior draft. Focus the textarea so the
  // host can start typing immediately.
  useEffect(() => {
    if (open) {
      setDraft(initialContext);
      queueMicrotask(() => textareaRef.current?.focus());
    }
  }, [open, initialContext]);

  // Lock body scroll while the drawer is open.
  useEffect(() => {
    if (!open) return;
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = prev;
    };
  }, [open]);

  // ESC-to-close.
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  if (!mounted) return null;

  const handleSave = async () => {
    setBusy(true);
    try {
      await onSave(draft.trim());
      onClose();
    } finally {
      setBusy(false);
    }
  };

  return createPortal(
    <>
      {/* Backdrop — full viewport, 55% black, click to close.
          z-[300] sits above every in-room overlay so the chat
          drawer / pinned response / etc. all get visually muted
          when the lore drawer is up. Fades in/out alongside the
          panel slide for a clean entrance/exit. */}
      <div
        className={cn(
          "fixed inset-0 z-[300] bg-black/55 transition-opacity duration-300",
          open ? "opacity-100" : "opacity-0 pointer-events-none"
        )}
        onClick={onClose}
        aria-hidden
      />

      {/* Drawer panel — bottom-anchored, slides up from the screen
          edge. Centered horizontally with `max-w-[520px] mx-auto`
          so it matches the desktop phone-frame width without
          breaking out. On mobile it spans the full viewport width.
          Content-sized height, capped at 85vh so it never feels
          like a full-screen takeover. z-[310] beats the backdrop
          + every drawer in the room. */}
      <div
        className={cn(
          "fixed inset-x-0 bottom-0 z-[310] mx-auto",
          "max-w-[520px] max-h-[85vh]",
          "rounded-t-3xl border-t-2 border-green-500/55 bg-ink-800 shadow-2xl",
          "transition-transform duration-300 ease-out",
          "flex flex-col"
        )}
        style={{
          paddingBottom: "env(safe-area-inset-bottom)",
          transform: open ? "translateY(0)" : "translateY(100%)",
          boxShadow:
            "0 -12px 32px rgba(0, 0, 0, 0.55), 0 0 18px rgba(74, 222, 128, 0.22), inset 0 0 14px rgba(74, 222, 128, 0.06)",
        }}
        role="dialog"
        aria-modal="true"
        aria-label="Edit Maxx AI lore"
      >
        {/* Drag-handle pill */}
        <div className="shrink-0 flex items-center justify-center pt-2 pb-1">
          <div className="h-1 w-10 rounded-full bg-ink-600" />
        </div>

        {/* Header row — glowing MaxOrb (canvas) + branded title
            "Set Max AI Lore" with AI in Sigma-green. Close X on
            the right. */}
        <div className="shrink-0 flex items-center gap-2.5 px-4 py-2 border-b border-green-500/25">
          <span
            className="inline-flex items-center justify-center shrink-0"
            aria-hidden
            style={{
              filter:
                "brightness(1.25) saturate(2.4) contrast(1.25)",
            }}
          >
            <MaxOrb size={32} glow breathing />
          </span>
          <div className="flex-1 min-w-0">
            <div className="text-[14px] font-extrabold text-white leading-tight">
              Set Maxx{" "}
              <span
                className="text-green-300"
                style={{
                  textShadow:
                    "0 0 6px rgba(74, 222, 128, 0.85), 0 0 14px rgba(74, 222, 128, 0.45)",
                }}
              >
                AI
              </span>{" "}
              Lore
            </div>
            <div className="text-[11px] text-ink-400 leading-tight">
              Scoped to this space — cleared when the room ends.
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="h-8 w-8 rounded-full bg-white/5 hover:bg-white/10 inline-flex items-center justify-center text-white/80 hover:text-white transition"
          >
            <X size={14} />
          </button>
        </div>

        {/* Body — textarea + counter. `flex-1 min-h-0 overflow-y-auto`
            so the body fills the remaining space inside the panel,
            and scrolls internally if the keyboard ever pushes
            content up on mobile. */}
        <div className="flex-1 min-h-0 overflow-y-auto px-4 py-3">
          <label
            className="text-[11px] uppercase tracking-wider text-green-300/85 font-bold mb-1.5 block"
            htmlFor="copilot-lore-mid-stream"
          >
            Give Maxx context for this space
          </label>
          <Textarea
            ref={textareaRef}
            id="copilot-lore-mid-stream"
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            rows={6}
            maxLength={1000}
            placeholder="e.g. We're discussing the upcoming mainnet launch. Focus on technical questions and avoid speculative price talk."
            className="bg-ink-900 border-green-500/40 focus:border-green-400 text-white placeholder:text-ink-500"
          />
          <div className="mt-1.5 text-[10px] text-ink-400 text-right tabular-nums">
            {draft.length} / 1000
          </div>
        </div>

        {/* Footer — Cancel + Save buttons */}
        <div className="shrink-0 flex items-center justify-end gap-2 px-4 py-3 border-t border-white/10">
          <button
            type="button"
            onClick={onClose}
            disabled={busy}
            className="h-9 px-4 rounded-full bg-white/5 hover:bg-white/10 text-white/80 text-[13px] font-semibold transition disabled:opacity-50"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={handleSave}
            disabled={busy}
            className="h-9 px-4 rounded-full bg-green-500/20 hover:bg-green-500/30 border border-green-500/55 text-green-200 text-[13px] font-extrabold transition disabled:opacity-50"
          >
            {busy ? "Saving…" : "Save Lore"}
          </button>
        </div>
      </div>
    </>,
    document.body
  );
}
