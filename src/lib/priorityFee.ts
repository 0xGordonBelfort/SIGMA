"use client";

// Transaction priority-fee settings — applied across Sigma's on-chain actions
// (Swap, Liquidity, and the launchpad / escrow transactions). Stored client-side
// (localStorage + change event) so the modal UI and the transaction builders
// share one source of truth. The tx builders read the config synchronously via
// getPriorityFee() / getComputeUnitPriceMicroLamports() and prepend a
// ComputeBudget setComputeUnitPrice instruction.
//
// NOTE: deliberately NO @solana/web3.js import here so the settings modal stays
// off the heavy Solana bundle — the ComputeBudget instruction is built in the
// tx builders (which already import web3) from getComputeUnitPriceMicroLamports().

import { useEffect, useState } from "react";

export type PriorityLevel = "fast" | "turbo" | "ultra";
export type PriorityMode = "maxCap" | "exactFee";

export interface PriorityFeeConfig {
  level: PriorityLevel;
  mode: PriorityMode;
  /** Max SOL to spend on priority fee per tx (mode = "maxCap"). */
  maxCapSol: number;
  /** Exact SOL priority fee per tx (mode = "exactFee"). */
  exactFeeSol: number;
}

const DEFAULT: PriorityFeeConfig = {
  level: "turbo",
  mode: "maxCap",
  maxCapSol: 0.01,
  exactFeeSol: 0.005,
};

const KEY = "sigma:priorityFee:v1";
const EVT = "sigma:priorityFee";

// Per-level base compute-unit price (micro-lamports per CU). Heuristic tiers;
// with a live RPC you'd sample getRecentPrioritizationFees and scale these.
const LEVEL_BASE_MICROLAMPORTS: Record<PriorityLevel, number> = {
  fast: 20_000,
  turbo: 200_000,
  ultra: 1_000_000,
};
// Assumed compute-unit budget used to translate a SOL cap ⇆ per-CU price.
export const ASSUMED_COMPUTE_UNITS = 200_000;
const MICROLAMPORTS_PER_SOL = 1e9 * 1e6; // 1 SOL = 1e9 lamports = 1e15 µLamports

// Module-level cache so non-React callers (tx builders) read synchronously.
let current: PriorityFeeConfig = DEFAULT;

function read(): PriorityFeeConfig {
  if (typeof window === "undefined") return DEFAULT;
  try {
    const raw = window.localStorage.getItem(KEY);
    if (raw) current = { ...DEFAULT, ...(JSON.parse(raw) as PriorityFeeConfig) };
  } catch {
    /* ignore */
  }
  return current;
}
// Hydrate the cache as soon as the module loads on the client.
read();

export function getPriorityFee(): PriorityFeeConfig {
  return current;
}

export function setPriorityFee(cfg: PriorityFeeConfig): void {
  current = cfg;
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(KEY, JSON.stringify(cfg));
  } catch {
    /* ignore */
  }
  window.dispatchEvent(new Event(EVT));
}

/** Compute-unit price (micro-lamports per CU) for ComputeBudget, derived from
 *  the current (or passed) config. */
export function getComputeUnitPriceMicroLamports(
  cfg: PriorityFeeConfig = current,
  /** The compute-unit LIMIT the transaction requests. The network charges
   *  price × limit, so the SOL budget is spread over the real limit — the
   *  900k atomic launch priced against the 200k assumption paid 4.5× the
   *  budget (the limit is 450k since 2026-11-06; same rule). Omitted
   *  ⇒ the assumed 200k, byte-for-byte the previous price. */
  computeUnits: number = ASSUMED_COMPUTE_UNITS
): number {
  const cu = computeUnits > 0 ? computeUnits : ASSUMED_COMPUTE_UNITS;
  if (cfg.mode === "exactFee") {
    const total = Math.max(0, cfg.exactFeeSol) * MICROLAMPORTS_PER_SOL;
    // FLOORED, like maxCap below: the budget is a ceiling. Math.round could
    // put price × limit up to 0.5 µL × limit over it, which the network then
    // rounds up to a whole lamport — a 0.003 SOL budget at the 450k atomic
    // limit charged 3,000,001 lamports (verify-first-buy caught it).
    return Math.max(1, Math.floor(total / cu));
  }
  // maxCap: the level's base price, capped so total never exceeds maxCapSol.
  // A cap of 0 means "spend nothing on priority fee" — it must floor at the
  // 1 µLamport minimum (exactly what exactFee 0 resolves to), NOT fall back
  // to the level's full base price: the modal shows $0.00 for a 0 cap, so
  // the old `capPerCu || base` silently attached e.g. turbo's 200,000
  // µLamports/CU to every tx while the UI claimed zero. Only a non-finite
  // cap (missing/corrupt stored config) falls back to base.
  const base = LEVEL_BASE_MICROLAMPORTS[cfg.level];
  const capPerCu = Math.floor(
    (Math.max(0, cfg.maxCapSol) * MICROLAMPORTS_PER_SOL) / cu
  );
  return Math.max(
    1,
    Math.min(base, Number.isFinite(capPerCu) ? capPerCu : base)
  );
}

/** Estimated total priority fee in SOL for the current/passed config (for the
 *  modal's ~$ readout). */
export function estimatePriorityFeeSol(
  cfg: PriorityFeeConfig = current
): number {
  if (cfg.mode === "exactFee") return Math.max(0, cfg.exactFeeSol);
  const perCu = getComputeUnitPriceMicroLamports(cfg);
  return (perCu * ASSUMED_COMPUTE_UNITS) / MICROLAMPORTS_PER_SOL;
}

/** Subscribe to the config (re-renders on save, cross-tab too). */
export function usePriorityFee(): PriorityFeeConfig {
  const [cfg, setCfg] = useState<PriorityFeeConfig>(current);
  useEffect(() => {
    const sync = () => setCfg(read());
    sync();
    window.addEventListener(EVT, sync);
    window.addEventListener("storage", sync);
    return () => {
      window.removeEventListener(EVT, sync);
      window.removeEventListener("storage", sync);
    };
  }, []);
  return cfg;
}
