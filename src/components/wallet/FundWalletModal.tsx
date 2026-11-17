"use client";

// FundWalletModal — the canonical "fund your Sigma Wallet" sheet.
//
// Originally lived inside src/app/(app)/settings/SigmaWalletSection.tsx
// when only Settings opened it. Lifted here once /subscribe needed to
// open the same sheet from its "or seed Sigma Wallet & pay subscription
// with USDC" affordance, so both surfaces render the identical modal.
//
// Visual contract:
//   • Roomier outer card with a soft emerald glow + double ring,
//     generous padding, quiet brand band at the top.
//   • Two clearly-separated funding options:
//       1. Apple Pay / Card  — primary path. When Privy is ready
//          (`canApplePay = true`), full-width white CTA. When not
//          ready, flat muted row with an inline "Coming soon"
//          caption — no pills, no shouting.
//       2. Send SOL or USDC  — labelled section with a large mono
//          address card, dedicated copy button, slim Solana-only
//          footnote.
//   • Earnings callout footer — emerald-tinted box with a Sparkles
//     icon explaining that Super Chat earnings + creator payouts
//     land in the same wallet.
//
// The component is intentionally stateless about payment success —
// it just helps the user fund the wallet. Anything downstream
// (subscribing, super-chatting) lives in the parent surface.

import { useEffect, useState } from "react";
import { Check, Copy, CreditCard, Sparkles, X } from "lucide-react";
import { SigmaMark } from "@/components/ui/SigmaMark";

