"use client";

// Sniper Mode — the aggressive-execution backend for quick trades.
//
// A normal trade is sent once, through the default RPC, with the user's
// configured priority fee. A SNIPER trade trades cost for SPEED + landing
// probability: it raises the compute-unit price hard, attaches a builder tip,
// skips preflight, retries/rebroadcasts, and fans the signed transaction out
// across multiple block builders / relays (Jito + bloXroute style) so whichever
// lands first wins. This module is the pure decision layer — it turns the
// active trade preset into a concrete SniperExecutionPlan. The web3 bits
// (building the tip instruction, the actual multi-endpoint submission) live in
// the tx builder (useSigma.ts), which consumes this plan. Kept web3-free so it
// never drags the Solana bundle into the settings UI (same rule as
// priorityFee.ts).

import {
  ASSUMED_COMPUTE_UNITS,
  getComputeUnitPriceMicroLamports,
} from "@/lib/priorityFee";
import { getActivePreset, type TradePreset } from "./tradePresets";
import { readQuickBuy } from "@/lib/quickbuy";

/** A block builder / relay we can submit through. */
export type TxBuilder = "rpc" | "jito" | "bloxroute";

export interface SniperExecutionPlan {
  /** Whether sniper execution is engaged. */
  sniper: boolean;
  /** ComputeBudget price (µLamports per CU) to set on the tx. */
  computeUnitPriceMicroLamports: number;
  /** Builder tip (lamports) to attach — 0 when not sniping. */
  tipLamports: number;
  /** Skip the preflight simulation to shave a round-trip. */
  skipPreflight: boolean;
  /** Re-broadcasts of the signed tx if the first send doesn't confirm. */
  maxRetries: number;
  /** Builders to fan the signed tx out to, in priority order. */
  builders: TxBuilder[];
}

const MICROLAMPORTS_PER_SOL = 1e9 * 1e6;
const LAMPORTS_PER_SOL = 1e9;

// How much harder sniper pushes the compute-unit price vs. the preset's
// configured priority fee, plus an absolute floor so a sniper tx is always
// competitive even if the user left the fee low.
const SNIPER_FEE_MULTIPLIER = 3;
const SNIPER_MIN_MICROLAMPORTS = 1_000_000; // ~ultra tier floor
// Default builder tip when sniping (lamports). Tips are how Jito/bloXroute
// prioritize a bundle; scale gently with the preset's fee budget.
const SNIPER_BASE_TIP_LAMPORTS = 1_000_000; // 0.001 SOL

/** Jito tip accounts — a tip transfer to one of these is what gets a bundle
 *  prioritized by the Jito block engine. (Public, well-known accounts.) */
export const JITO_TIP_ACCOUNTS = [
  "96gYZGLnJYVFmbjzopPSU6QiEV5fGqZNyN9nmNhvrZU5",
  "HFqU5x63VTqvQss8hp11i4wVV8bD44PvwucfZ2bU7gRe",
  "Cw8CFyM9FkoMi7K7Crf6HNQqf4uEMzpKw6QNghXLvLkY",
  "ADaUMid9yfUytqMBgopwjb2DTLSokTSzL1zt6iGPaS49",
  "DfXygSm4jCyNCybVYYK6DwvWqjKee8pbDmJGcLWNDXjh",
  "ADuUkR4vqLUMWXxW9gh6D6L8pMSawimctcNZ5pGwDcEt",
  "DttWaMuVvTiduZRnguLF7jNxTgiMBZ1hyAumKUiL2KRL",
  "3AVi9Tg9Uo68tJfuvoKvqKNWKkC5wPdSSdeBnizKZ6jT",
] as const;

/** Deterministic-ish tip-account pick (rotates so we don't always hit one). */
export function pickJitoTipAccount(seed = Date.now()): string {
  return JITO_TIP_ACCOUNTS[Math.abs(seed) % JITO_TIP_ACCOUNTS.length];
}

/** SOL → compute-unit price (µLamports/CU), spread over the transaction's
 *  compute-unit LIMIT (the network charges price × limit). Defaults to the
 *  shared assumed 200k budget. */
function solToMicroLamportsPerCu(sol: number, computeUnits: number = ASSUMED_COMPUTE_UNITS): number {
  const cu = computeUnits > 0 ? computeUnits : ASSUMED_COMPUTE_UNITS;
  // Floored: the per-trade budget is a ceiling (see priorityFee.ts exactFee).
  return Math.floor((Math.max(0, sol) * MICROLAMPORTS_PER_SOL) / cu);
}

/** A per-trade SOL priority-fee budget as a compute-unit price. Floors at 1
 *  µLamport/CU — the same floor getComputeUnitPriceMicroLamports() applies —
 *  so a budget of 0 means "pay the network minimum", never "fall back to a
 *  tier price the user didn't ask for". */
export function priorityFeeSolToMicroLamportsPerCu(sol: number, computeUnits: number = ASSUMED_COMPUTE_UNITS): number {
  return Math.max(1, solToMicroLamportsPerCu(sol, computeUnits));
}

