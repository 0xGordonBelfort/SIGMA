// ⚠️ DEAD CODE — NOT MOUNTED ANYWHERE (verified 2026-07-27: the only
// references are comments in PumpMaxActionModal). The unguarded-buy trap
// this header used to warn about is fixed: the live branch of handleSubmit
// now quotes and applies the active preset's slippage before submitting,
// matching PumpMaxActionModal. Keep that guard if this file is revived —
// sigma.buy() defaults minTokensOut to 0n, which accepts ANY tokens out.

"use client";

// LaunchActionPanel — Contribute (presale) / Buy (live) action
// surface. Extracted from SharedLaunchRightRail so both the rail
// and the LaunchDetailModal can render it without duplicating
// logic. Same wallet-gate + tx submit semantics either way.
//
// The on-chain `buy` instruction is kind-agnostic — presale
// "Contribute" and live "Buy" both call sigma.buy(); the program
// disambiguates by inspecting launch_type on the Market account.

import { useEffect, useState } from "react";
import { PublicKey } from "@solana/web3.js";
import { solanaTradeBlock } from "@/lib/launchpad/tradeChainGuard";
import { Check, Loader2, Wallet } from "lucide-react";
import { cn } from "@/lib/utils";
import { NoWalletError, TxError, useSigma } from "@/lib/solana/useSigma";
import { applySlippage } from "@/lib/solana/marketDecode";
import { getActivePreset } from "@/lib/launchpad/tradePresets";
import { useSolUsd } from "@/lib/launchpad/useSolUsd";
import type { FakeSigmaLaunch } from "./fakeLaunches";

interface LaunchActionPanelProps {
  launch: FakeSigmaLaunch;
  /** Compact mode — used by the right rail where vertical space
   *  is tight and the chat panel below needs to breathe. Hides
   *  the bottom wallet/bonding-curve disclaimer so the panel's
   *  footprint shrinks by ~38px (the `<p>` text + its
   *  `space-y-2.5` gap above). The disclaimer still surfaces in
   *  the expanded LaunchDetailModal where the rendered panel
   *  defaults to compact=false. */
  compact?: boolean;
}

