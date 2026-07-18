"use client";

// Quick Buy — the platform-wide one-click purchase preference. A tiny
// localStorage-backed store (no provider needed) so ANY surface can read it:
// the header dropdown writes, and every Buy button re-renders through
// useQuickBuy() to swap its face to the lightning bolt when armed.
// Defaults OFF, so surfaces that never touch the dropdown are unaffected.

import { useEffect, useState } from "react";

export interface QuickBuyState {
  on: boolean;
  /** Preset spend per quick buy, in SOL. */
  amountSol: number;
  /** Sniper Gas — accept the highest gas for sniping (round-14 user ask;
   *  schema DIVERGENCE from the canonical kit store @ e4d3cfc, upstream
   *  candidate). Defaults off so untouched surfaces are unaffected. */
  sniperGas: boolean;
  /* ── Round-20 Trade Settings (pump.fun-parity; further schema
     DIVERGENCE from the canonical kit store @ e4d3cfc). Defaults match
     the reference modal: slippage 10%, priority fee 0.001 SOL, MEV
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

export const QUICK_BUY_PRESETS = [0.1, 0.5, 1, 2, 5];

const KEY = "sigma:quickbuy";
const EVT = "sigma:quickbuy-changed";
export const QUICK_BUY_DEFAULTS: QuickBuyState = {
  on: false,
  amountSol: 0.5,
  sniperGas: false,
  maxSlippagePct: 10,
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
      amountSol: posNum(p.amountSol, DEFAULTS.amountSol),
      sniperGas: p.sniperGas === true,
      // Round-20 fields — clamped positive numbers with the documented
      // defaults; booleans default ON (absent = default, explicit false
      // respected).
      maxSlippagePct: Math.min(100, posNum(p.maxSlippagePct, DEFAULTS.maxSlippagePct)),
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
