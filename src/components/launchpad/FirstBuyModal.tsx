"use client";

// FirstBuyModal — the Create button's last question: buy your own coin at
// launch, or skip. Opened by LaunchCreateInline's handleSubmit once every
// pre-sign check has passed; nothing is signed until the creator answers.
//
//   • Buy & Create → the amount goes to the create call as `firstBuySol`
//     (createSplitLaunch sends it IN the create's transaction — t35u: create
//     + buy, one v0 tx against the shared lookup table, all or nothing).
//   • Skip         → firstBuySol 0, exactly today's flow.
//   • Esc / ✕ / scrim → CANCEL: back to the form, nothing created.
//
// The preview is the exact fill the program settles for the creator on a
// fresh curve: quoteBuyFill at elapsed 0 with isCreator (no snipe fee, the
// 1.3% trade fee ceiled) — see src/lib/launchpad/firstBuy.ts.
//
// ⚠️ SOL-DENOMINATED BY REQUEST (founder, 2026-11-01: "Atomic buy amount
// (SOL)"): the input is the lamports the program takes. USD equivalents are
// shown beside each figure whenever the live rate is known.

import { useEffect, useId, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { X } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import {
  createReserveLamports,
  fmtSol,
  fmtTokens,
  lamportsToSol,
  parseSolToLamports,
  previewFirstBuy,
  validateFirstBuy,
  type FirstBuyConfig,
} from "@/lib/launchpad/firstBuy";

export interface FirstBuyModalProps {
  open: boolean;
  /** Esc, ✕ or the scrim: back to the form, nothing is created. */
  onCancel: () => void;
  /** Create with no first buy (firstBuySol 0) — today's flow. */
  onSkip: () => void;
  /** Create AND buy `firstBuySol` SOL as the creator, in one transaction (t35u). */
  onConfirm: (firstBuySol: number) => void;
  /** Reads the on-chain Config and the wallet's SOL balance (useSigma). */
  loadContext: () => Promise<{ config: FirstBuyConfig | null; balanceLamports: bigint | null }>;
  /** What the ONE launch transaction costs to send — priority fee (price ×
   *  the atomic launch's limit), Jito tip, signature fees — from the plan it will be
   *  sent with (firstBuy.executionFeeLamports). Kept back with the rent. */
  launchFeeLamports: bigint;
  /** Pre-launch marketing bps (extra supply minted at create), 0 if off. */
  marketingBps?: number;
  /** Live SOL/USD, or null when the oracle is down. */
  solUsd?: number | null;
  /** Coin ticker, for the copy. */
  ticker?: string;
}

const FOCUSABLE =
  'button:not([disabled]), input:not([disabled]), [href], select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

export function FirstBuyModal({
  open,
  onCancel,
  onSkip,
  onConfirm,
  loadContext,
  launchFeeLamports,
  marketingBps = 0,
  solUsd = null,
  ticker,
}: FirstBuyModalProps) {
  const titleId = useId();
  const descId = useId();
  const inputId = useId();
  const errorId = useId();
  const panelRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const [mounted, setMounted] = useState(false);
  const [amount, setAmount] = useState("");
  const [touched, setTouched] = useState(false);
  const [ctx, setCtx] = useState<{
    config: FirstBuyConfig | null;
    balanceLamports: bigint | null;
  } | null>(null);
  const [loading, setLoading] = useState(false);

  useEffect(() => setMounted(true), []);
  // Latest callbacks in refs: the parent passes inline arrows, and keying the
  // effects below on them would re-run focus/reads on every parent render.
  const onCancelRef = useRef(onCancel);
  const loadContextRef = useRef(loadContext);
  useEffect(() => {
    onCancelRef.current = onCancel;
    loadContextRef.current = loadContext;
  });

  // Fresh state and a fresh chain read on every open.
  useEffect(() => {
    if (!open) return;
    setAmount("");
    setTouched(false);
    setCtx(null);
    setLoading(true);
    let live = true;
    loadContextRef.current()
      .then((c) => live && setCtx(c))
      .catch(() => live && setCtx({ config: null, balanceLamports: null }))
      .finally(() => live && setLoading(false));
    return () => {
      live = false;
    };
  }, [open]);

  // Focus: into the input on open, back to the opener on close. Esc cancels
  // (never skips). Tab is trapped inside the panel. Body scroll locked.
  useEffect(() => {
    if (!open) return;
    const opener = document.activeElement as HTMLElement | null;
    const t = window.setTimeout(() => inputRef.current?.focus(), 0);
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") {
        e.preventDefault();
        onCancelRef.current();
        return;
      }
      if (e.key !== "Tab" || !panelRef.current) return;
      const items = Array.from(panelRef.current.querySelectorAll<HTMLElement>(FOCUSABLE));
      if (items.length === 0) return;
      const first = items[0]!;
      const last = items[items.length - 1]!;
      const active = document.activeElement;
      if (e.shiftKey && (active === first || !panelRef.current.contains(active))) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && (active === last || !panelRef.current.contains(active))) {
        e.preventDefault();
        first.focus();
      }
    }
    window.addEventListener("keydown", onKey);
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      window.clearTimeout(t);
      window.removeEventListener("keydown", onKey);
      document.body.style.overflow = prevOverflow;
      opener?.focus?.();
    };
  }, [open]);

  const lamports = useMemo(() => parseSolToLamports(amount), [amount]);
  const reserve = useMemo(() => createReserveLamports(launchFeeLamports), [launchFeeLamports]);
  const preview = useMemo(
    () => (ctx?.config && lamports && lamports > 0n ? previewFirstBuy(ctx.config, lamports, marketingBps) : null),
    [ctx, lamports, marketingBps]
  );
  const refusal = useMemo(
    () =>
      validateFirstBuy({
        lamports,
        cfg: ctx?.config ?? null,
        balanceLamports: ctx?.balanceLamports ?? null,
        reserveLamports: reserve,
      }),
    [lamports, ctx, reserve]
  );
  const showError = touched && amount.trim() !== "" && refusal !== null;

  const usd = (l: bigint) =>
    solUsd != null && solUsd > 0 ? ` (~$${((Number(l) / 1e9) * solUsd).toLocaleString("en-US", { maximumFractionDigits: 2 })})` : "";

  function confirm() {
    setTouched(true);
    if (refusal !== null || lamports === null) {
      inputRef.current?.focus();
      return;
    }
    onConfirm(lamportsToSol(lamports));
  }

  if (!open || !mounted) return null;

  return createPortal(
    <div
      className="fixed inset-0 z-[200] flex items-center justify-center bg-black/80 backdrop-blur-sm p-4 touch-manipulation"
      onClick={(e) => {
        if (e.target === e.currentTarget) onCancel();
      }}
    >
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={descId}
        className="relative w-full sm:max-w-md rounded-3xl bg-ink-950 border border-ink-700 shadow-2xl flex flex-col max-h-[92vh] overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <button
          type="button"
          onClick={onCancel}
          aria-label="Cancel and go back to the form"
          className="absolute top-3 right-3 z-30 h-10 w-10 rounded-full bg-black/70 border border-white/30 text-white inline-flex items-center justify-center hover:bg-black/90 transition"
        >
          <X size={20} strokeWidth={2.5} />
        </button>

        <form
          className="flex-1 min-h-0 overflow-y-auto overscroll-contain p-5 space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            confirm();
          }}
          noValidate
        >
          <div className="pr-10">
            <h2 id={titleId} className="text-xl font-extrabold text-white leading-tight">
              Buy {ticker ? `$${ticker}` : "your coin"} at launch?
            </h2>
            <p id={descId} className="text-sm text-ink-300 mt-1 leading-relaxed">
              Optional. Enter an amount to buy your own coin as it launches, or skip.
            </p>
          </div>

          <label htmlFor={inputId} className="block">
            <span className="text-[10.5px] font-bold uppercase tracking-wider text-ink-400">
              Atomic buy amount (SOL)
            </span>
            <Input
              ref={inputRef}
              id={inputId}
              inputMode="decimal"
              autoComplete="off"
              placeholder="0.5"
              value={amount}
              onChange={(e) => setAmount(e.target.value.replace(",", "."))}
              onBlur={() => setTouched(true)}
              aria-invalid={showError || undefined}
              aria-describedby={showError ? errorId : undefined}
              className="mt-1 tabular-nums"
            />
          </label>

          <div className="text-[11px] text-ink-400 leading-snug">
            {loading
              ? "Reading your wallet…"
              : ctx?.balanceLamports != null
                ? `Wallet: ${fmtSol(ctx.balanceLamports)} SOL${usd(ctx.balanceLamports)} · ~${fmtSol(reserve)} SOL kept for rent and network fees (estimate).`
                : "Wallet balance unavailable."}
          </div>

          <dl
            className="rounded-2xl border border-ink-700 bg-ink-900/60 p-4 space-y-2 text-sm"
            aria-live="polite"
          >
            <div className="flex justify-between gap-3">
              <dt className="text-ink-300">You receive</dt>
              <dd className="text-white font-semibold tabular-nums">
                {preview ? `${fmtTokens(preview.tokensOut)} ${ticker ?? "tokens"}` : "—"}
              </dd>
            </div>
            <div className="flex justify-between gap-3">
              <dt className="text-ink-300">Share of supply</dt>
              <dd className="text-white tabular-nums">
                {preview ? `${preview.pctOfSupply.toFixed(4)}%` : "—"}
              </dd>
            </div>
            <div className="flex justify-between gap-3">
              <dt className="text-ink-300">Trade fee (1.3%)</dt>
              <dd className="text-white tabular-nums">
                {preview ? `${fmtSol(preview.fee)} SOL${usd(preview.fee)}` : "—"}
              </dd>
            </div>
            <div className="flex justify-between gap-3">
              <dt className="text-ink-300">Snipe fee</dt>
              <dd className="text-green-300 font-semibold">No snipe fee for creators</dd>
            </div>
          </dl>

          {showError && (
            <p id={errorId} role="alert" className="text-[12px] text-red-300 leading-snug">
              {refusal}
            </p>
          )}

          <div className="flex gap-3 pt-1">
            <Button type="button" variant="secondary" className="flex-1" onClick={onSkip}>
              Skip
            </Button>
            <Button
              type="submit"
              variant="primary"
              className="flex-1"
              disabled={loading || amount.trim() === ""}
            >
              Buy &amp; Create
            </Button>
          </div>
        </form>
      </div>
    </div>,
    document.body
  );
}
