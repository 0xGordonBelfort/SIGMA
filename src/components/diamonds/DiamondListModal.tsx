"use client";

// DiamondListModal — the "List" flow, opened from the header "List" button (and from
// a Vault win's "List on Market"). A simple modal where the viewer lists a collectible
// they own for sale: it wraps the existing DiamondSellForm (tier picker + SOL price).
// FRONT-END ONLY — listing is product-gated; the form confirms locally.
import { useEffect } from "react";
import { createPortal } from "react-dom";
import { X } from "lucide-react";
import { DiamondSellForm } from "./DiamondSellForm";
import { DiamondListOnchainForm } from "./DiamondListOnchainForm";
import { isDiamondsOnchain } from "@/lib/diamonds/onchain/config";
import type { DiamondTier } from "@/lib/diamonds/tiers";

export function DiamondListModal({
  open,
  onClose,
  defaultTier,
}: {
  open: boolean;
  onClose: () => void;
  /** Pre-select this tier (e.g. a Vault win); null/undefined = the form's own default. */
  defaultTier?: DiamondTier | null;
}) {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      window.removeEventListener("keydown", onKey);
      document.body.style.overflow = prev;
    };
  }, [open, onClose]);

  if (!open) return null;

  return createPortal(
    <div
      className="fixed inset-0 z-[300] flex items-start justify-center overflow-y-auto p-4 sm:items-center"
      role="dialog"
      aria-modal="true"
      aria-label="List a collectible"
    >
      <button
        type="button"
        aria-label="Close"
        onClick={onClose}
        className="animate-sigma-overlay-in absolute inset-0 cursor-default bg-black/75 backdrop-blur-sm"
      />
      <div className="animate-sigma-pop-in relative w-full max-w-[480px]">
        <button
          type="button"
          onClick={onClose}
          aria-label="Close"
          className="absolute right-3 top-3 z-10 grid h-8 w-8 place-items-center rounded-full text-ink-400 transition hover:bg-white/5 hover:text-white"
        >
          <X size={18} />
        </button>
        {isDiamondsOnchain() ? (
          <DiamondListOnchainForm onClose={onClose} />
        ) : (
          <DiamondSellForm defaultTier={defaultTier} />
        )}
      </div>
    </div>,
    document.body
  );
}
