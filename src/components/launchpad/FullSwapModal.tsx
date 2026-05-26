"use client";

// FullSwapModal — the dedicated, full-size buy/sell surface opened from
// the DEX detail view's "Full trade" button. A centered modal with the
// token header, a tall chart, and the full (non-compact) Sigma swap.
// Portals to usePortalRoot() ?? document.body so it sits above the Stage
// Chat drawer; contained to the modal frame when one is provided.

import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { X } from "lucide-react";
import { cn } from "@/lib/utils";
import { usePortalRoot } from "@/components/nav/PortalRootContext";
import { LaunchMiniChart } from "./LaunchMiniChart";
import { SimpleSwapPanel } from "./SimpleSwapPanel";
import type { FakeSigmaLaunch } from "./fakeLaunches";

export function FullSwapModal({
  launch,
  onClose,
}: {
  launch: FakeSigmaLaunch;
  onClose: () => void;
}) {
  const portalRoot = usePortalRoot();
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  if (!mounted) return null;

  const up = launch.change24h >= 0;

  return createPortal(
    <div
      className="fixed inset-0 z-[330] flex items-center justify-center px-3 py-6 bg-black/70 backdrop-blur-sm"
      onClick={onClose}
      role="presentation"
    >
      <div
        className="w-full max-w-[420px] max-h-full flex flex-col rounded-2xl border border-ink-700 bg-ink-950 shadow-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-modal="true"
        aria-label={`Trade $${launch.ticker}`}
      >
        {/* Header — token identity + 24h, close X. */}
        <div className="shrink-0 flex items-center gap-2.5 px-4 h-12 border-b border-ink-800">
          {launch.imageUrl ? (
            /* eslint-disable-next-line @next/next/no-img-element */
            <img
              src={launch.imageUrl}
              alt=""
              aria-hidden
              className="shrink-0 rounded-md object-cover bg-ink-900"
              style={{ width: 30, height: 30 }}
            />
          ) : (
            <div
              className="shrink-0 grid place-items-center rounded-md bg-ink-900 text-[16px]"
              style={{ width: 30, height: 30 }}
              aria-hidden
            >
              {launch.emoji}
            </div>
          )}
          <div className="min-w-0 flex-1 flex flex-col leading-tight">
            <span className="text-[14px] font-extrabold text-white truncate">
              ${launch.ticker}
            </span>
            <span className="text-[11px] text-ink-400 truncate">
              {launch.name}
            </span>
          </div>
          <span
            className={cn(
              "shrink-0 text-[12px] font-extrabold tabular-nums",
              up ? "text-green-300" : "text-rose-300"
            )}
          >
            {up ? "+" : ""}
            {launch.change24h.toFixed(1)}%
          </span>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="shrink-0 h-8 w-8 grid place-items-center rounded-full text-ink-400 hover:text-white hover:bg-ink-800 transition"
          >
            <X size={16} />
          </button>
        </div>

        {/* Body — chart + full swap, scrolls if it overflows. */}
        <div className="flex-1 min-h-0 overflow-y-auto p-3 space-y-3">
          <LaunchMiniChart mint={launch.mint} height={180} showTimeframeTabs />
          <SimpleSwapPanel launch={launch} />
        </div>
      </div>
    </div>,
    portalRoot ?? document.body
  );
}
