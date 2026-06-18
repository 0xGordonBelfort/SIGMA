// The Vault — config + outcome logic for the scanning chamber (front-end demo). The
// user spends Green Diamonds to activate the scanner; it analyses a diamond and
// reveals a rare collectible (Gold / Blue / Green) or Nothing. Pure UI/UX: the draw
// is a local weighted pick (no backend / no settlement yet).
import type { DiamondTier } from "./tiers";

export type VaultOutcome = DiamondTier | "nothing";

export interface VaultPrize {
  key: VaultOutcome;
  label: string;
  /** Reveal probability, 0..1 (sums to 1). */
  prob: number;
  /** Accent "r,g,b". */
  rgb: string;
}

/** Green Diamonds spent to activate one scan. */
export const VAULT_COST = 100;

export const VAULT_PRIZES: VaultPrize[] = [
  { key: "gold", label: "Gold Diamond", prob: 0.03, rgb: "251,191,36" },
  { key: "blue", label: "Blue Diamond", prob: 0.12, rgb: "96,165,250" },
  { key: "green", label: "Green Diamond", prob: 0.35, rgb: "74,222,128" },
  { key: "nothing", label: "No anomaly", prob: 0.5, rgb: "100,116,139" },
];

/** Weighted draw over the published odds (exact). */
export function scanResult(): VaultOutcome {
  const r = Math.random();
  let acc = 0;
  for (const p of VAULT_PRIZES) {
    acc += p.prob;
    if (r < acc) return p.key;
  }
  return "nothing";
}

/** Cyberpunk status lines shown while the scanner sweeps, in order. */
export const SCAN_STATUSES: string[] = [
  "INITIALIZING SCAN…",
  "ANALYZING MOLECULAR STRUCTURE…",
  "MEASURING REFRACTION INDEX…",
  "DETERMINING RARITY…",
  "COMPILING RESULT…",
];

/** Total sweep time before the reveal (ms). */
export const SCAN_MS = 4200;
/** Cadence of the status-line advance (ms). */
export const STATUS_MS = 850;
