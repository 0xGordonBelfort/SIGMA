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
export const VAULT_COST = 500;

export const VAULT_PRIZES: VaultPrize[] = [
  { key: "gold", label: "Gold Diamond", prob: 0.02, rgb: "251,191,36" },
  { key: "blue", label: "Blue Diamond", prob: 0.1, rgb: "96,165,250" },
  { key: "green", label: "Green Diamond", prob: 0.38, rgb: "74,222,128" },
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

/** Terminal-style scan lines streamed one-by-one before the verdict, in order. */
export const SCAN_LINES: string[] = [
  "INITIALIZING QUANTUM SCANNER...",
  "CROSS-REFERENCING WITH MAX AI...",
  "SCANNING FOR DIAMOND POINTS...",
  "ANALYZING ACCOUNT BEHAVIOR...",
  "CHECKING ENGAGEMENT HISTORY...",
  "SCANNING FOR MAX ENGAGEMENT BEHAVIOR...",
  "ANALYZING FOLLOWER COUNT...",
  "ANALYZING FOLLOWING...",
  "SCANNING FOR JEET ACTIVITY...",
  "EVALUATING LONG-TERM HOLDING CAPACITY...",
  "SEARCHING FOR BAG FUMBLES...",
  "ANALYZING PORTFOLIO...",
  "CALCULATING AVERAGE HOLD TIME...",
  "QUERYING SOLANA BLOCKCHAIN...",
  "CROSS-REFERENCING BUBBLE MAPS...",
  "CHECKING CREATOR DASHBOARD...",
  "SCANNING FOR DEX TRADES...",
  "SCANNING DIAMOND LEADERBOARD...",
  "ANALYZING SOCIAL METRICS...",
  "SCANNING YOUR PROFILE PAGE...",
  "RUNNING FINAL INTEGRITY CHECK...",
];

/** Indices of "heavy" lines that pause longer (deep-query drama). */
export const SCAN_HEAVY_LINES: ReadonlySet<number> = new Set([13, 14, 20]);

export interface VaultVerdict {
  /** Final verdict headline (the ✓/✕ is appended by the UI). */
  headline: string;
  /** "Willingness to hold" score, 0..100. */
  pct: number;
  /** Pass (✓) vs fail (✕). */
  pass: boolean;
}

/** The closing verdict for each outcome, shown after the scan lines. */
export const VAULT_VERDICTS: Record<VaultOutcome, VaultVerdict> = {
  gold: { headline: "GREAT ON-CHAIN BEHAVIOR DETECTED — GOLD DIAMOND SECURED", pct: 94, pass: true },
  blue: { headline: "GOOD ON-CHAIN BEHAVIOR DETECTED — BLUE DIAMOND SECURED", pct: 81, pass: true },
  green: { headline: "PASSING ENGAGEMENT METRICS — GREEN DIAMOND SECURED", pct: 67, pass: true },
  nothing: { headline: "INSUFFICIENT ENGAGEMENT METRICS — NO ANOMALY DETECTED", pct: 34, pass: false },
};

/** A block-meter string (█ filled, ▒ empty) for a 0..100 percentage. */
export function holdBar(pct: number, cells = 20): string {
  const filled = Math.max(0, Math.min(cells, Math.round((pct / 100) * cells)));
  return "█".repeat(filled) + "▒".repeat(cells - filled);
}

// ── Scan-sequence timing (ms) ───────────────────────────────────────────────
// The terminal types each line character-by-character (single cursor), then the
// verdict shows, the log fades out, the beam sweeps, and the result reveals.
// Tuned slow + deliberate (~31s total) for a premium feel.
/** Per-character typing speed. */
export const SCAN_CHAR_MS = 24;
/** Pause after a line finishes (cursor drops to the next line). */
export const SCAN_LINE_GAP_MS = 175;
/** Longer pause after a "heavy" deep-query line. */
export const SCAN_HEAVY_GAP_MS = 770;
/** How long the willingness verdict holds (shown on its own) before it fades. */
export const VERDICT_HOLD_MS = 4200;
/** Each cross-fade: the terminal log out, then the verdict out. Keep in sync with
 *  the 1.05s in the .animate-sigma-fade-out CSS rule. */
export const FADE_MS = 1050;
/** Green beam sweep duration before the reveal. */
export const BEAM_MS = 4500;
