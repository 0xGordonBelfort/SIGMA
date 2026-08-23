"use client";

// DiamondBuyModal — the confirmation step for buying a rare collectible off the
// Market. A premium, collectible-feeling sheet in the tier's colour: a framed,
// breathing tier gem over a blurred-gem backdrop, the collectible's tier + edition,
// the seller, and the SOL price breakdown (the buyer pays the full ask; the seller
// nets it minus the 10% platform fee). Collectibles settle in SOL, so the Green
// Diamond balance is never touched — only the viewer's SOL balance.
//
// Affordability: if the viewer can't cover the price, the confirm button locks into
// an "Insufficient SOL" state. On confirm, the parent debits SOL + marks the piece
// owned + fires the acquisition burst, and this modal flips to a success state
// ("now in your collection"). Cancel / backdrop / Esc dismiss.
import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { Check, Gem, Loader2, X } from "lucide-react";
import { Avatar } from "@/components/ui/Avatar";
import { TierDiamondVideo } from "./TierDiamondVideo";
import { formatSol, platformFee, sellerProceeds } from "@/lib/diamonds/format";
import { TIERS, serialTag } from "@/lib/diamonds/tiers";
import type { DiamondBundleVM } from "@/lib/diamonds/types";
import { useSolUsd } from "@/lib/launchpad/useSolUsd";

