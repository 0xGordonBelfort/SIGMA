// The Vault — config + outcome logic for the scanning chamber. The user spends
// Green Diamonds to activate the scanner; it analyses a diamond and reveals a
// rare collectible (Gold / Blue / Green) or Nothing.
//
// This module is SHARED, and no longer a front-end demo: the pricing / odds /
// timing constants are imported by the chamber UI, while `scanResult` below is
// the server's house RNG — /api/diamonds/vault/scan draws with it inside the
// debiting transaction and settles a real on-chain cNFT off the result. So
// keep it runtime-agnostic (no node-only imports) AND keep the draw
// cryptographic.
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

// ── Scan-in price (Green Diamonds) ──────────────────────────────────────────
// The scan-in price is TIERED by what the scanner holds. Founder, 2026-12-27:
// "It's 2000 to scan. And we should give breaks to users. Like 1500 per scan
// for Matrix badge owners and 1000 to scan for Maxx ai subscribers".
//
//   1,000 — MAXX AI subscriber, and whoever still has the gold check of the
//           plan MAXX AI replaced
//   1,500 — Matrix badge holder
//   1,500 — Delta badge holder. Not named in that decision: a Δ has always
//           cost what Matrix does, and has its own row so it can be moved.
//   2,000 — everyone else
//
// There is deliberately no flat `VAULT_COST` any more: a single constant is
// what made the refund path dangerous (refunding a constant instead of what was
// actually charged). Every charge writes its amount to DiamondVaultScan.cost,
// and every refund reads it back from that row (see server/vaultLedger.ts).
//
// A user who qualifies for more than one tier pays the CHEAPEST they qualify
// for: vaultCostTierForBadges() tests the tiers in ASCENDING PRICE order and
// returns on the first match, so a MAXX AI subscriber with Matrix pays 1,000.
export type VaultCostTier = "MAXX_AI" | "MATRIX" | "DELTA" | "FREE";

export const VAULT_COST_BY_TIER: Record<VaultCostTier, number> = {
  MAXX_AI: 1000,
  MATRIX: 1500,
  DELTA: 1500,
  FREE: 2000,
};

/** Short label shown beside the price so the user can see WHY they pay it. */
export const VAULT_COST_TIER_LABEL: Record<VaultCostTier, string> = {
  MAXX_AI: "MAXX AI rate",
  MATRIX: "Matrix rate",
  DELTA: "Δ rate",
  FREE: "Standard rate",
};

/** The most expensive tier. The honest default for any surface that cannot yet
 *  know the viewer's badges — a UI must never quote a price CHEAPER than the
 *  server will charge. */
export const VAULT_COST_MAX = VAULT_COST_BY_TIER.FREE;

/** The minimal shape of a badge this resolver reads. Structural on purpose so
 *  this module stays dependency-free (it is imported by client components);
 *  `UserBadge` from components/org/BadgeIcon satisfies it. */
export type VaultBadgeLike = { kind?: string; goldCheck?: boolean };

/**
 * Badges → price tier. PURE — the caller supplies the badges, so the tier can
 * only ever be as good as the badges the user actually SEES (badges.ts is the
 * single source; there is no second entitlement check to drift from it).
 *
 * `maxxAi`: whether the account has MAXX AI, from the one place that decides it
 * (connected-apps/access.ts). It has no badge kind of its own in badges.ts yet.
 *
 * Tier membership, mapped onto badges.ts' kinds:
 *  • MAXX_AI  — `maxxAi`, or any badge carrying `goldCheck` (kind ORG = the
 *               owner of an organization on the old $99 plan; kind FOUNDER also
 *               carries it — the founder gets the cheapest tier, matching the
 *               existing founder-bypass precedent in bagwork/entitlement.ts).
 *  • MATRIX   — kind GREEN_MATRIX (the $18/mo personal plan).
 *  • DELTA    — kind DELTA (a team seat) or PLATFORM_DELTA (the
 *               founder-granted Δ — it renders as a Δ next to the user's name,
 *               so it must not price like "no badge").
 *  • FREE     — everything else.
 *
 * GRACE_PERIOD: badges.ts grants GREEN_MATRIX in ACTIVE **or** GRACE_PERIOD, so
 * a Matrix subscriber in grace still holds the badge and therefore still pays
 * the Matrix price here. That is deliberate — charging everyone's price while
 * their Matrix check is still rendering would be the UI and the server
 * disagreeing.
 */
export function vaultCostTierForBadges(
  badges: readonly VaultBadgeLike[],
  maxxAi = false
): VaultCostTier {
  // Ascending price — first match wins, so multi-qualifiers pay the cheapest.
  if (maxxAi || badges.some((b) => b.goldCheck === true)) return "MAXX_AI";
  if (badges.some((b) => b.kind === "GREEN_MATRIX")) return "MATRIX";
  if (badges.some((b) => b.kind === "DELTA" || b.kind === "PLATFORM_DELTA")) {
    return "DELTA";
  }
  return "FREE";
}

/** Badges → the tier AND the Green Diamonds owed. This is the function that produces the
 *  number that gets charged; the server wrapper (server/vaultCost.ts) only supplies the
 *  badges and who has MAXX AI. Pure, so it is directly exercisable without a session or a
 *  database. */
export function vaultChargeForBadges(
  badges: readonly VaultBadgeLike[],
  maxxAi = false
): {
  tier: VaultCostTier;
  cost: number;
} {
  const tier = vaultCostTierForBadges(badges, maxxAi);
  return { tier, cost: VAULT_COST_BY_TIER[tier] };
}

/** Half of all scans find something: the three together are the 50% (founder,
 *  2026-12-27: "50% odds you get something overall"), the green one most often,
 *  the blue one less, the gold one least. */
export const VAULT_PRIZES: VaultPrize[] = [
  { key: "gold", label: "Gold Diamond", prob: 0.02, rgb: "251,191,36" },
  { key: "blue", label: "Blue Diamond", prob: 0.1, rgb: "96,165,250" },
  { key: "green", label: "Green Diamond", prob: 0.38, rgb: "74,222,128" },
  { key: "nothing", label: "No anomaly", prob: 0.5, rgb: "100,116,139" },
];

/**
 * Uniform [0, 1) from the platform CSPRNG.
 *
 * Math.random() is NOT acceptable for this draw: V8 implements it as
 * xorshift128+, a non-cryptographic PRNG whose internal state is recoverable
 * in principle from observed outputs — and the outputs here gate a paid,
 * scarce-supply prize (2% gold) that settles as a real on-chain cNFT. Web
 * Crypto rather than node:crypto because this module is also imported by
 * client components; getRandomValues exists in both runtimes.
 */
function secureUnitInterval(): number {
  const buf = new Uint32Array(1);
  crypto.getRandomValues(buf);
  // 2**32 divisor keeps the range [0, 1) — it can never return exactly 1,
  // which would fall through the weighted loop below.
  return buf[0] / 4_294_967_296;
}

/** Weighted draw over the published odds (exact). */
export function scanResult(): VaultOutcome {
  const r = secureUnitInterval();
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
  "CROSS-REFERENCING WITH MAXX AI...",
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
  /** "Likelihood to hold" score, 0..100. */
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
/** The terminal-log cross-fade out (before the beam). Keep in sync with the 1.05s
 *  in the .animate-sigma-fade-out CSS rule. */
export const FADE_MS = 1050;
/** Green beam sweep duration before the reveal. */
export const BEAM_MS = 6000;
