"use client";

// Quick Buy — the platform-wide one-click purchase preference. A tiny
// localStorage-backed store (no provider needed) so ANY surface can read it:
// the header dropdown writes, and every Buy button re-renders through
// useQuickBuy() to swap its face to the lightning bolt when armed.
// Defaults OFF, so surfaces that never touch the dropdown are unaffected.

import { useEffect, useState } from "react";

/** Which direction the lightning bolt trades. */
export type QuickTradeMode = "buy" | "sell";

export interface QuickBuyState {
  on: boolean;
  /** ONE amount, in SOL, for BOTH directions (founder 2026-08-16).
   *
   *  Buy  — spend this much SOL on the linked token.
   *  Sell — sell enough of the linked token to RECEIVE about this much SOL.
   *
   *  The units are asymmetric on-chain (`sell` takes raw tokens), so the sell
   *  path converts via quoteSellTokensForSol. Keeping one number is the point:
   *  the user sets "0.5" once and the bolt means 0.5 SOL in either direction. */
  amountSol: number;
  /** Buy or sell. Drives the ARMED colour: yellow for buy, red for sell. */
  mode: QuickTradeMode;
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

/** Ceiling for the amount, in SOL.
 *
 *  ⚠️ ADDED WITH THE CUSTOM FIELD, AND REQUIRED BY IT. Until now `amountSol`
 *  could only ever be one of the five presets, so it needed no bound. A free
 *  text field removes that guarantee: `posNum` accepts any positive finite
 *  number, so a typo of 9999 would persist across reloads and arm a bolt whose
 *  second tap spends it. Clamped on READ as well as on input, because the
 *  store is localStorage and anything can be written into it by hand.
 *  Precedent: maxSlippagePct is already clamped the same way. */
export const QUICK_BUY_MAX_SOL = 100;

const KEY = "sigma:quickbuy";
const EVT = "sigma:quickbuy-changed";
export const QUICK_BUY_DEFAULTS: QuickBuyState = {
  on: false,
  amountSol: 0.5,
  mode: "buy",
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
      amountSol: Math.min(
        QUICK_BUY_MAX_SOL,
        posNum(p.amountSol, DEFAULTS.amountSol)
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