/* ── Per-trade execution overrides ────────────────────────────────────
 *
 * The execution settings a user picks in the ⚡ Quick Buy panel belong to the
 * TRADE THEY ARE ABOUT TO MAKE, not to a global the tx builder happens to
 * read on its way past. A surface that owns a one-tap purchase (the live
 * room's bolt) passes them down explicitly, so what the panel says is what
 * the transaction does.
 *
 * Every field is optional and OMITTING THE OBJECT ENTIRELY REPRODUCES THE
 * EXISTING BEHAVIOUR EXACTLY — the global priorityFee store for the fee, the
 * global quickbuy read for MEV. Existing callers are unchanged. */
export interface TradeExecutionOverrides {
  /** Priority-fee budget for THIS trade, in SOL. Replaces the value the
   *  priorityFee store would have derived. */
  priorityFeeSol?: number;
  /** MEV-protection preference for THIS trade. Replaces the global quickbuy
   *  read — but is still subject to the relay check below: an unconfigured
   *  relay cannot protect anything and must not be tipped as though it had. */
  mevProtection?: boolean;
}

/** Resolve the execution plan for a trade. With no preset (or a non-sniper
 *  preset) this returns the EXACT current behaviour — single RPC send at the
 *  user's configured priority fee — so normal trades are unchanged.
 *  `overrides` lets the calling surface pin the fee / MEV preference for one
 *  specific trade; omitted, both fall back to the global stores as before. */
export function resolveSniperPlan(
  preset: TradePreset = getActivePreset(),
  overrides: TradeExecutionOverrides = {},
  /** The compute-unit LIMIT the transaction will request (its
   *  setComputeUnitLimit). Every SOL budget below is spread over it, so the
   *  priority fee paid (price × limit) is the budget the user set — not
   *  limit / 200k times it. Omitted ⇒ the assumed 200k, unchanged. */
  computeUnits: number = ASSUMED_COMPUTE_UNITS
): SniperExecutionPlan {
  // The caller's per-trade budget wins over the global priorityFee store.
  const baseComputeUnitPrice =
    overrides.priorityFeeSol !== undefined
      ? priorityFeeSolToMicroLamportsPerCu(overrides.priorityFeeSol, computeUnits)
      : getComputeUnitPriceMicroLamports(undefined, computeUnits);
  if (!preset.sniper) {
    // MEV protection (⚡ dropdown) — a SEPARATE intent from sniping.
    //
    // Sniping is about SPEED: multiply the fee, skip preflight, fan out to
    // every builder. MEV protection is about not being front-run: send the
    // trade to the Jito block engine as a bundle rather than broadcasting it
    // into the public mempool, at the user's NORMAL priority fee.
    //
    // The tip is not optional — Jito will not accept a bundle without one —
    // so this path costs the base tip (0.001 SOL) per trade. The toggle's
    // description says so; a "free" MEV toggle would be a lie.
    //
    // "rpc" stays in the builder list as a FALLBACK: if the relay is
    // unconfigured or rejects the bundle, the trade must still land rather
    // than silently failing because a protection preference was on.
    // Only take this path when a Jito relay is ACTUALLY configured. Without
    // NEXT_PUBLIC_JITO_RELAY_URL, fanOutToRelays skips the jito builder — so
    // enabling the toggle would attach the tip and still broadcast over the
    // public RPC, charging 0.001 SOL for no protection at all. Unconfigured
    // ⇒ fall through to the standard plan (no tip, no false promise).
    const jitoConfigured = Boolean(process.env.NEXT_PUBLIC_JITO_RELAY_URL);
    const mevProtection = overrides.mevProtection ?? readQuickBuy().mevProtection;
    if (jitoConfigured && mevProtection) {
      return {
        sniper: false,
        computeUnitPriceMicroLamports: baseComputeUnitPrice,
        tipLamports: SNIPER_BASE_TIP_LAMPORTS,
        skipPreflight: false,
        maxRetries: 1,
        builders: ["jito", "rpc"],
      };
    }
    return {
      sniper: false,
      computeUnitPriceMicroLamports: baseComputeUnitPrice,
      tipLamports: 0,
      skipPreflight: false,
      maxRetries: 0,
      builders: ["rpc"],
    };
  }
  // Aggressive: take the fee budget (the caller's, else the preset's),
  // multiply, and floor it.
  const feeBudgetSol = overrides.priorityFeeSol ?? preset.priorityFeeSol;
  const fromPreset = solToMicroLamportsPerCu(feeBudgetSol, computeUnits) * SNIPER_FEE_MULTIPLIER;
  const computeUnitPriceMicroLamports = Math.max(
    SNIPER_MIN_MICROLAMPORTS,
    fromPreset || 0
  );
  // Tip scales with the fee budget but never below the base tip.
  const tipLamports = Math.max(
    SNIPER_BASE_TIP_LAMPORTS,
    Math.round(feeBudgetSol * LAMPORTS_PER_SOL * 0.5)
  );
  return {
    sniper: true,
    computeUnitPriceMicroLamports,
    tipLamports,
    skipPreflight: true,
    maxRetries: 3,
    builders: ["jito", "bloxroute", "rpc"],
  };
}

/** Human-readable one-liner for the UI (e.g. the "Sniper mode active" row). */
export function describeSniperPlan(plan: SniperExecutionPlan): string {
  if (!plan.sniper) return "Standard routing";
  const tipSol = (plan.tipLamports / LAMPORTS_PER_SOL).toFixed(4);
  return `Sniper · ${plan.builders.join(" + ")} · ${tipSol} SOL tip`;
}
