// The fee split — the creator leg divided at creation across team / dev /
// holders (docs/fee-split-pivot-2026-10-11.md §6.1, §6.2, §6.6, §6.7).
//
// ISOMORPHIC AND DEPENDENCY-FREE (no web3.js, no React, no Prisma): the create
// form (which deliberately never imports @solana/web3.js), the launch
// pipeline, `buildCreateLaunchSplitInstruction` and BOTH write routes
// (/api/launchpad/metadata, /api/launchpad/evm/record) validate the same
// input through the same function, so a creator cannot be shown a green sum
// and then have the chain refuse it, and a hand-built POST cannot skip a rule
// the form enforces. The refusal CODES are the pipeline's vocabulary
// (SPLIT_SUM, SPLIT_TEAM_WALLET_REQUIRED, SPLIT_HOUR, SPLIT_HOLDERS_ON_PAIR,
// SPLIT_PRESALE_FIXED, MARKETING_BPS, MARKETING_WINDOW); each mirrors one
// program refusal (SplitSumMismatch 6062, SplitTeamWalletRequired 6063,
// SplitHourInvalid 6064, SplitHoldersOnQuoteMarket 6066,
// SplitPresaleFixedUnsupported 6070, MarketingBpsOutOfRange 6043,
// MarketingWindowOutOfRange 6072) and is raised BEFORE a mint is consumed or
// a wallet prompt is shown.
//
// THE NUMBERS ARE THE INPUT RULE, NOT THE ON-CHAIN ARITHMETIC (T1). The
// sliders take whole bps summing to the chain's creator leg — 50 on the
// Solana curve and AMM, 70 on the Robinhood curve and pool — and every venue
// applies each figure as a RATIO of its own creator leg (`cut = leg × share /
// LEG_BPS`), so a 10/20/20 split is representable on the DEX's 5-bps large
// tier too. Sigma's leg and the LP leg are never touched by any of this.

import { feeLabel, platformFeeLabelFor } from "@/lib/launchpad/fees";
import { quoteAssetByKey } from "@/lib/launchpad/quoteAssets";

/** Which chain's creator leg the sliders divide. */
export type SplitChain = "solana" | "robinhood";

/** The Solana creator leg: CREATOR_FEE_BPS = 50 on the curve and the AMM's
 *  standard tier (programs/sigma-launchpad/src/constants.rs; the DEX's
 *  SPLIT_LEG_BPS). The denominator of every ratio on Solana. */
export const SPLIT_LEG_BPS_SOLANA = 50;
/** The Robinhood creator leg: the GROSS 70 (CREATOR_FEE_BPS after the pivot,
 *  contracts/evm/SigmaBondingCurve.sol — the retired 60 + 10). */
export const SPLIT_LEG_BPS_EVM = 70;

/** The creator leg the three sliders must sum to, per chain. */
export function creatorLegBpsFor(chain: SplitChain): number {
  return chain === "robinhood" ? SPLIT_LEG_BPS_EVM : SPLIT_LEG_BPS_SOLANA;
}

/** `hour_utc` for a launch with no holders share — `NO_GOLD_HOUR` on both
 *  chains (sigma-gold `initialize` accepts it; SigmaBondingCurve.NO_GOLD_HOUR).
 *  REQUIRED when holdersBps == 0, refused when holdersBps > 0 (O4). */
export const NO_GOLD_HOUR = 255;

/* ── The marketing bolt-on's bounds (docs/marketing-pivot-2026-10-11.md P2–P4) ── */

/** 1% of supply per slider step; 100 bps. */
export const MARKETING_BPS_STEP = 100;
/** The founder's slider: 1%–20% of supply, whole percents (P2). */
export const MARKETING_BPS_MIN = 100;
export const MARKETING_BPS_MAX = 2_000;
/** The airdrop window: 24 hours to 21 days, default 7 days (P4). */
export const MARKETING_WINDOW_MIN_SECONDS = 86_400;
export const MARKETING_WINDOW_MAX_SECONDS = 1_814_400;
export const MARKETING_WINDOW_DEFAULT_SECONDS = 604_800;
/** Five wallets per percent (P3): 1% → 5 … 20% → 100. */
export const MARKETING_WALLETS_PER_PERCENT = 5;

