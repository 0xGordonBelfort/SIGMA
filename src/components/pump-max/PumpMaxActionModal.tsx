"use client";

// PumpMaxActionModal — opens when a user taps the Contribute (presale)
// or Trade (live) CTA on a feed card.
//
// Layout (top → bottom):
//   1. Hero: full-width meme art rendered as a real <img> with
//      object-cover so the SVG fills the top band crisply.
//   2. Title row: name + colored ticker.
//   3. Raise progress bar with `X / 60 SOL` + filled %.
//   4. SOL amount input — quick-pick chips (0.5 / 1 / 2 / Max) +
//      free-form numeric field.
//   5. Big phase-aware CTA: "Contribute SOL" (blue) for presale,
//      "Trade" (green) for live launches.
//
// The modal is intentionally a single self-contained client component
// — easy to drop into any feed surface where we render PumpMaxCard
// (mobile snap-feed, desktop centered column, future "browse" grid).

import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { Loader2, X } from "lucide-react";
import { PublicKey } from "@solana/web3.js";
import { solanaTradeBlock } from "@/lib/launchpad/tradeChainGuard";
import { PUMP_MAX, type PumpMaxFeedEntry } from "@/lib/pump-max";
import { NoWalletError, TxError, presaleRefundOpen, useSigma } from "@/lib/solana/useSigma";
import { applySlippage } from "@/lib/solana/marketDecode";
import { getActivePreset } from "@/lib/launchpad/tradePresets";
import { useSolUsd } from "@/lib/launchpad/useSolUsd";
import { formatUsd2 } from "@/lib/portfolio/format";

interface Props {
  launch: PumpMaxFeedEntry;
  open: boolean;
  onClose: () => void;
}

