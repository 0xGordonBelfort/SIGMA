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
import { Check, Loader2, Wallet } from "lucide-react";
import { cn } from "@/lib/utils";
import { NoWalletError, TxError, useSigma } from "@/lib/solana/useSigma";
import type { FakeSigmaLaunch } from "./fakeLaunches";

export function LaunchActionPanel({ launch }: { launch: FakeSigmaLaunch }) {
  const sigma = useSigma();
  const isPresale = launch.kind === "max" && launch.phase === "presale";
  const [amount, setAmount] = useState("");
  const numeric = Number(amount);
  const valid = amount !== "" && Number.isFinite(numeric) && numeric > 0;

  const [submitting, setSubmitting] = useState(false);
  const [success, setSuccess] = useState<{ signature: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  // Reset local form state when the user pins a different launch.
  // Carrying error/success between mints reads as confusing.
  useEffect(() => {
    setSuccess(null);
    setError(null);
  }, [launch.mint]);

  async function handleSubmit() {
    if (!valid) return;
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
    try {
      const mintPubkey = new PublicKey(launch.mint);
      const result = await sigma.buy(mintPubkey, numeric);
      setSuccess({ signature: result.signature });
      setAmount("");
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
  // alongside the existing error path.
  const disabled = !valid || submitting;

  return (
    <div className="rounded-2xl border border-ink-700 bg-ink-900/60 backdrop-blur-sm overflow-hidden">
      <div className="p-3.5 space-y-2.5">
        {/* Header — "Trade" label on live (matches Birdeye-style
            convention), "Contribute SOL" on presale. The right
            side shows a small mode chip so users always see
            which surface they're acting on. */}
        <div className="flex items-center justify-between">
          <h3 className="text-[11px] uppercase font-extrabold tracking-wider text-white">
            {isPresale ? "Contribute SOL" : `Trade ${launch.ticker}`}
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
        {/* Pay row — SOL amount input with token chip on the
            right. Birdeye-pattern label on top so the row reads
            as a labeled input. */}
        <div className="rounded-xl bg-ink-950 border border-ink-700 px-3 py-2 focus-within:border-green-400/55 transition-colors">
          <div className="text-[9px] uppercase font-extrabold tracking-wider text-ink-400 mb-0.5">
            You pay
          </div>
          <div className="flex items-center justify-between gap-2">
            <input
              inputMode="decimal"
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
              placeholder="0.0"
              className="w-full bg-transparent text-[20px] font-extrabold tabular-nums text-white focus:outline-none placeholder:text-ink-600"
            />
            <span className="inline-flex items-center gap-1.5 shrink-0 px-2 h-7 rounded-full bg-ink-900 border border-white/10 text-[11px] font-bold text-white">
              <span className="text-[13px] leading-none">◎</span>
              SOL
            </span>
          </div>
        </div>
        {/* Quick-pick chips — bigger amounts for presales, smaller
            for live. Active value tinted per kind so the
            selection state tracks the rest of the color story. */}
        <div className="flex items-center gap-1.5">
          {(isPresale ? [0.5, 1, 5, 10] : [0.1, 0.5, 1, 2]).map((amt) => {
            const selected = amount === String(amt);
            return (
              <button
                key={amt}
                type="button"
                onClick={() => setAmount(String(amt))}
                className={cn(
                  "flex-1 h-7 rounded-md text-[10px] font-extrabold tabular-nums transition border",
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
        {/* Range slider — picks any value 0..200 SOL. Syncs
            bidirectionally with the amount input: typing in the
            input moves the slider thumb, dragging the slider
            updates the input. Step 0.01 so dragging gives
            reasonable fine control for sub-1 SOL amounts; users
            who need precision can type the exact value. The
            slider's accent color tracks the kind tone (sigma
            green for live, blue for presale). */}
        <div className="space-y-1">
          <input
            type="range"
            min={0}
            max={200}
            step={0.01}
            value={Math.min(200, Math.max(0, numeric || 0))}
            onChange={(e) => setAmount(e.target.value)}
            aria-label="Amount in SOL"
            className={cn(
              "w-full h-1.5 rounded-full appearance-none bg-ink-800 cursor-pointer",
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
                ? "accent-blue-500 [&::-webkit-slider-thumb]:bg-blue-400 [&::-moz-range-thumb]:bg-blue-400 text-blue-400"
                : "accent-green-500 [&::-webkit-slider-thumb]:bg-green-400 [&::-moz-range-thumb]:bg-green-400 text-green-400"
            )}
          />
          {/* Endpoint labels — small, muted, anchored to the
              slider's extents so users see the range at a
              glance without crowding the thumb. */}
          <div className="flex items-center justify-between text-[9px] uppercase font-extrabold tracking-wider text-ink-500 tabular-nums">
            <span>0 SOL</span>
            <span>200 SOL</span>
          </div>
        </div>
        {error && (
          <div className="rounded-lg border border-rose-400/45 bg-rose-500/10 px-2.5 py-1.5 text-[10px] text-rose-200 font-bold">
            {error}
          </div>
        )}
        {success && (
          <div className="rounded-lg border border-green-400/55 bg-green-500/15 px-2.5 py-1.5 text-[10px] text-green-200 font-bold space-y-0.5">
            <div className="inline-flex items-center gap-1.5">
              <Check size={11} />
              {isPresale ? "Contribution confirmed" : `Bought ${launch.ticker}`}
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
          ) : !valid ? (
            <>
              {isPresale ? "Enter SOL to contribute" : "Enter SOL amount"}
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
        <p className="text-[10px] text-ink-500 text-center leading-snug">
          Signs through your Sigma wallet — bonding-curve quote
          applied at fill.
        </p>
      </div>
    </div>
  );
}