/** `threshold_wallets = (bps / 100) × 5` — the program's own derivation, so
 *  no column has to store it. 0 for a launch with no allocation. */
export function thresholdWalletsFor(marketingBps: number): number {
  if (!Number.isInteger(marketingBps) || marketingBps <= 0) return 0;
  return Math.floor(marketingBps / MARKETING_BPS_STEP) * MARKETING_WALLETS_PER_PERCENT;
}

/** A whole-percent allocation inside the slider's bounds. */
export function isValidMarketingBps(bps: number): boolean {
  return (
    Number.isInteger(bps) &&
    bps >= MARKETING_BPS_MIN &&
    bps <= MARKETING_BPS_MAX &&
    bps % MARKETING_BPS_STEP === 0
  );
}

/** A window inside 24 h..21 d, whole seconds. */
export function isValidMarketingWindow(seconds: number): boolean {
  return (
    Number.isInteger(seconds) &&
    seconds >= MARKETING_WINDOW_MIN_SECONDS &&
    seconds <= MARKETING_WINDOW_MAX_SECONDS
  );
}

/** Is the picked quote asset a PAIR asset (not the chain's native coin)? A
 *  holders share cannot ride on one yet (O6) — the registry's `class` is the
 *  authority, so "solana:sol" and "robinhood:native" are not pairs, and an
 *  unknown key is treated as one (fail closed; the form refuses unknown keys
 *  before this anyway). */
export function isPairMarket(quoteAssetKey: string | undefined | null): boolean {
  if (!quoteAssetKey) return false;
  const a = quoteAssetByKey(quoteAssetKey);
  return a ? a.class !== "native" : true;
}

/* ── The split itself ────────────────────────────────────────────────── */

export interface LaunchSplitInput {
  teamBps: number;
  devBps: number;
  holdersBps: number;
}

export interface MarketingInput {
  /** Whole percents as bps: 100..2000 step 100. */
  bps: number;
  /** 86_400..=1_814_400. */
  windowSeconds: number;
}

export type SplitRefusalCode =
  | "SPLIT_SUM"
  | "SPLIT_TEAM_WALLET_REQUIRED"
  | "SPLIT_HOUR"
  | "SPLIT_HOLDERS_ON_PAIR"
  | "SPLIT_PRESALE_FIXED"
  | "MARKETING_BPS"
  | "MARKETING_WINDOW";

export interface SplitRefusal {
  code: SplitRefusalCode;
  message: string;
}

export interface ValidateLaunchSplitArgs {
  chain: SplitChain;
  split: LaunchSplitInput;
  /** The team wallet, or null/empty when none was named. */
  teamWallet: string | null | undefined;
  /** The creator's wallet when known — a team wallet equal to it is refused
   *  (the program's SplitTeamWalletRequired / SelfReferral). */
  creatorWallet?: string | null;
  /** 0..23, or NO_GOLD_HOUR. */
  hourUtc: number;
  /** True when the market is quoted in a pair asset rather than the chain's
   *  native coin — a holders share cannot ride on one yet (O6). */
  pairMarket: boolean;
  /** True for a fixed-raise presale (no trade fee → no leg to divide, nothing
   *  to reflect): holders and marketing must both be 0. */
  presaleFixed: boolean;
  marketing: MarketingInput | null;
}

function sameWallet(chain: SplitChain, a: string, b: string): boolean {
  return chain === "robinhood" ? a.toLowerCase() === b.toLowerCase() : a === b;
}

function isWholeBps(n: number): boolean {
  return Number.isInteger(n) && n >= 0;
}

/**
 * THE rule, in the program's order. Null when the input is one the chain
 * would accept; otherwise the FIRST refusal, with a sentence the creator can
 * act on. Pure — every caller (form, pipeline, builder, both routes) gets the
 * same answer for the same input.
 */
