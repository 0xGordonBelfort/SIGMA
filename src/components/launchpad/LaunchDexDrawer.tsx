"use client";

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

import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { X } from "lucide-react";
import { SigmaMark } from "@/components/ui/SigmaMark";
import { usePortalRoot } from "@/components/nav/PortalRootContext";
import { cn } from "@/lib/utils";
import { SimpleSwapPanel } from "./SimpleSwapPanel";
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

        {/* Header — Σ Sigma DEX on the left, close X on the right. */}
        <div className="shrink-0 flex items-center gap-2 px-4 pt-1 pb-2 border-b border-green-500/25">
          <span
            className="inline-flex items-center justify-center shrink-0 text-green-300"
            aria-hidden
          >
            <SigmaMark size={18} glyphFill="currentColor" title="Sigma" />
          </span>
          <div className="flex-1 min-w-0">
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
              Swap ${launch.ticker} in a tap.
            </div>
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

        {/* Body — the Sigma DEX swap surface. Scrolls if it overflows. */}
        <div className="flex-1 min-h-0 overflow-y-auto">
          <SimpleSwapPanel launch={launch} />
        </div>
      </div>
    </>,
    portalRoot ?? document.body
  );
}
