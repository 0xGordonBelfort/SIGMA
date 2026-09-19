"use client";

// ⚠️ NOT MOUNTED — DEAD CODE, DELIBERATELY RETAINED (verified 2026-08-29).
// Nothing in the app imports LaunchDexDrawer; the only other mentions of the
// name are the retention note in LaunchDetailModal.tsx and the corrected note
// in liveroom/decks/DecksDrawer.tsx. The Stage Chat drawer's altView
// segmented control hosts the DEX instead. Everything below therefore
// RENDERS NOWHERE today, including its SimpleSwapPanel mount. Kept for the
// deferred retail-viewer experience — do not cite this file as evidence that
// a trade surface is live, and re-grep before wiring it back up.
//
// LaunchDexDrawer — the bottom-sheet the live Trading View's left
// bottom-nav button opens for regular viewers / retail users (hosts get
// the MaxStageChatDrawer instead). It's a simple slide-up sheet that
// just hosts the Sigma DEX swap surface (SimpleSwapPanel), matching the
// other live-room bottom sheets (rounded top, green-tinted glow).
//
// Portals to usePortalRoot() ?? document.body so that, when rendered
// inside the launch modal's PortalRootProvider, it anchors to the modal
// frame (transform + contain make the frame the containing block for the
// fixed panel) instead of escaping full-screen.
//
// ── Round 40 (item 15) — partial-trade-view pass ──────────────────────
// This is the phone-shaped sibling of the dock's semi-expanded view, so
// it picks up two of the same rules. NOTHING about the swap itself
// changes: it still mounts SimpleSwapPanel — the app's real trade ticket —
// with the same `launch` prop and no wrapper that could intercept it. That
// mount is INERT while this component is unmounted (see the banner at the
// top); it becomes a live money path only if this drawer is wired up again.
//   • The sheet now NAMES its token (art + $TICKER chip in the header)
//     the way the dock's identity strip does, instead of relying on one
//     line of caption copy.
//   • The swap body is only mounted once the sheet has actually been
//     opened, and the closed sheet is marked `inert` — a closed
//     bottom-sheet used to keep a fully live, tab-reachable trade ticket
//     (wallet reads, quote effects and all) parked off-screen.

import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { X } from "lucide-react";
import { SigmaMark } from "@/components/ui/SigmaMark";
import { usePortalRoot } from "@/components/nav/PortalRootContext";
import { cn } from "@/lib/utils";
import { SimpleSwapPanel } from "./SimpleSwapPanel";
import { TokenGraphic } from "./TokenGraphic";
import type { FakeSigmaLaunch } from "./fakeLaunches";

export function LaunchDexDrawer({
  open,
  onClose,
  launch,
}: {
  open: boolean;
  onClose: () => void;
  launch: FakeSigmaLaunch;
}) {
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);
  const portalRoot = usePortalRoot();

  // The sheet slides, so it stays in the tree once opened (the swap must
  // not remount mid-animation, and re-opening should be instant). But
  // before the FIRST open there is nothing to animate — keep the live
  // trade ticket out of the tree until then.
  const [everOpened, setEverOpened] = useState(false);
  useEffect(() => {
    if (open) setEverOpened(true);
  }, [open]);

  // A closed sheet is off-screen but still focusable — its inputs and its
  // trade CTA stayed in the tab order. `inert` (DOM property, so no
  // React-version-specific attribute handling) takes the whole subtree
  // out of focus + hit-testing while closed, and the transform tween is
  // untouched.
  const panelRef = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    const el = panelRef.current;
    if (el) el.inert = !open;
  }, [open, mounted, everOpened]);

  // ESC-to-close + body scroll lock while open — same hygiene as the
  // other live-room drawers.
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

  if (!mounted) return null;

  return createPortal(
    <>
      {/* Backdrop. */}
      <div
        className={cn(
          "fixed inset-0 z-[300] bg-black/55 transition-opacity duration-300",
          open ? "opacity-100" : "opacity-0 pointer-events-none"
        )}
        onClick={onClose}
        aria-hidden
      />

      {/* Panel — bottom-anchored sheet. */}
      <div
        ref={panelRef}
        className={cn(
          "fixed inset-x-0 bottom-0 z-[310] flex flex-col",
          "rounded-t-3xl border-t border-ink-600 bg-ink-800 shadow-2xl"
        )}
        style={{
          maxHeight: "82%",
          paddingBottom: "env(safe-area-inset-bottom)",
          transform: open ? "translateY(0)" : "translateY(100%)",
          transition: "transform 300ms ease-out",
          boxShadow:
            "0 -12px 32px rgba(0, 0, 0, 0.55), 0 0 18px rgba(74, 222, 128, 0.22), inset 0 0 14px rgba(74, 222, 128, 0.06)",
        }}
        role="dialog"
        aria-modal="true"
        aria-label="Sigma DEX"
      >
        {/* Drag-handle pill. */}
        <div className="shrink-0 flex items-center justify-center pt-2 pb-1">
          <div className="h-1 w-10 rounded-full bg-ink-600" />
        </div>

        {/* Header — Σ Sigma DEX on the left, the TOKEN THIS SHEET TRADES
            in the middle-right, close X on the right. The token chip is
            the same identity grammar the dock's semi-expanded view opens
            with (art + $TICKER): a swap surface should never leave "what
            am I buying" to a caption. */}
        <div className="shrink-0 flex items-center gap-2 px-4 pt-1 pb-2 border-b border-green-500/25">
          <span
            className="inline-flex items-center justify-center shrink-0 text-green-300"
            aria-hidden
          >
            <SigmaMark size={18} glyphFill="currentColor" title="Sigma" />
          </span>
          <div className="min-w-0">
            <div className="text-[13px] font-extrabold text-white leading-none">
              Sigma{" "}
              <span
                className="text-green-300"
                style={{
                  textShadow:
                    "0 0 6px rgba(74, 222, 128, 0.85), 0 0 14px rgba(74, 222, 128, 0.45)",
                }}
              >
                DEX
              </span>
            </div>
            <div className="text-[10px] text-ink-400 leading-none mt-1">
              Swap in a tap.
            </div>
          </div>
          <div
            className="ml-auto flex min-w-0 items-center gap-1.5 rounded-lg border border-ink-600 bg-ink-900/70 px-2 py-1"
            aria-label={`Trading ${launch.name}`}
          >
            <TokenGraphic
              logoUrl={launch.logoUrl}
              emoji={launch.emoji}
              size={18}
              rounded="rounded-md"
            />
            <span className="truncate text-[11px] font-extrabold uppercase tracking-[0.08em] text-white">
              ${launch.ticker}
            </span>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="shrink-0 h-8 w-8 rounded-full inline-flex items-center justify-center bg-white/5 border-2 border-white/15 hover:bg-white/10 hover:border-white/25 text-white/80 hover:text-white transition"
          >
            <X size={14} />
          </button>
        </div>

        {/* Body — the Sigma DEX swap surface, UNCHANGED (SimpleSwapPanel
            with the same `launch`). Scrolls if it overflows. Mounted from
            the first open onward so the sheet's slide-in and every later
            re-open show a warm panel, but a sheet the user never opens
            never instantiates a live trade ticket. */}
        <div className="flex-1 min-h-0 overflow-y-auto">
          {(open || everOpened) && <SimpleSwapPanel launch={launch} />}
        </div>
      </div>
    </>,
    portalRoot ?? document.body
  );
}
