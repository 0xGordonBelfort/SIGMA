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

  return (
    <div className="rounded-2xl border border-ink-700 bg-ink-900/60 backdrop-blur-sm overflow-hidden">
      <div className="p-3.5 space-y-2.5">
        <div className="flex items-center justify-between">
          <h3 className="text-[10px] uppercase font-extrabold tracking-wider text-white/85">
            {isPresale ? "Contribute SOL" : `Buy ${launch.ticker}`}
          </h3>
          {isPresale && (
            <span
              className="text-[9px] text-blue-300 font-bold uppercase tracking-wider"
              style={{ textShadow: "0 0 5px rgba(59,130,246,0.55)" }}
            >
              Presale
            </span>
          )}
        </div>
        <div className="rounded-xl bg-ink-950 border border-ink-700 p-2.5 flex items-center justify-between gap-2 focus-within:border-green-400/55 transition-colors">
          <input
            inputMode="decimal"
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
            placeholder="0.0"
            className="w-full bg-transparent text-[18px] font-extrabold tabular-nums text-white focus:outline-none placeholder:text-ink-600"
          />
          <span className="inline-flex items-center gap-1.5 shrink-0 px-2 h-7 rounded-full bg-ink-900 border border-white/10 text-[11px] font-bold text-white">
            <span className="text-[13px] leading-none">◎</span>
            SOL
          </span>
        </div>
        {/* Quick-pick chips — bigger amounts for presales (the
            commitment shape is different), smaller for live. */}
        <div className="flex items-center gap-1.5">
          {(isPresale ? [0.5, 1, 5, 10] : [0.1, 0.5, 1, 2]).map((amt) => (
            <button
              key={amt}
              type="button"
              onClick={() => setAmount(String(amt))}
              className="flex-1 h-7 rounded-md bg-white/5 border border-white/10 text-[10px] font-extrabold tabular-nums text-ink-200 hover:bg-white/10 hover:text-white hover:border-white/25 transition"
            >
              {amt}
            </button>
          ))}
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
        <button
          type="button"
          onClick={handleSubmit}
          disabled={!valid || submitting || !sigma.configured}
          className={cn(
            "w-full h-10 rounded-xl text-[12px] font-extrabold uppercase tracking-wider transition-all duration-150 active:scale-[0.97] inline-flex items-center justify-center gap-1.5",
            submitting
              ? "bg-ink-800 text-ink-500 cursor-not-allowed"
              : !sigma.configured
                ? "bg-amber-500/15 border border-amber-400/55 text-amber-200 cursor-not-allowed"
                : !valid
                  ? "bg-ink-800 text-ink-500 cursor-not-allowed"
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
          ) : !sigma.configured ? (
            "Launchpad not configured"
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
          {!sigma.configured
            ? `Missing env: ${sigma.missingEnvKeys.join(", ")}.`
            : "Signs through your Sigma wallet — bonding-curve quote applied at fill."}
        </p>
      </div>
    </div>
  );
}
