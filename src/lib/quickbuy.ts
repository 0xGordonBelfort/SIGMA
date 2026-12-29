"use client";

// Quick Buy — the platform-wide one-click purchase preference. A tiny
// localStorage-backed store (no provider needed) so ANY surface can read it:
// the header dropdown writes, and every Buy button re-renders through
// useQuickBuy() to swap its face to the lightning bolt when armed.
// Defaults OFF, so surfaces that never touch the dropdown are unaffected.

import { useEffect, useState } from "react";
import { TRADE_MIN_USD } from "@/lib/trading/minimum";
import { DEFAULT_SLIPPAGE_PCT, MAX_SLIPPAGE_PCT } from "@/lib/trading/slippage";

/** Which direction the lightning bolt trades. */
export type QuickTradeMode = "buy" | "sell";

export interface QuickBuyState {
  on: boolean;
  /** ONE amount, in DOLLARS, for BOTH directions (founder 2026-08-16;
   *  USD-first re-denomination 2026-08-23 — users never think in SOL).
   *
   *  Buy  — spend this many dollars on the linked token.
   *  Sell — sell enough of the linked token to RECEIVE about this much.
   *
   *  Execution converts USD → SOL at FIRE time through the live oracle
   *  (fail closed when it hasn't answered — never a guessed rate). The
   *  field was RENAMED from amountSol so a stored SOL figure can never be
   *  silently re-read as dollars: old blobs fall back to the default. */
  amountUsd: number;
  /** Buy or sell. Drives the ARMED colour: yellow for buy, red for sell. */
  mode: QuickTradeMode;
  /** Sniper Gas — accept the highest gas for sniping (round-14 user ask;
   *  schema DIVERGENCE from the canonical kit store @ e4d3cfc, upstream
   *  candidate). Defaults off so untouched surfaces are unaffected. */
  sniperGas: boolean;
  /* ── Round-20 Trade Settings (pump.fun-parity; further schema
     DIVERGENCE from the canonical kit store @ e4d3cfc). Defaults match
     the reference modal: slippage 20% (the cross-chain default since 2026-11-13), priority fee 0.001 SOL, MEV
     protection ON, tip 0.001 SOL, auto-approve ON. ── */
  /** Largest price move accepted before the trade fails, in %. */
  maxSlippagePct: number;
  /** Paid to validators to land the trade faster, in SOL. */
  priorityFeeSol: number;
  /** Route through a private relay to deter front-running. */
  mevProtection: boolean;
  /** Extra incentive paid to the relay to confirm sooner, in SOL. */
  tipSol: number;
  /** Skip the wallet confirmation so quick buy/sell fire instantly. */
  autoApprove: boolean;
}

export const QUICK_BUY_PRESETS = [25, 50, 100, 250, 500];

/** Ceiling for the amount, in dollars.
 *
 *  ⚠️ ADDED WITH THE CUSTOM FIELD, AND REQUIRED BY IT. A free text field
 *  means `posNum` accepts any positive finite number, so a typo of 999999
 *  would persist across reloads and arm a bolt whose second tap spends it.
 *  Clamped on READ as well as on input, because the store is localStorage
 *  and anything can be written into it by hand. Precedent: maxSlippagePct
 *  is already clamped the same way. */
export const QUICK_BUY_MAX_USD = 15000;

const KEY = "sigma:quickbuy";
const EVT = "sigma:quickbuy-changed";
export const QUICK_BUY_DEFAULTS: QuickBuyState = {
  on: false,
  amountUsd: 50,
  mode: "buy",
  sniperGas: false,
  // The platform default for every chain (src/lib/trading/slippage.ts).
  maxSlippagePct: DEFAULT_SLIPPAGE_PCT,
  priorityFeeSol: 0.001,
  mevProtection: true,
  tipSol: 0.001,
  autoApprove: true,
};
const DEFAULTS = QUICK_BUY_DEFAULTS;

const posNum = (v: unknown, fallback: number): number =>
  typeof v === "number" && Number.isFinite(v) && v > 0 ? v : fallback;

export function readQuickBuy(): QuickBuyState {
  if (typeof window === "undefined") return DEFAULTS;
  try {
    const raw = window.localStorage.getItem(KEY);
    if (!raw) return DEFAULTS;
    const p = JSON.parse(raw) as Partial<QuickBuyState>;
    return {
      on: p.on === true,
      amountUsd: Math.max(
        TRADE_MIN_USD,
        Math.min(QUICK_BUY_MAX_USD, posNum(p.amountUsd, DEFAULTS.amountUsd))
      ),
      // BACKWARD COMPATIBLE BY OMISSION. Every browser already carrying a
      // "sigma:quickbuy" blob predates this field, so an absent (or
      // corrupted) mode must read as "buy" — the behaviour those users
      // already have. Only the exact string "sell" flips it, so no stored
      // value can silently arm a SELL on someone who never chose one.
      mode: p.mode === "sell" ? "sell" : "buy",
      sniperGas: p.sniperGas === true,
      // Round-20 fields — clamped positive numbers with the documented
      // defaults; booleans default ON (absent = default, explicit false
      // respected).
      // MAX_SLIPPAGE_PCT, not 100: the quote route rejects anything above
      // it, so a stored 99 used to arm every ⚡ trade with a value that 400s.
      maxSlippagePct: Math.min(
        MAX_SLIPPAGE_PCT,
        posNum(p.maxSlippagePct, DEFAULTS.maxSlippagePct)
      ),
      priorityFeeSol: posNum(p.priorityFeeSol, DEFAULTS.priorityFeeSol),
      mevProtection: p.mevProtection !== false,
      tipSol: posNum(p.tipSol, DEFAULTS.tipSol),
      autoApprove: p.autoApprove !== false,
    };
  } catch {
    return DEFAULTS;
  }
}

export function writeQuickBuy(next: QuickBuyState) {
  // Clamp on the way in as well, so the store never even briefly holds a
  // slippage the read path (and the servers) would refuse.
  if (Number.isFinite(next.maxSlippagePct) && next.maxSlippagePct > MAX_SLIPPAGE_PCT) {
    next = { ...next, maxSlippagePct: MAX_SLIPPAGE_PCT };
  }
  try {
    window.localStorage.setItem(KEY, JSON.stringify(next));
  } catch {
    /* localStorage unavailable — in-memory listeners still update */
  }
  window.dispatchEvent(new Event(EVT));
}

/** Live Quick Buy state — re-renders on dropdown changes (any tab). */
export function useQuickBuy(): QuickBuyState {
  const [state, setState] = useState<QuickBuyState>(DEFAULTS);
  useEffect(() => {
    setState(readQuickBuy());
    const sync = () => setState(readQuickBuy());
    window.addEventListener(EVT, sync);
    window.addEventListener("storage", sync);
    return () => {
      window.removeEventListener(EVT, sync);
      window.removeEventListener("storage", sync);
    };
  }, []);
  return state;
}
