"use client";

// DiamondBuyModal — the confirmation step of the marketplace Buy flow. A premium,
// collectible-feeling sheet in the marketplace's own vocabulary: a framed, breathing
// gem over a blurred-gem backdrop (matching the cards + hero), the bundle amount +
// seller, the price in SOL, and the buyer's balance shown ticking up to its
// post-purchase total. Confirm hands off to the parent (which closes this, bumps the
// balance, and fires the diamond explosion); Cancel / backdrop / Esc dismiss.
import { useEffect, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { Gem, X } from "lucide-react";
import { Avatar } from "@/components/ui/Avatar";
import { formatCount } from "@/lib/streams/format";
import { formatSol, formatSolEach } from "@/lib/diamonds/format";
import type { DiamondBundleVM } from "@/lib/diamonds/types";

export function DiamondBuyModal({
  bundle,
  balance,
  onConfirm,
  onClose,
}: {
  /** The bundle being purchased, or null when the modal is closed. */
  bundle: DiamondBundleVM | null;
  balance: number;
  onConfirm: () => void;
  onClose: () => void;
}) {
  // Esc dismisses; lock body scroll while open.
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
  const { seller } = bundle;
  const perDiamond = bundle.priceSol / bundle.amount;
  const after = balance + bundle.amount;

  return createPortal(
    <div
      className="fixed inset-0 z-[300] flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Confirm diamond purchase"
    >
      {/* backdrop */}
      <button
        type="button"
        aria-label="Close"
        onClick={onClose}
        className="animate-sigma-fade-in absolute inset-0 cursor-default bg-black/75 backdrop-blur-sm"
      />

      {/* sheet */}
      <div className="animate-sigma-pop-in relative w-full max-w-[416px] overflow-hidden rounded-3xl border border-ink-700 bg-ink-900 shadow-[0_24px_80px_-12px_rgba(0,0,0,0.85)]">
        {/* green ambient lift from the top */}
        <div
          aria-hidden
          className="pointer-events-none absolute inset-x-0 top-0 h-44"
          style={{
            background:
              "radial-gradient(72% 100% at 50% 0%, rgba(74,222,128,0.18), transparent 70%)",
          }}
        />

        {/* close */}
        <button
          type="button"
          onClick={onClose}
          aria-label="Close"
          className="absolute right-3.5 top-3.5 z-10 grid h-8 w-8 place-items-center rounded-full text-ink-400 transition hover:bg-white/5 hover:text-white"
        >
          <X size={18} />
        </button>

        <div className="relative px-6 pb-6 pt-7">
          {/* framed, breathing gem over a blurred-gem backdrop (cards/hero vocabulary) */}
          <div className="relative mx-auto grid h-[132px] w-[132px] place-items-center">
            <div aria-hidden className="absolute inset-0 overflow-hidden">
              <span className="absolute -left-2 top-4 text-green-400/30 blur-md">
                <Gem size={56} fill="currentColor" />
              </span>
              <span className="absolute -right-1 bottom-2 text-green-500/25 blur-md">
                <Gem size={48} fill="currentColor" />
              </span>
              <span className="absolute right-6 -top-1 text-green-400/20 blur-[4px]">
                <Gem size={34} fill="currentColor" />
              </span>
            </div>
            <div className="grid h-[112px] w-[112px] place-items-center rounded-2xl border border-green-400/20 bg-white/[0.03] shadow-[inset_0_0_26px_rgba(74,222,128,0.12)]">
              <span className="animate-diamond-breathe text-green-300">
                <Gem size={72} />
              </span>
            </div>
          </div>

          {/* amount + seller */}
          <div className="mt-4 text-center">
            <div className="text-[26px] font-extrabold leading-tight text-white">
              {formatCount(bundle.amount)}{" "}
              <span className="text-green-300">Diamonds</span>
            </div>
            <div className="mt-1.5 flex items-center justify-center gap-1.5 text-[13px] font-medium text-ink-400">
              from
              <Avatar
                src={seller.avatarUrl}
                alt={seller.username}
                size={18}
                className="ring-1 ring-ink-700"
              />
              <span className="font-semibold text-ink-200">
                @{seller.username}
              </span>
            </div>
          </div>

          {/* receipt */}
          <div className="mt-5 space-y-px overflow-hidden rounded-2xl bg-ink-800/60 ring-1 ring-inset ring-white/5">
            <Row
              label="Price"
              value={
                <>
                  <span className="tabular-nums text-white">
                    {formatSol(bundle.priceSol)}
                  </span>{" "}
                  <span className="text-ink-400">SOL</span>
                </>
              }
            />
            <Row
              label="Per diamond"
              value={
                <span className="tabular-nums text-ink-200">
                  {formatSolEach(perDiamond)} SOL
                </span>
              }
            />
            <Row
              label="Balance after"
              value={
                <span className="inline-flex items-center gap-1.5 tabular-nums">
                  <span className="text-ink-500 line-through decoration-ink-600">
                    {balance.toLocaleString()}
                  </span>
                  <span className="text-ink-500">→</span>
                  <span className="inline-flex items-center gap-1 font-bold text-green-300">
                    <Gem size={12} />
                    {after.toLocaleString()}
                  </span>
                </span>
              }
            />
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
              className="h-11 flex-[1.4] rounded-xl bg-green-400 text-[14px] font-bold text-black shadow-[0_8px_24px_-6px_rgba(74,222,128,0.6)] transition hover:bg-green-300 active:scale-[0.98]"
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

function Row({ label, value }: { label: string; value: ReactNode }) {
  return (
    <div className="flex items-center justify-between px-4 py-3 text-[13px]">
      <span className="font-medium text-ink-400">{label}</span>
      <span className="font-semibold">{value}</span>
    </div>
  );
}