export function LaunchActionPanel({ launch, compact = false }: LaunchActionPanelProps) {
  const sigma = useSigma();
  const isPresale = launch.kind === "max" && launch.phase === "presale";
  const [amount, setAmount] = useState("");
  // USD-first (founder 2026-08-23): the typed amount is DOLLARS; the
  // on-chain SOL leg is sized at submit via the live oracle (fail closed).
  const { price: solUsd } = useSolUsd();
  const numeric = Number(amount);
  const valid = amount !== "" && Number.isFinite(numeric) && numeric > 0;

  const [submitting, setSubmitting] = useState(false);
  const [success, setSuccess] = useState<{
    signature: string;
    kind: "trade" | "claim";
  } | null>(null);
  const [error, setError] = useState<string | null>(null);
  // Reset local form state when the user pins a different launch.
  // Carrying error/success between mints reads as confusing.
  useEffect(() => {
    setSuccess(null);
    setError(null);
  }, [launch.mint]);

  // Presale claim eligibility — true when this is a fixed-raise
  // presale whose market has graduated/finalized on-chain AND the
  // connected wallet holds an unclaimed contribution. Flips the CTA
  // from Contribute to Claim (sigma.claimPresale). Re-checked after
  // every successful submit so a claim immediately de-arms the CTA.
  const [claimable, setClaimable] = useState(false);
  const successSignature = success?.signature ?? null;
  useEffect(() => {
    let cancelled = false;
    async function check() {
      if (!isPresale || !sigma.configured || !sigma.walletAddress) {
        setClaimable(false);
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
      } catch {
        if (!cancelled) setClaimable(false);
      }
    }
    void check();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [launch.mint, isPresale, sigma.configured, sigma.walletAddress, successSignature]);

  async function handleSubmit() {
    // The claim path needs no typed amount; everything else does.
    if (!claimable && !valid) return;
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
    setSuccess(null);
    const chainBlocked = solanaTradeBlock(launch.mint, launch.ticker);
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
      const mintPubkey = new PublicKey(launch.mint);
      if (claimable) {
        const result = await sigma.claimPresale(mintPubkey);
        setSuccess({ signature: result.signature, kind: "claim" });
      } else if (solUsd == null || solUsd <= 0) {
        // Dollars can't be sized without the live rate — fail closed,
        // never convert at a guessed price.
        setError("Live price unavailable — try again in a moment.");
      } else {
        // Presale contributions are fixed-price, so the program ignores
        // min_tokens_out; a live bonding-curve buy does not, and without a
        // guard sigma.buy() sends 0n — accepting ANY tokens out, i.e. a
        // fully sandwichable trade. Quote first and floor at the active
        // preset's slippage tolerance.
        const solIn = numeric / solUsd;
        const opts = isPresale
          ? undefined
          : {
              minTokensOut: applySlippage(
                await sigma.quoteBuy(mintPubkey, solIn),
                getActivePreset().slippagePct
              ),
            };
        const result = await sigma.buy(mintPubkey, solIn, opts);
        setSuccess({ signature: result.signature, kind: "trade" });
        setAmount("");
      }
    } catch (e) {
      if (e instanceof NoWalletError) {
        setError("Wallet not ready. Reconnect and try again.");
      } else if (e instanceof TxError) {
        setError(`${e.code}: ${e.message}`);
      } else {
        setError(e instanceof Error ? e.message : "Submit failed.");
      }
    } finally {
      setSubmitting(false);
    }
  }

  // Disabled state is now a single combined flag — the button
  // greys subtly but the panel chrome stays in the active trade-
  // interface look regardless. Per design direction: the panel
  // should never broadcast "this is broken" when env isn't
  // configured; submit failures land inline as red banners
  // alongside the existing error path. A claim needs no typed
  // amount, so only `submitting` gates it.
  const disabled = claimable ? submitting : !valid || submitting;

  return (
    <div className="rounded-2xl border border-ink-700 bg-ink-900/60 backdrop-blur-sm overflow-hidden">
      <div className="p-3.5 space-y-2.5">
        {/* Header — "Trade" label on live (matches Birdeye-style
            convention), "Contribute SOL" on presale. The right
            side shows a small mode chip so users always see
            which surface they're acting on. */}
        <div className="flex items-center justify-between">
          <h3 className="text-[11px] uppercase font-extrabold tracking-wider text-white">
            {isPresale ? "Contribute" : `Trade ${launch.ticker}`}
          </h3>
          {isPresale ? (
            <span
              className="text-[9px] text-blue-300 font-bold uppercase tracking-wider"
              style={{ textShadow: "0 0 5px rgba(59,130,246,0.55)" }}
            >
              Presale
            </span>
          ) : (
            <span
              className="text-[9px] text-green-300 font-bold uppercase tracking-wider"
              style={{ textShadow: "0 0 5px rgba(74,222,128,0.55)" }}
            >
              Live
            </span>
          )}
        </div>
        {/* Compact 2-column trade body:
              LEFT — labeled "You pay" input with the large SOL
                amount + ◎ SOL chip. Stretches vertically to
                match the right column's grid height (items-
                stretch via the parent grid + flex-col + justify-
                between on this block).
              RIGHT — 2×2 grid of quick-pick presets (0.1 / 0.5
                / 1 / 2 for live, 0.5 / 1 / 5 / 10 for presales).
                Each cell is a square-ish button that paints in
                the kind tone (green/blue) when selected.
            This layout replaces the previous full-width pay row
            + horizontal quick-picks + 0..maxSol range slider.
            The slider was dropped because the 4 presets cover
            the common amounts and the input still accepts any
            typed value — net ~50px reclaimed from the trade
            section, given back to the header above. */}
        <div className="grid grid-cols-[1fr,148px] gap-2 items-stretch">
          {/* LEFT — You pay */}
          <div className="rounded-xl bg-ink-950 border border-ink-700 px-3 py-2 focus-within:border-green-400/55 transition-colors flex flex-col justify-between">
            <div className="text-[9px] uppercase font-extrabold tracking-wider text-ink-400">
              You pay
            </div>
            <div className="flex items-center justify-between gap-2">
              <input
                inputMode="decimal"
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
                placeholder="0.0"
                className="w-full min-w-0 bg-transparent text-[22px] font-extrabold tabular-nums text-white focus:outline-none placeholder:text-ink-600"
              />
              <span className="inline-flex items-center gap-1.5 shrink-0 px-2 h-7 rounded-md bg-ink-800 border border-white/10 text-[11px] font-bold text-white">
                <span className="text-[13px] leading-none">$</span>
                USD
              </span>
            </div>
          </div>

          {/* RIGHT — 2×2 quick-pick grid. Each cell stretches
              to fill its slot so the four buttons stay perfectly
              square-ish regardless of the column height the
              YOU PAY block dictates. */}
          <div className="grid grid-cols-2 grid-rows-2 gap-1.5">
            {(isPresale ? [50, 100, 500, 1000] : [20, 50, 100, 250]).map((amt) => {
              const selected = amount === String(amt);
              return (
                <button
                  key={amt}
                  type="button"
                  onClick={() => setAmount(String(amt))}
                  className={cn(
                    "rounded-md text-[11px] font-extrabold tabular-nums transition border active:scale-[0.97]",
                    selected
                      ? isPresale
                        ? "bg-blue-500/20 border-blue-400/55 text-blue-100"
                        : "bg-green-500/20 border-green-400/55 text-green-100"
                      : "bg-white/5 border-white/10 text-ink-200 hover:bg-white/10 hover:text-white hover:border-white/25"
                  )}
                >
                  {amt}
                </button>
              );
            })}
          </div>
        </div>

        {/* Range slider — sits BELOW the 2×2 preset grid. Picks
            any value 0..maxUsd (presales cap at \$1.5K, live trade
            at 200). Syncs bidirectionally with the YOU PAY
            input + preset buttons above; track fills in left of
            the thumb via the inline linear-gradient (browsers
            don't fill range tracks by default). */}
        {(() => {
          const maxUsd = isPresale ? 1500 : 20000;
          const step = isPresale ? 5 : 1;
          const sliderPct = Math.max(
            0,
            Math.min(100, ((numeric || 0) / maxUsd) * 100)
          );
          const fillColor = isPresale
            ? "rgb(59,130,246)"
            : "rgb(74,222,128)";
          const trackColor = "rgba(255,255,255,0.10)";
          return (
            <div className="space-y-1">
              <input
                type="range"
                min={0}
                max={maxUsd}
                step={step}
                value={Math.min(maxUsd, Math.max(0, numeric || 0))}
                onChange={(e) => setAmount(e.target.value)}
                aria-label="Amount in USD"
                className={cn(
                  "w-full h-1.5 rounded-full appearance-none cursor-pointer",
                  "[&::-webkit-slider-thumb]:appearance-none",
                  "[&::-webkit-slider-thumb]:h-4 [&::-webkit-slider-thumb]:w-4",
                  "[&::-webkit-slider-thumb]:rounded-full",
                  "[&::-webkit-slider-thumb]:border-2 [&::-webkit-slider-thumb]:border-black",
                  "[&::-webkit-slider-thumb]:shadow-[0_0_8px_-2px_currentColor]",
                  "[&::-webkit-slider-thumb]:transition-transform",
                  "[&::-webkit-slider-thumb]:hover:scale-110",
                  "[&::-moz-range-thumb]:h-4 [&::-moz-range-thumb]:w-4",
                  "[&::-moz-range-thumb]:rounded-full [&::-moz-range-thumb]:border-2",
                  "[&::-moz-range-thumb]:border-black",
                  isPresale
                    ? "[&::-webkit-slider-thumb]:bg-blue-400 [&::-moz-range-thumb]:bg-blue-400 text-blue-400"
                    : "[&::-webkit-slider-thumb]:bg-green-400 [&::-moz-range-thumb]:bg-green-400 text-green-400"
                )}
                style={{
                  background: `linear-gradient(to right, ${fillColor} 0%, ${fillColor} ${sliderPct}%, ${trackColor} ${sliderPct}%, ${trackColor} 100%)`,
                }}
              />
              <div className="flex items-center justify-between text-[9px] uppercase font-extrabold tracking-wider text-ink-500 tabular-nums">
                <span>$0</span>
                <span>${maxUsd.toLocaleString()}</span>
              </div>
            </div>
          );
        })()}
        {error && (
          <div className="rounded-lg border border-rose-400/45 bg-rose-500/10 px-2.5 py-1.5 text-[10px] text-rose-200 font-bold">
            {error}
          </div>
        )}
        {success && (
          <div className="rounded-lg border border-green-400/55 bg-green-500/15 px-2.5 py-1.5 text-[10px] text-green-200 font-bold space-y-0.5">
            <div className="inline-flex items-center gap-1.5">
              <Check size={11} />
              {success.kind === "claim"
                ? `Claimed ${launch.ticker}`
                : isPresale
                  ? "Contribution confirmed"
                  : `Bought ${launch.ticker}`}
            </div>
            <div className="font-mono text-green-100/90 break-all">
              tx: {success.signature.slice(0, 24)}…
            </div>
          </div>
        )}
        {/* Submit button — Three visual states:
              • disabled (no amount / submitting / not configured) →
                muted ink-800 with appropriate label
              • wallet not connected → blue "Connect" pill
              • ready → primary kind-tinted CTA
            The "not configured" case shows as a normal disabled
            state — no amber chrome takeover. If the user clicks
            the underlying handler surfaces the missing env keys
            as an inline red banner above. */}
        <button
          type="button"
          onClick={handleSubmit}
          disabled={disabled}
          className={cn(
            "w-full h-11 rounded-xl text-[12px] font-extrabold uppercase tracking-wider transition-all duration-150 active:scale-[0.97] inline-flex items-center justify-center gap-1.5",
            disabled
              ? "bg-ink-800 text-ink-500 cursor-not-allowed border border-ink-700"
              : !sigma.ready
                ? "bg-blue-500 hover:bg-blue-400 text-white hover:-translate-y-px shadow-[0_8px_24px_-10px_rgba(59,130,246,0.55)]"
                : isPresale
                  ? "bg-blue-500 hover:bg-blue-400 text-white hover:-translate-y-px shadow-[0_8px_24px_-10px_rgba(59,130,246,0.55)]"
                  : "bg-green-500 hover:bg-green-400 text-black hover:-translate-y-px shadow-[0_8px_24px_-10px_rgba(74,222,128,0.55)]"
          )}
        >
          {submitting ? (
            <>
              <Loader2 size={12} className="animate-spin" />
              Sending tx…
            </>
          ) : claimable ? (
            !sigma.ready ? (
              <>
                <Wallet size={12} />
                Connect Sigma wallet
              </>
            ) : (
              `Claim ${launch.ticker}`
            )
          ) : !valid ? (
            <>
              {isPresale ? "Enter an amount to contribute" : "Enter an amount"}
            </>
          ) : !sigma.ready ? (
            <>
              <Wallet size={12} />
              Connect Sigma wallet
            </>
          ) : isPresale ? (
            "Contribute"
          ) : (
            `Buy ${launch.ticker}`
          )}
        </button>
        {/* Disclaimer — hidden in compact (right-rail) mode to
            give the chat panel below ~38px more vertical room.
            The expanded LaunchDetailModal renders this panel
            with compact=false so the disclaimer still reads in
            the bigger view. */}
        {!compact && (
          <p className="text-[10px] text-ink-500 text-center leading-snug">
            Signs through your Sigma wallet — bonding-curve quote
            applied at fill.
          </p>
        )}
      </div>
    </div>
  );
}
