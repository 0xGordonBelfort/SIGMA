"use client";

// DiamondListModal — the "List" flow, opened from the header "List" button (and from
// a Vault win's "List on Market"). A simple modal where the viewer lists a collectible
// they own for sale. With the on-chain market on (NEXT_PUBLIC_DIAMONDS_ONCHAIN) it is the
// REAL list flow (DiamondListOnchainForm — preselects a just-won asset). With it off,
// the tier-based DiamondSellForm only exists for the demo switch (it confirms locally);
// a real viewer gets an honest "not open yet" panel instead of a form that would either
// claim they own nothing or pretend to list.
import { useEffect } from "react";
import { createPortal } from "react-dom";
import { Store, X } from "lucide-react";
import { useDemoMode } from "@/components/beta/DemoModeContext";
import { DiamondSellForm } from "./DiamondSellForm";
import { DiamondListOnchainForm } from "./DiamondListOnchainForm";
import { isDiamondsOnchain } from "@/lib/diamonds/onchain/config";
import type { DiamondTier } from "@/lib/diamonds/tiers";
import { PhoneWords } from "@/components/ui/PhoneWords";

export function DiamondListModal({
  open,
  onClose,
  defaultTier,
  defaultAssetId,
  onListed,
}: {
  open: boolean;
  onClose: () => void;
  /** Pre-select this tier (e.g. a Vault win); null/undefined = the form's own default. */
  defaultTier?: DiamondTier | null;
  /** Pre-select this exact cNFT (the asset a Vault win delivered). On-chain form only. */
  defaultAssetId?: string | null;
  /** A real listing landed — refresh whatever shows listings. */
  onListed?: () => void;
}) {
  const demo = useDemoMode();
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
          <DiamondListOnchainForm
            onClose={onClose}
            preferredAssetId={defaultAssetId ?? null}
            preferredTier={defaultTier ?? null}
            onListed={onListed}
          />
        ) : demo ? (
          <DiamondSellForm defaultTier={defaultTier} />
        ) : (
          <div className="mx-auto max-w-[560px]">
            <div className="space-y-3 rounded-2xl border border-ink-700 bg-ink-800 p-6 text-center">
              <Store size={26} className="mx-auto text-ink-400" />
              <h2 className="text-lg font-extrabold text-white">
                <PhoneWords desk="Listing opens soon" phone="Listing isn't available right now" />
              </h2>
              <p className="text-sm text-ink-400">
                <PhoneWords
                  desk="The diamond marketplace isn't taking listings yet. Any diamond you win stays in your wallet — you'll be able to list it here when the market opens."
                  phone="Any diamond you win stays in your wallet."
                />
              </p>
              <button
                type="button"
                onClick={onClose}
                className="mt-2 h-11 w-full rounded-xl bg-ink-700 text-[14px] font-bold text-white transition hover:bg-ink-600"
              >
                Got it
              </button>
            </div>
          </div>
        )}
      </div>
    </div>,
    document.body
  );
}