export function PumpMaxActionModal({ launch, open, onClose }: Props) {
  const sigma = useSigma();
  // Real DB-backed launches carry a mint and route on-chain via
  // sigma.buy / sigma.claimPresale; DEMO_MODE fixtures don't, and
  // keep the original fake-success spinner so demos are unchanged.
  const isReal = !!launch.mint;
  const isLive = launch.phase === "live";
  const maxRaiseSol = launch.graduationSol ?? PUMP_MAX.MAX_RAISE_SOL;
  const pct = Math.min(100, (launch.raisedSol / maxRaiseSol) * 100);
  const remaining = Math.max(0, maxRaiseSol - launch.raisedSol);

  // Default amount is 1 SOL — most pump.fun-style buys are in this
  // ballpark, and a non-zero default makes the CTA feel like the next
  // step rather than a dead form.
  const [amount, setAmount] = useState<string>("1");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Presale claim eligibility — same logic shape as LaunchActionPanel:
  // a fixed-raise presale whose market finalized on-chain AND the
  // connected wallet holds an unclaimed contribution flips the CTA
  // from Contribute to Claim (sigma.claimPresale).
  const [claimable, setClaimable] = useState(false);
  // Refund eligibility — a fixed-raise presale whose deadline passed UNDER
  // its target (refund_presale's own gate, mirrored by presaleRefundOpen):
  // contributing would revert with PresaleDeadlinePassed, so the CTA becomes
  // "Refund" and returns the wallet's contribution. Lamports, null = none.
  const [refundLamports, setRefundLamports] = useState<bigint | null>(null);
  useEffect(() => {
    let cancelled = false;
    async function check() {
      if (
        !open ||
        !launch.mint ||
        !sigma.configured ||
        !sigma.walletAddress
      ) {
        setClaimable(false);
        setRefundLamports(null);
        return;
      }
      try {
        const mintPubkey = new PublicKey(launch.mint);
        const [market, contribution] = await Promise.all([
          sigma.fetchMarket(mintPubkey),
          sigma.fetchContribution(mintPubkey),
        ]);
        if (cancelled) return;
        setClaimable(
          !!market &&
            market.finalized &&
            !!contribution &&
            contribution.amount > 0n &&
            !contribution.claimed
        );
        setRefundLamports(
          !!market &&
            !!contribution &&
            contribution.amount > 0n &&
            !contribution.claimed &&
            presaleRefundOpen(market, BigInt(Math.floor(Date.now() / 1000)))
            ? contribution.amount
            : null
        );
      } catch {
        if (!cancelled) {
          setClaimable(false);
          setRefundLamports(null);
        }
      }
    }
    void check();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, launch.mint, sigma.configured, sigma.walletAddress]);

  // Mount-once flag — the modal portals to document.body, which
  // requires a real document. SSR returns null until the first
  // client render flips this true. Using a portal is what makes
  // the modal reliable regardless of where it's mounted in the
  // tree (e.g., inside the desktop live-room frame, which has
  // its own containing-block scope and would otherwise size the
  // `position: fixed` scrim relative to the frame instead of the
  // viewport — the source of "modal locks up / can't be closed"
  // when buried inside transformed parents).
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);

  // Reset state every time the modal opens — otherwise the previous
  // amount + submitting state would persist across multiple opens.
  useEffect(() => {
    if (open) {
      setAmount("1");
      setSubmitting(false);
      setError(null);
    }
  }, [open, launch.id]);

  // Esc-to-close + body scroll lock while the modal is open. The
  // body lock prevents the page behind from scrolling when the
  // user touches outside the panel (mobile rubber-band feel) and
  // makes sure the modal owns the interaction context.
  useEffect(() => {
    if (!open) return;
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") onClose();
    }
    window.addEventListener("keydown", onKey);
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      window.removeEventListener("keydown", onKey);
      document.body.style.overflow = prevOverflow;
    };
  }, [open, onClose]);

  // Above the early return: a hook after it changes the hook order the
  // first time the modal opens (rules-of-hooks).
  const { price: pmSolUsd } = useSolUsd();

  if (!open || !mounted) return null;

  // Real PresaleFixed launches have NO per-wallet cap on-chain — only
  // the raise-target clip, which `remaining` reflects. The 2 SOL
  // per-wallet cap is fixture-era demo economics; fixtures only.
  const perWalletCap = isReal
    ? Number.POSITIVE_INFINITY
    : PUMP_MAX.MAX_BUY_PER_USER_SOL;
  const cap = Math.min(
    perWalletCap,
    isLive ? Number.POSITIVE_INFINITY : remaining
  );
  // USD-first (founder 2026-08-23): the field is typed in DOLLARS; the
  // SOL leg is sized at the live rate and submit fails closed without it.
  const usdAmount = Number(amount) || 0;
  const numericAmount =
    pmSolUsd != null && pmSolUsd > 0 ? usdAmount / pmSolUsd : 0;
  const overCap = numericAmount > cap;
  const valid = numericAmount > 0 && !overCap && !submitting;
  const amountless = claimable || refundLamports != null;
  const usdOf = (sol: number): string =>
    pmSolUsd != null ? `$${Math.round(sol * pmSolUsd).toLocaleString()}` : "—";

  async function handleSubmit() {
    // A claim or a refund needs no typed amount; everything else does.
    if (amountless ? submitting : !valid) return;
    if (!isReal) {
      // DEMO_MODE fixture — keep the original fake-success spinner
      // so demos are unchanged.
      setSubmitting(true);
      setTimeout(() => {
        setSubmitting(false);
        onClose();
      }, 1100);
      return;
    }
    // Real launch — same gate + submit semantics as LaunchActionPanel.
    if (!sigma.configured) {
      setError(
        `Launchpad not configured in this environment. Set ${sigma.missingEnvKeys.join(
          ", "
        )} in .env, then restart.`
      );
      return;
    }
    if (!sigma.ready) {
      try {
        await sigma.connect();
      } catch (e) {
        setError(
          e instanceof Error
            ? `Wallet connect failed: ${e.message}`
            : "Wallet connect failed."
        );
      }
      return;
    }
    setSubmitting(true);
    setError(null);
    const chainBlocked = solanaTradeBlock(launch.mint ?? "", launch.ticker);
    if (chainBlocked) {
      setError(chainBlocked.message);
      setSubmitting(false);
      return;
    }
    try {
      // ⚠️ THE CHAIN QUESTION, ASKED BEFORE ANYTHING IS SUBMITTED.
      // `new PublicKey(launch.mint)` is a base58 parser, not a chain gate. On a
      // Robinhood mint it throws, the catch below surfaces the parser's own text
      // ("Non-base58 character") as if it were a trading error, and the user is
      // told nothing about why. tradeChainGuard was written for exactly this and
      // wired into four call sites; this one was never on the list — the derived
      // scan in verify-indexer §6c found it, along with one other, after the
      // hand-typed list of four was replaced.
      const mintPubkey = new PublicKey(launch.mint!);
      if (claimable) {
        await sigma.claimPresale(mintPubkey);
      } else if (refundLamports != null) {
        await sigma.refundPresale(mintPubkey);
      } else if (isLive) {
        // LIVE (bonding-curve) buy — this needs a slippage guard. It used to
        // fall through to the presale branch below, so sigma.buy defaulted
        // minTokensOut to 0n: the trade would accept ANY number of tokens
        // out, leaving the buyer sandwichable for their entire input. The
        // justification in the old comment ("presale contributions ignore
        // min-out on-chain") is true for presales only — this modal also
        // serves live launches (isLive, line 39).
        const quote = await sigma.quoteBuy(mintPubkey, numericAmount);
        const minTokensOut = applySlippage(quote, getActivePreset().slippagePct);
        await sigma.buy(mintPubkey, numericAmount, { minTokensOut });
      } else {
        // Presale contribution — fixed price, min-out is ignored on-chain.
        await sigma.buy(mintPubkey, numericAmount);
      }
      setSubmitting(false);
      onClose();
    } catch (e) {
      setSubmitting(false);
      if (e instanceof NoWalletError) {
        setError("Wallet not ready. Reconnect and try again.");
      } else if (e instanceof TxError) {
        setError(`${e.code}: ${e.message}`);
      } else {
        setError(e instanceof Error ? e.message : "Submit failed.");
      }
    }
  }

  // Quick-pick amounts. Max chip slams the user-cap into the input
  // so high-conviction buyers can fill in one tap. De-duped — when
  // the wallet cap equals one of the fixed presets the two would
  // otherwise render as duplicate keyed chips.
  const presets = isLive
    ? [0.25, 0.5, 1, 2]
    : Array.from(
        new Set([0.5, 1, 2, Math.min(perWalletCap, remaining)])
      );

  // Connect-first state — mirrors LaunchActionPanel: a real launch
  // with the env configured but no wallet session shows Connect; the
  // first tap connects, the next one submits.
  const needsConnect = isReal && sigma.configured && !sigma.ready;
  const ctaLabel = claimable
    ? `Claim $${launch.ticker.toUpperCase()}`
    : refundLamports != null
      ? `Refund ${
          // To the CENT, not usdOf's whole dollars: a small contribution
          // rounded to "Refund $0" while real lamports come back. Below one
          // cent the SOL figure is the only honest readout.
          pmSolUsd != null && (Number(refundLamports) / 1e9) * pmSolUsd >= 0.01
            ? formatUsd2((Number(refundLamports) / 1e9) * pmSolUsd)
            : `${(Number(refundLamports) / 1e9).toLocaleString(undefined, { maximumFractionDigits: 6 })} SOL`
        }`
    : needsConnect
      ? "Connect Sigma wallet"
      : isLive
        ? "Buy"
        : "Contribute";
  const ctaClasses = isLive
    ? "bg-green-500 hover:bg-green-400 active:bg-green-600"
    : "bg-blue-500 hover:bg-blue-400 active:bg-blue-600";
  const ctaGlow = isLive
    ? "0 0 20px rgba(34, 197, 94, 0.6), 0 0 40px rgba(34, 197, 94, 0.25)"
    : "0 0 20px rgba(59, 130, 246, 0.6), 0 0 40px rgba(59, 130, 246, 0.25)";

  return createPortal(
    <div
      // Modal scrim. Tap-outside-to-close on the scrim itself.
      // `touch-manipulation` keeps iOS from interpreting taps as
      // pan/zoom gestures (which can swallow click events on
      // transformed parents). Centered vertically on every
      // viewport — the previous `items-end sm:items-center`
      // bottom-sheet behavior on mobile was causing layout
      // surprises when the panel was buried inside the desktop
      // live-room frame's transformed containing block.
      className="fixed inset-0 z-[200] flex items-center justify-center bg-black/80 backdrop-blur-sm p-4 touch-manipulation"
      onClick={(e) => {
        // Only close on actual scrim taps, not bubbled events
        // from the panel. (The panel's own onClick stops
        // propagation, so this is belt-and-suspenders.)
        if (e.target === e.currentTarget) {
          onClose();
        }
      }}
      role="dialog"
      aria-modal="true"
      aria-labelledby={`pm-modal-${launch.id}`}
    >
      <div
        // Outer panel — DOES NOT scroll. Caps height at 92vh and
        // hides overflow so its rounded corners stay clean. The
        // close X sits on this layer (absolute) so it stays
        // anchored to the panel's top-right while the scrollable
        // inner body moves underneath.
        className="relative w-full sm:max-w-md rounded-3xl bg-ink-950 border border-ink-700 overflow-hidden shadow-2xl flex flex-col max-h-[92vh]"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Close (X) — top-right of modal panel. Sits OUTSIDE the
            scroll container so it remains visible regardless of
            where the user has scrolled. h-10 w-10 gives a tap
            target above the iOS minimum (44pt). `touch-manipulation`
            ensures the click reaches React reliably. */}
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            onClose();
          }}
          aria-label="Close"
          className="absolute top-3 right-3 z-30 h-10 w-10 rounded-full bg-black/70 backdrop-blur border border-white/30 text-white inline-flex items-center justify-center hover:bg-black/90 active:bg-black transition touch-manipulation"
        >
          <X size={20} strokeWidth={2.5} />
        </button>

        {/* Inner scroll container — wraps ALL content so the
            modal becomes scrollable on shorter viewports.
            `min-h-0` is the critical bit: in a flex-col with a
            max-h cap, a flex-1 child won't actually shrink below
            its content height (and therefore can't scroll)
            unless `min-height: 0` is set. Without it the modal
            felt locked / frozen — the user could see content
            that was clearly cut off but couldn't reach it.
            `overscroll-contain` stops the scroll from bubbling
            into the page behind the modal once the user reaches
            the top/bottom of the inner content. */}
        <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain">

        {/* Hero meme art — full-bleed at top of modal */}
        <div className="relative h-48 sm:h-56 w-full bg-black">
          <img
            src={launch.backgroundUrl}
            alt=""
            aria-hidden
            className="absolute inset-0 w-full h-full object-cover"
            draggable={false}
          />
          <div className="absolute inset-0 bg-gradient-to-b from-transparent to-ink-950" />
          {/* LIVE pill on live launches, top-left */}
          {isLive && (
            <span
              className="absolute top-3 left-3 inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-black/60 backdrop-blur-md border border-white/30 text-white text-[11px] font-bold tracking-wider"
              title="Live launch"
            >
              <span
                className="h-1.5 w-1.5 rounded-full bg-green-400 animate-pulse"
                style={{
                  boxShadow:
                    "0 0 6px rgba(74, 222, 128, 1), 0 0 10px rgba(74, 222, 128, 0.7)",
                }}
              />
              LIVE
            </span>
          )}
        </div>

        {/* Body */}
        <div className="p-5 space-y-5">
          {/* Title row */}
          <div>
            <h2
              id={`pm-modal-${launch.id}`}
              className="text-xl font-extrabold text-white leading-tight"
            >
              {launch.name}{" "}
              <span
                className={
                  isLive ? "text-green-300" : "text-blue-300"
                }
              >
                ${launch.ticker.toUpperCase()}
              </span>
            </h2>
            <p className="text-xs text-ink-300 mt-1">
              by @{launch.creator.username}
            </p>
            {/* Coin description — gives the user the "what is this"
                pitch right under the title before they decide how
                much SOL to put in. */}
            <p className="text-sm text-ink-100/90 mt-3 leading-relaxed">
              {launch.description}
            </p>
          </div>

          {/* Raise progress */}
          <div>
            <div className="flex items-center justify-between text-xs font-semibold text-white mb-1.5">
              <span className="tabular-nums">
                {pmSolUsd != null
                  ? `${usdOf(launch.raisedSol)} / ${usdOf(maxRaiseSol)}`
                  : "— / —"}
              </span>
              <span className="text-ink-300 tabular-nums">
                {pct.toFixed(1)}%
              </span>
            </div>
            <div className="h-2 rounded-full bg-white/10 overflow-hidden">
              <div
                className={
                  "h-full rounded-full transition-[width] duration-500 " +
                  (isLive
                    ? "bg-gradient-to-r from-green-400 to-green-500"
                    : "bg-gradient-to-r from-blue-400 to-blue-500")
                }
                style={{
                  width: `${pct}%`,
                  boxShadow: isLive
                    ? "0 0 8px rgba(34, 197, 94, 0.6)"
                    : "0 0 8px rgba(59, 130, 246, 0.6)",
                }}
              />
            </div>
          </div>

          {/* SOL amount input */}
          <div>
            <label
              htmlFor={`pm-amount-${launch.id}`}
              className="block text-[10px] uppercase tracking-wider text-ink-300 font-bold mb-2"
            >
              {isLive ? "Buy amount" : "Contribute"}
            </label>
            <div className="relative">
              <input
                id={`pm-amount-${launch.id}`}
                type="number"
                inputMode="decimal"
                step="0.01"
                min="0"
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
                className="w-full h-14 rounded-2xl bg-ink-900 border border-ink-600 text-white text-2xl font-extrabold tracking-tight px-4 pr-20 outline-none focus:border-white/60 transition tabular-nums"
                placeholder="0.0"
              />
              <span className="absolute right-4 top-1/2 -translate-y-1/2 text-sm font-bold text-ink-300 tracking-wider">
                USD
              </span>
            </div>
            <div className="flex gap-1.5 mt-2">
              {presets.map((p) => (
                <button
                  key={p}
                  type="button"
                  // Preset values are SOL rungs (cap math); the field is
                  // DOLLARS — fill the USD equivalent at the live rate.
                  onClick={() =>
                    pmSolUsd != null &&
                    setAmount(String(Math.round(p * pmSolUsd)))
                  }
                  disabled={pmSolUsd == null}
                  className="flex-1 h-9 rounded-xl bg-ink-900 hover:bg-ink-800 border border-ink-600 text-xs font-bold text-white transition tabular-nums disabled:opacity-50"
                >
                  {p === Math.min(perWalletCap, remaining) && !isLive
                    ? "Max"
                    : usdOf(p)}
                </button>
              ))}
            </div>
            {overCap && (
              <p className="text-[11px] text-red-400 mt-2 font-semibold">
                {isReal
                  ? `Only ${usdOf(cap)} left in this raise.`
                  : `Max ${usdOf(cap)} per wallet.`}
              </p>
            )}
          </div>

          {/* Submit error — wallet / env / on-chain failures land
              here, styled like the over-cap warning above. */}
          {error && (
            <p className="text-[11px] text-red-400 font-semibold">
              {error}
            </p>
          )}

          {/* Big phase-aware CTA */}
          <button
            type="button"
            onClick={handleSubmit}
            disabled={amountless ? submitting : !valid}
            className={
              "w-full h-14 rounded-2xl text-white font-extrabold text-base tracking-wide transition flex items-center justify-center gap-2 disabled:opacity-50 disabled:cursor-not-allowed " +
              ctaClasses
            }
            style={{ boxShadow: ctaGlow }}
          >
            {submitting ? (
              <>
                <Loader2 size={18} className="animate-spin" />
                Confirming…
              </>
            ) : (
              <>{ctaLabel}</>
            )}
          </button>

          <p className="text-center text-[11px] text-ink-400 font-semibold">
            {isLive
              ? "Trades route via the Pump.Max DEX."
              : isReal
                ? `Hard cap ${usdOf(maxRaiseSol)}`
                : `Max ${usdOf(PUMP_MAX.MAX_BUY_PER_USER_SOL)} per wallet · Hard cap ${usdOf(maxRaiseSol)}`}
          </p>
        </div>
        {/* End inner scroll container. */}
        </div>
      </div>
    </div>,
    document.body
  );
}
