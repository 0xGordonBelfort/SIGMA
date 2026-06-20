"use client";

// DiamondBuyModal — the confirmation step for buying a rare collectible off the
// Market. A premium, collectible-feeling sheet in the tier's colour: a framed,
// breathing tier gem over a blurred-gem backdrop, the collectible's tier + edition,
// the seller, and the fixed SOL price. Confirm hands off to the parent (which closes
// this + fires a tier-coloured acquisition burst); Cancel / backdrop / Esc dismiss.
// A collectible is bought with SOL, so the Green balance is untouched.
import { useEffect } from "react";
import { createPortal } from "react-dom";
import { Gem, X } from "lucide-react";
import { Avatar } from "@/components/ui/Avatar";
import { formatSol } from "@/lib/diamonds/format";
import { TIERS, serialTag } from "@/lib/diamonds/tiers";
import type { DiamondBundleVM } from "@/lib/diamonds/types";

export function DiamondBuyModal({
  bundle,
  onConfirm,
  onClose,
}: {
  bundle: DiamondBundleVM | null;
  onConfirm: () => void;
  onClose: () => void;
}) {
  useEffect(() => {
    if (!bundle) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      window.removeEventListener("keydown", onKey);
      document.body.style.overflow = prevOverflow;
    };
  }, [bundle, onClose]);

  if (!bundle) return null;
  const { seller, tier } = bundle;
  const t = TIERS[tier];
  const ac = (a: number) => `rgba(${t.rgb},${a})`;

  return createPortal(
    <div
      className="fixed inset-0 z-[300] flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Confirm collectible purchase"
    >
      <button
        type="button"
        aria-label="Close"
        onClick={onClose}
        className="animate-sigma-overlay-in absolute inset-0 cursor-default bg-black/75 backdrop-blur-sm"
      />

      <div className="animate-sigma-pop-in relative w-full max-w-[416px] overflow-hidden rounded-3xl border border-ink-700 bg-ink-900 shadow-[0_24px_80px_-12px_rgba(0,0,0,0.85)]">
        {/* tier ambient lift from the top */}
        <div
          aria-hidden
          className="pointer-events-none absolute inset-x-0 top-0 h-44"
          style={{ background: `radial-gradient(72% 100% at 50% 0%, ${ac(0.2)}, transparent 70%)` }}
        />

        <button
          type="button"
          onClick={onClose}
          aria-label="Close"
          className="absolute right-3.5 top-3.5 z-10 grid h-8 w-8 place-items-center rounded-full text-ink-400 transition hover:bg-white/5 hover:text-white"
        >
          <X size={18} />
        </button>

        <div className="relative px-6 pb-6 pt-7">
          {/* framed, breathing tier gem over a blurred-gem backdrop */}
          <div className="relative mx-auto grid h-[132px] w-[132px] place-items-center">
            <div aria-hidden className="absolute inset-0 overflow-hidden">
              <span className="absolute -left-2 top-4 blur-md" style={{ color: ac(0.3) }}>
                <Gem size={56} fill="currentColor" />
              </span>
              <span className="absolute -right-1 bottom-2 blur-md" style={{ color: ac(0.25) }}>
                <Gem size={48} fill="currentColor" />
              </span>
              <span className="absolute right-6 -top-1 blur-[4px]" style={{ color: ac(0.2) }}>
                <Gem size={34} fill="currentColor" />
              </span>
            </div>
            <div
              className="grid h-[112px] w-[112px] place-items-center rounded-2xl bg-white/[0.03]"
              style={{ border: `1px solid ${ac(0.3)}`, boxShadow: `inset 0 0 26px ${ac(0.14)}` }}
            >
              <span className="animate-diamond-breathe" style={{ color: ac(1) }}>
                <Gem size={72} />
              </span>
            </div>
          </div>

          {/* tier + edition + seller */}
          <div className="mt-4 text-center">
            <div className="text-[26px] font-extrabold leading-tight text-white">
              {t.label}
            </div>
            <div className="mt-1 flex items-center justify-center gap-2 text-[13px] font-medium text-ink-400">
              <span className="tabular-nums" style={{ color: ac(0.95) }}>
                {serialTag(bundle.serial)}
              </span>
              <span className="text-ink-600">·</span>
              <span className="inline-flex items-center gap-1.5">
                from
                <Avatar
                  src={seller.avatarUrl}
                  alt={seller.username}
                  size={18}
                  className="ring-1 ring-ink-700"
                />
                <span className="font-semibold text-ink-200">@{seller.username}</span>
              </span>
            </div>
          </div>

          {/* price */}
          <div className="mt-5 flex items-center justify-between rounded-2xl bg-ink-800/60 px-4 py-3.5 ring-1 ring-inset ring-white/5">
            <span className="text-[13px] font-medium text-ink-400">Price · fixed</span>
            <span className="text-[15px] font-extrabold">
              <span className="tabular-nums text-white">{formatSol(bundle.priceSol)}</span>{" "}
              <span className="text-ink-400">SOL</span>
            </span>
          </div>

          {/* actions */}
          <div className="mt-5 flex gap-3">
            <button
              type="button"
              onClick={onClose}
              className="h-11 flex-1 rounded-xl bg-ink-800 text-[14px] font-semibold text-ink-200 ring-1 ring-inset ring-white/5 transition hover:bg-ink-700 active:scale-[0.98]"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={onConfirm}
              className="h-11 flex-[1.4] rounded-xl text-[14px] font-bold text-black transition active:scale-[0.98]"
              style={{ background: `rgb(${t.rgb})`, boxShadow: `0 8px 24px -6px ${ac(0.6)}` }}
            >
              Confirm purchase
            </button>
          </div>
        </div>
      </div>
    </div>,
    document.body
  );
}
