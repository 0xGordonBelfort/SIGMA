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
}

export const QUICK_BUY_PRESETS = [0.1, 0.5, 1, 2, 5];

const KEY = "sigma:quickbuy";
const EVT = "sigma:quickbuy-changed";
const DEFAULTS: QuickBuyState = { on: false, amountSol: 0.5, sniperGas: false };

export function readQuickBuy(): QuickBuyState {
  if (typeof window === "undefined") return DEFAULTS;
  try {
    const raw = window.localStorage.getItem(KEY);
    if (!raw) return DEFAULTS;
    const p = JSON.parse(raw) as Partial<QuickBuyState>;
    return {
      on: p.on === true,
      amountSol: typeof p.amountSol === "number" && p.amountSol > 0 ? p.amountSol : DEFAULTS.amountSol,
      sniperGas: p.sniperGas === true,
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