export function validateLaunchSplit(a: ValidateLaunchSplitArgs): SplitRefusal | null {
  const leg = creatorLegBpsFor(a.chain);
  const { teamBps, devBps, holdersBps } = a.split;
  if (
    !isWholeBps(teamBps) ||
    !isWholeBps(devBps) ||
    !isWholeBps(holdersBps) ||
    teamBps + devBps + holdersBps !== leg
  ) {
    return {
      code: "SPLIT_SUM",
      message: `The split must divide the whole creator leg: team + dev + holders must equal ${leg} bps, in whole bps.`,
    };
  }
  const wallet = a.teamWallet?.trim() || null;
  if (teamBps > 0 && !wallet) {
    return {
      code: "SPLIT_TEAM_WALLET_REQUIRED",
      message: "A team share needs a team wallet. Name one, or set the team share to 0.",
    };
  }
  if (teamBps === 0 && wallet) {
    return {
      code: "SPLIT_TEAM_WALLET_REQUIRED",
      message: "A team wallet needs a team share. Give the team a share, or clear the wallet.",
    };
  }
  if (wallet && a.creatorWallet && sameWallet(a.chain, wallet, a.creatorWallet)) {
    return {
      code: "SPLIT_TEAM_WALLET_REQUIRED",
      message:
        "The team wallet cannot be your own wallet — the dev share already pays you. Name a partner, or set the team share to 0.",
    };
  }
  const hourOk = Number.isInteger(a.hourUtc) && a.hourUtc >= 0 && a.hourUtc <= 23;
  if (holdersBps > 0 ? !hourOk : a.hourUtc !== NO_GOLD_HOUR) {
    return {
      code: "SPLIT_HOUR",
      message:
        holdersBps > 0
          ? "Pick the hour of the day (UTC 0–23) in which holders' share is waived."
          : "A launch with no holders share has no Golden Hour.",
    };
  }
  if (a.pairMarket && holdersBps > 0) {
    return {
      code: "SPLIT_HOLDERS_ON_PAIR",
      message:
        "A holders share cannot ride on a pair market yet — the holders vault is SOL-denominated. Set holders to 0, or pair with SOL.",
    };
  }
  const m = a.marketing && a.marketing.bps > 0 ? a.marketing : null;
  if (a.presaleFixed && (holdersBps > 0 || m)) {
    return {
      code: "SPLIT_PRESALE_FIXED",
      message:
        "A fixed-raise presale charges no trade fee, so it has nothing to reflect: set holders to 0 and turn the Marketing Allocation off, or use a Fair Launch or a whitelist presale.",
    };
  }
  if (m && !isValidMarketingBps(m.bps)) {
    return {
      code: "MARKETING_BPS",
      message: "Airdrop allocation: 1–20% of supply, in whole percents.",
    };
  }
  if (m && !isValidMarketingWindow(m.windowSeconds)) {
    return {
      code: "MARKETING_WINDOW",
      message: "Airdrop window: 24 hours to 21 days.",
    };
  }
  return null;
}

/* ── Copy ─────────────────────────────────────────────────────────────── */

/** The per-chain fee sentence the create form prints from the split, e.g.
 *  "0.10% to your team wallet · 0.20% to you · 0.20% to holders · 0.60% to
 *  Sigma". Zero shares are omitted so the sentence states only what is paid;
 *  Sigma's share is read from the tier table, never typed here. */
export function splitFeeCopy(chain: SplitChain, split: LaunchSplitInput): string {
  const parts: string[] = [];
  if (split.teamBps > 0) parts.push(`${feeLabel(split.teamBps)} to your team wallet`);
  if (split.devBps > 0) parts.push(`${feeLabel(split.devBps)} to you`);
  if (split.holdersBps > 0) parts.push(`${feeLabel(split.holdersBps)} to holders`);
  parts.push(`${platformFeeLabelFor(chain)} to Sigma`);
  return parts.join(" · ");
}
