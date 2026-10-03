// Shared TypeScript shapes for the marketing allocation feature.
//
// ISOMORPHIC and dependency-free on purpose: the client components, the API
// routes and the poll all describe the same on-chain accounts and the same
// engagement record, and a type that lives next to Prisma would drag the
// client into a server import. The Prisma enums are mirrored as string unions
// for the same reason.

import type { SigmaChain } from "@/lib/wallets/chains";

/** Mirrors the Prisma `XPostKind` enum. A pure repost is never stored. */
export type XPostKind = "POST" | "QUOTE";

/** Mirrors the Prisma `MarketingCampaignStatus` enum. FUNDED means "the
 *  allocation exists on chain" — in v2 the launchpad mints it at creation,
 *  so a Solana campaign is FUNDED from the poll run that first sees it. */
export type MarketingCampaignStatus = "REGISTERED" | "FUNDED" | "CLOSED";

/** Which chain a campaign's allocation can live on. Solana is the only chain
 *  with a program today; "robinhood" stays in the union because the merkle
 *  leaf layout and the proof route already know how to spell an EVM leaf,
 *  and the deferred twin (spec §3) will pick that up rather than a new
 *  type. Nothing routes a robinhood campaign to a contract (onchain/evm.ts). */
export type MarketingChain = Extract<SigmaChain, "solana" | "robinhood">;

/**
 * The four public metrics of one post, in the XPost column names. The X API
 * calls these `like_count / reply_count / retweet_count / quote_count`
 * (`public_metrics`); `scoring.ts` has the mapper.
 */
export interface EngagementMetrics {
  likeCount: number;
  replyCount: number;
  repostCount: number;
  quoteCount: number;
}

/** `public_metrics` as the X API v2 returns it. */
export interface XPublicMetrics {
  like_count?: number;
  reply_count?: number;
  retweet_count?: number;
  quote_count?: number;
}

/* ── On-chain accounts (programs/sigma-marketing/src/state.rs) ───────── */

/** Decode of the `Config` singleton (PDA ["config"]). */
export interface MarketingConfigAccount {
  authority: string;
  paused: boolean;
  bump: number;
}

/**
 * Decode of an `Allocation` (PDA ["allocation", mint]) — spec §2.2.2 field
 * order. Base58 pubkeys and bigint for every u64/i64 so a 1e14-base-unit
 * reserve survives untouched; the u16/u32 fields are plain numbers.
 */
export interface AllocationAccount {
  mint: string;
  /** The launch creator — the only account sweep and the paper-hands tax pay. */
  founder: string;
  allocationBps: number;
  /** TOTAL_SUPPLY × bps / 10_000, minted into the vault by the launchpad. */
  reserved: bigint;
  launchAt: bigint;
  /** launch_at + CLAIM_WINDOW_SECONDS: the threshold deadline and the publish cutoff. */
  claimEnd: bigint;
  /** launch_at + TAX_PERIOD_SECONDS: the hook stops measuring here. */
  taxEnd: bigint;
  walletCapBps: number;
  thresholdWallets: number;
  thresholdMet: boolean;
  /** 64 hex chars; all zeros until the first publish_snapshot. */
  snapshotRoot: string;
  totalPoints: bigint;
  participantCount: number;
  snapshotVersion: number;
  snapshotAt: bigint;
  totalClaimed: bigint;
  claimantCount: number;
  swept: boolean;
  vaultBump: number;
  bump: number;
}

/** Decode of a `Claim` (PDA ["claim", allocation, claimant]). */
export interface ClaimAccount {
  allocation: string;
  claimant: string;
  claimed: bigint;
  bump: number;
}

/* ── programs/sigma-paperhands/src/state.rs ──────────────────────────── */

/**
 * Decode of a `PaperHandsRow` (PDA ["ph", mint, wallet] under the paper-hands
 * program) — spec §2.1. Absent ⇒ the wallet never claimed ⇒ never measured.
 */
export interface PaperHandsRowAccount {
  mint: string;
  wallet: string;
  /** Cumulative allocation claimed — the base the free 20% is measured on. */
  claimed: bigint;
  /** The rolling clock; 0 = no window yet. */
  lastOutflowAt: bigint;
  /** Outflow inside the live window, tax payments included. */
  windowOutflow: bigint;
  /** Allowance bought in the live window: Σ(excess + tax). */
  prepaidExcess: bigint;
  bump: number;
}

/* ── Merkle snapshot ─────────────────────────────────────────────────── */

/** One hashed leaf plus the bytes the tree is sorted by. */
export interface MerkleLeaf {
  /** Wallet bytes exactly as hashed: 32 (Solana pubkey) or 20 (EVM address). */
  wallet: Uint8Array;
  /** Millipoints, the u64 the program is handed in `claim`. */
  points: bigint;
  /** SHA-256(0x00 ‖ wallet ‖ points) — see §2.5 for the per-chain byte order. */
  hash: Uint8Array;
}

/** A built tree. Leaves are in SORTED order — persist `index` from here. */
export interface MerkleTree {
  root: Uint8Array;
  leaves: readonly MerkleLeaf[];
  /** Sibling hashes bottom-up for the leaf at `index` (sorted order). */
  proofFor(index: number): Uint8Array[];
  /** Sorted-order index of a wallet's leaf, or -1. */
  indexOf(wallet: Uint8Array): number;
}

/** The JSON shape `/api/marketing/proof` hands the claim button. */
export interface SnapshotProof {
  version: number;
  /** 64 hex chars. */
  root: string;
  /** Millipoints as a decimal string — JSON has no u64. */
  points: string;
  /** 64-hex-char sibling hashes, bottom-up. */
  proof: string[];
  totalPoints: string;
  participantCount: number;
}
