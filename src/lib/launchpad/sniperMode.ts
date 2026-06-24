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

/** SOL → compute-unit price (µLamports/CU), via the shared assumed CU budget. */
function solToMicroLamportsPerCu(sol: number): number {
  return Math.round((Math.max(0, sol) * MICROLAMPORTS_PER_SOL) / ASSUMED_COMPUTE_UNITS);
}

/** Resolve the execution plan for a trade. With no preset (or a non-sniper
 *  preset) this returns the EXACT current behaviour — single RPC send at the
 *  user's configured priority fee — so normal trades are unchanged. */
export function resolveSniperPlan(
  preset: TradePreset = getActivePreset()
): SniperExecutionPlan {
  if (!preset.sniper) {
    return {
      sniper: false,
      computeUnitPriceMicroLamports: getComputeUnitPriceMicroLamports(),
      tipLamports: 0,
      skipPreflight: false,
      maxRetries: 0,
      builders: ["rpc"],
    };
  }
  // Aggressive: take the preset's fee, multiply, and floor it.
  const fromPreset = solToMicroLamportsPerCu(preset.priorityFeeSol) * SNIPER_FEE_MULTIPLIER;
  const computeUnitPriceMicroLamports = Math.max(
    SNIPER_MIN_MICROLAMPORTS,
    fromPreset || 0
  );
  // Tip scales with the preset's fee budget but never below the base tip.
  const tipLamports = Math.max(
    SNIPER_BASE_TIP_LAMPORTS,
    Math.round(preset.priorityFeeSol * LAMPORTS_PER_SOL * 0.5)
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