export function FundWalletModal({
  address,
  canApplePay,
  onApplePay,
  onClose,
}: {
  /** The user's REAL Sigma Wallet address (Privy live or persisted) —
   *  never a demo/placeholder value, since this address is presented
   *  as a funding target. Null renders an honest "not ready yet"
   *  state with no address and no copy control. */
  address: string | null;
  /** True when Privy is ready AND we have a real (non-demo) address.
   *  Drives whether the Apple Pay / Card option is interactive or
   *  presented as a flat "Coming soon" placeholder. */
  canApplePay: boolean;
  /** Called when the user taps the Apple Pay / Card option. */
  onApplePay: () => void | Promise<void>;
  onClose: () => void;
}) {
  const [copied, setCopied] = useState(false);

  // Escape closes, like every other sheet in the app.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  async function copy() {
    if (!address) return;
    try {
      await navigator.clipboard.writeText(address);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      /* clipboard blocked — silently no-op */
    }
  }

  return (
    // z-[300]: the mobile BottomMobileNav is z-[100] and renders after the
    // page, so at z-[60] it painted over this dialog and stayed tappable.
    // items-start + overflow-y-auto below sm: at 375×812 (and again with the
    // keyboard up) the card is taller than the viewport and centering
    // clipped both ends with no scroll path to the CTA.
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Fund your Sigma Wallet"
      className="fixed inset-0 z-[300] bg-black/85 backdrop-blur-md flex items-start justify-center overflow-y-auto sm:items-center px-4 py-6"
      onClick={(e) => e.target === e.currentTarget && onClose()}
    >
      {/* Outer card. Larger max-width, deeper shadow, subtle emerald
          rim. Single continuous surface — no divider lines between
          header and body — so it reads as a modern, single-page panel
          rather than a stacked dialog. */}
      <div className="w-full max-w-[440px] rounded-3xl border border-ink-700 bg-ink-800 shadow-[0_24px_70px_-20px_rgba(16,185,129,0.35),0_0_0_1px_rgba(16,185,129,0.08)] overflow-hidden">
        {/* ── Quiet brand band ────────────────────────────────── */}
        <div className="relative bg-gradient-to-b from-emerald-500/10 via-emerald-500/5 to-transparent px-7 pt-7 pb-5">
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="absolute top-4 right-4 h-9 w-9 rounded-full hover:bg-ink-800 inline-flex items-center justify-center text-ink-300"
          >
            <X size={18} />
          </button>
          <div className="flex items-center gap-3">
            <SigmaMark size={32} />
            <h3 className="text-[18px] font-extrabold tracking-tight text-white">
              Fund your Sigma Wallet
            </h3>
          </div>
          <p className="text-[13px] text-ink-300 leading-relaxed mt-2.5 max-w-[34ch]">
            Top up with a card or send crypto directly to start sending
            tips, subscribing, and unlocking creator perks.
          </p>
        </div>

        {/* ── Body ───────────────────────────────────────────── */}
        <div className="px-7 pb-7 pt-2 space-y-6">
          {/* Option 1 — Apple Pay / Card */}
          <section>
            <div className="text-[11px] font-bold uppercase tracking-[0.14em] text-ink-400 mb-2.5">
              Buy with card
            </div>
            {canApplePay ? (
              <button
                type="button"
                onClick={() => {
                  void onApplePay();
                }}
                className="w-full group h-14 flex items-center justify-center gap-2.5 rounded-2xl bg-white text-black hover:bg-ink-200 transition font-bold text-[15px] shadow-[0_8px_24px_-8px_rgba(255,255,255,0.25)]"
              >
                <CreditCard size={18} strokeWidth={2.25} />
                <span>Apple Pay or Card</span>
              </button>
            ) : (
              <div className="w-full h-14 flex items-center justify-center gap-2.5 rounded-2xl border border-ink-700 bg-ink-900/40 text-ink-400 font-bold text-[15px]">
                <CreditCard size={18} strokeWidth={2.25} />
                <span>Apple Pay or Card</span>
                <span className="text-[12px] font-medium text-ink-500 ml-1">
                  · Coming soon
                </span>
              </div>
            )}
          </section>

          <div className="h-px bg-gradient-to-r from-transparent via-ink-700 to-transparent" />

          {/* Option 2 — Send crypto */}
          <section className="space-y-3">
            <div>
              <div className="text-[11px] font-bold uppercase tracking-[0.14em] text-ink-400 mb-1">
                Or send crypto
              </div>
              <p className="text-[12px] text-ink-500 leading-relaxed">
                Already hold SOL or USDC? Send any amount directly to
                your wallet.
              </p>
            </div>

            {address ? (
              <>
                <div className="rounded-2xl border border-ink-700 bg-ink-800 ring-1 ring-emerald-500/10 overflow-hidden">
                  <div className="px-4 pt-4 pb-3">
                    <div className="text-[10px] font-bold uppercase tracking-[0.16em] text-emerald-300/80 mb-1.5">
                      Solana wallet address
                    </div>
                    <div className="font-mono text-[13px] text-white break-all leading-relaxed select-all">
                      {address}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={copy}
                    className="w-full flex items-center justify-center gap-2 px-4 py-3 border-t border-ink-800 bg-ink-900/60 hover:bg-ink-800 transition text-[13px] font-bold"
                  >
                    {copied ? (
                      <>
                        <Check size={15} className="text-emerald-400" />
                        <span className="text-emerald-300">Copied</span>
                      </>
                    ) : (
                      <>
                        <Copy size={15} className="text-ink-200" />
                        <span className="text-ink-100">Copy address</span>
                      </>
                    )}
                  </button>
                </div>

                <p className="text-[11px] text-ink-500 leading-relaxed">
                  Solana network only. Sending tokens from another chain
                  will result in lost funds.
                </p>
              </>
            ) : (
              <div className="rounded-2xl border border-ink-700 bg-ink-900/40 px-4 py-4">
                <div className="text-[13px] font-bold text-white">
                  Your Sigma Wallet is not ready yet
                </div>
                <p className="text-[12px] text-ink-500 leading-relaxed mt-1">
                  Your deposit address will appear here as soon as your
                  wallet has been provisioned.
                </p>
              </div>
            )}
          </section>

          {/* Earnings callout */}
          <div className="flex items-start gap-3 rounded-2xl bg-gradient-to-br from-emerald-500/15 via-emerald-500/8 to-transparent border border-emerald-500/30 px-4 py-3.5">
            <span className="shrink-0 inline-flex items-center justify-center h-8 w-8 rounded-xl bg-emerald-500/20 text-emerald-300 ring-1 ring-emerald-500/30">
              <Sparkles size={15} strokeWidth={2.5} />
            </span>
            <div className="min-w-0 pt-0.5">
              <div className="text-[12px] font-bold text-emerald-200">
                Earnings auto-deposit here
              </div>
              <p className="text-[12px] text-emerald-100/80 leading-relaxed mt-0.5">
                All Super Chat earnings and creator payouts will
                automatically land in this wallet.
              </p>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