export function DiamondBuyModal({
  bundle,
  solBalance,
  walletConnected = true,
  balanceLoading = false,
  feeBufferSol = 0,
  onConfirm,
  onClose,
}: {
  bundle: DiamondBundleVM | null;
  /** Viewer's spendable SOL — the connected wallet's real balance on-chain, else
   *  the demo play-money balance. Gates affordability when it's known. */
  solBalance: number;
  /** On-chain: a wallet is connected. When false, the confirm step prompts the
   *  viewer to connect rather than offering to buy. Defaults true (demo). */
  walletConnected?: boolean;
  /** On-chain: the real balance is still being read — show "checking…" instead of
   *  a misleading 0 / premature "Insufficient". Defaults false (demo). */
  balanceLoading?: boolean;
  /** Extra SOL the wallet needs above the price for network fees (real buys). The
   *  affordability gate requires price + this, so we never offer a doomed tx.
   *  Defaults 0 (demo). */
  feeBufferSol?: number;
  /** Commit the purchase. May be async (real on-chain settlement); rejects on
   *  failure so the modal shows an error instead of flipping to success. */
  onConfirm: () => void | Promise<void>;
  onClose: () => void;
}) {
  // USD-first: figures at the live rate; withheld when down.
  const { price: buySolUsd } = useSolUsd();
  // Flips to the success view after a confirmed purchase. Reset per-open via the
  // key on this modal in DiamondsView (a new bundle id remounts a fresh instance).
  const [purchased, setPurchased] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Once confirm is in flight the buy is settling on-chain and can no longer be
  // called off, so every dismissal path is blocked — dismissing here wouldn't
  // cancel anything, it would just hide the outcome of a purchase that still
  // lands. Kept in step with the Cancel button, which is disabled on busy too.
  const requestClose = () => {
    if (busy) return;
    onClose();
  };

  useEffect(() => {
    if (!bundle) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !busy) onClose();
    };
    window.addEventListener("keydown", onKey);
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      window.removeEventListener("keydown", onKey);
      document.body.style.overflow = prevOverflow;
    };
  }, [bundle, busy, onClose]);

  if (!bundle) return null;
  const { seller, tier } = bundle;
  const t = TIERS[tier];
  const ac = (a: number) => `rgba(${t.rgb},${a})`;

  const price = bundle.priceSol;
  const fee = platformFee(price);
  const sellerGets = sellerProceeds(price);
  // Affordability is only meaningful once we actually know the balance (a wallet is
  // connected AND its real SOL has loaded). Until then we neither offer the buy nor
  // claim it's unaffordable. A real buy must also cover the network fee (feeBufferSol).
  const needed = price + feeBufferSol;
  const balanceKnown = walletConnected && !balanceLoading;
  const canAfford = balanceKnown && solBalance >= needed;

  const confirm = async () => {
    if (!canAfford || purchased || busy) return;
    setError(null);
    setBusy(true);
    try {
      await onConfirm();
      setPurchased(true);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Purchase failed. Please try again.");
    } finally {
      setBusy(false);
    }
  };

  return createPortal(
    <div
      className="fixed inset-0 z-[300] flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-label={purchased ? "Purchase complete" : "Confirm collectible purchase"}
    >
      <button
        type="button"
        aria-label="Close"
        onClick={requestClose}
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
          onClick={requestClose}
          disabled={busy}
          aria-label="Close"
          className="absolute right-3.5 top-3.5 z-10 grid h-8 w-8 place-items-center rounded-full text-ink-400 transition hover:bg-white/5 hover:text-white disabled:pointer-events-none disabled:opacity-40"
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
              className="grid h-[112px] w-[112px] place-items-center overflow-hidden rounded-2xl bg-white/[0.03]"
              style={{ border: `1px solid ${ac(0.3)}`, boxShadow: `inset 0 0 26px ${ac(0.14)}` }}
            >
              {/* the tier's NFT clip fills the frame (falls back to the breathing gem) */}
              <TierDiamondVideo tier={t} gemSize={72} />
            </div>
            {/* owned check, shown after purchase */}
            {purchased ? (
              <div
                className="animate-sigma-pop-in absolute -bottom-1 -right-1 grid h-9 w-9 place-items-center rounded-full text-black ring-4 ring-ink-900"
                style={{ background: `rgb(${t.rgb})` }}
              >
                <Check size={18} strokeWidth={3} />
              </div>
            ) : null}
          </div>

          {/* tier + edition + seller */}
          <div className="mt-4 text-center">
            <div className="text-[26px] font-extrabold leading-tight text-white">{t.label}</div>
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

          {purchased ? (
            // ── Success state ──
            <div className="mt-6 text-center">
              <div className="text-[17px] font-extrabold" style={{ color: ac(1) }}>
                Purchased!
              </div>
              <p className="mx-auto mt-1 max-w-[280px] text-[13px] text-ink-300">
                {t.label} {serialTag(bundle.serial)} is now in your collection.
              </p>
              <button
                type="button"
                onClick={onClose}
                className="mt-5 h-11 w-full rounded-xl text-[14px] font-bold text-black transition active:scale-[0.98]"
                style={{ background: `rgb(${t.rgb})`, boxShadow: `0 8px 24px -6px ${ac(0.6)}` }}
              >
                Done
              </button>
            </div>
          ) : (
            // ── Confirm state ──
            <>
              {/* price breakdown — buyer pays the full ask; seller nets it minus the 10% fee */}
              <div className="mt-5 space-y-2.5 rounded-2xl bg-ink-800/60 px-4 py-3.5 ring-1 ring-inset ring-white/5">
                <div className="flex items-center justify-between">
                  <span className="text-[13px] font-semibold text-ink-200">You pay</span>
                  <span className="text-[15px] font-extrabold">
                    <span className="tabular-nums text-white">
                      {buySolUsd != null ? `$${(price * buySolUsd).toFixed(2)}` : "—"}
                    </span>
                  </span>
                </div>
                <div className="h-px bg-white/5" />
                <div className="flex items-center justify-between text-[12px]">
                  <span className="text-ink-400">Seller receives</span>
                  <span className="tabular-nums font-semibold text-ink-300">{buySolUsd != null ? `$${(sellerGets * buySolUsd).toFixed(2)}` : "—"}</span>
                </div>
                <div className="flex items-center justify-between text-[12px]">
                  <span className="text-ink-400">Platform fee (10%)</span>
                  <span className="tabular-nums font-semibold text-ink-300">{buySolUsd != null ? `$${(fee * buySolUsd).toFixed(2)}` : "—"}</span>
                </div>
              </div>

              {/* balance / affordability — the connected wallet's real SOL on-chain */}
              <div className="mt-2.5 flex items-center justify-between px-1 text-[12px]">
                <span className="text-ink-400">Your balance</span>
                {!walletConnected ? (
                  <span className="font-bold text-ink-400">Wallet not connected</span>
                ) : balanceLoading ? (
                  <span className="inline-flex items-center gap-1.5 font-bold text-ink-400">
                    <Loader2 size={12} className="animate-spin" /> Checking…
                  </span>
                ) : (
                  <span
                    className={`tabular-nums font-bold ${canAfford ? "text-ink-200" : "text-rose-400"}`}
                  >
                    {buySolUsd != null
                      ? `$${(solBalance * buySolUsd).toFixed(2)}`
                      : "—"}
                  </span>
                )}
              </div>
              {balanceKnown && !canAfford ? (
                <p className="mt-1 px-1 text-[12px] font-semibold text-rose-400">
                  {buySolUsd == null || needed - solBalance < 0.01
                    ? "You need a little more to complete this purchase."
                    : `You need $${((needed - solBalance) * buySolUsd).toFixed(2)} more to buy this.`}
                </p>
              ) : null}
              {!walletConnected ? (
                <p className="mt-1 px-1 text-[12px] font-semibold text-ink-400">
                  Connect your wallet to buy this collectible.
                </p>
              ) : null}

              {/* actions */}
              <div className="mt-5 flex gap-3">
                <button
                  type="button"
                  onClick={onClose}
                  disabled={busy}
                  className="h-11 flex-1 rounded-xl bg-ink-800 text-[14px] font-semibold text-ink-200 ring-1 ring-inset ring-white/5 transition hover:bg-ink-700 active:scale-[0.98] disabled:opacity-50"
                >
                  Cancel
                </button>
                {!walletConnected ? (
                  <button
                    type="button"
                    disabled
                    className="h-11 flex-[1.4] cursor-not-allowed rounded-xl bg-ink-800 text-[14px] font-bold text-ink-400 ring-1 ring-inset ring-white/5"
                  >
                    Connect wallet
                  </button>
                ) : balanceLoading ? (
                  <button
                    type="button"
                    disabled
                    className="h-11 flex-[1.4] inline-flex items-center justify-center gap-1.5 cursor-wait rounded-xl bg-ink-800 text-[14px] font-bold text-ink-300 ring-1 ring-inset ring-white/5"
                  >
                    <Loader2 size={14} className="animate-spin" /> Checking balance…
                  </button>
                ) : canAfford ? (
                  <button
                    type="button"
                    onClick={confirm}
                    disabled={busy}
                    className="h-11 flex-[1.4] rounded-xl text-[14px] font-bold text-black transition active:scale-[0.98] disabled:cursor-wait disabled:opacity-70"
                    style={{ background: `rgb(${t.rgb})`, boxShadow: `0 8px 24px -6px ${ac(0.6)}` }}
                  >
                    {busy ? "Confirming…" : "Confirm purchase"}
                  </button>
                ) : (
                  <button
                    type="button"
                    disabled
                    className="h-11 flex-[1.4] cursor-not-allowed rounded-xl bg-ink-800 text-[14px] font-bold text-rose-300/80 ring-1 ring-inset ring-rose-500/30"
                  >
                    Insufficient funds
                  </button>
                )}
              </div>
              {error ? (
                <p className="mt-2.5 px-1 text-center text-[12px] font-semibold text-rose-400">{error}</p>
              ) : null}
            </>
          )}
        </div>
      </div>
    </div>,
    document.body
  );
}
