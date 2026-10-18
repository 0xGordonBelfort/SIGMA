// Shared TypeScript shapes for pre-launch marketing (the allocation).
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

/* ── On-chain accounts — launchpad-owned since the fee-split pivot
 *    (programs/sigma-launchpad/src/marketing/state.rs; the row is
 *    programs/sigma-gold/src/state.rs; docs/fee-split-pivot-2026-10-11.md
 *    §6.2, §6.3) ─────────────────────────────────────────────────────── */

/** Decode of the `MarketingAuthority` singleton (PDA ["marketing_authority"]):
 *  the one wallet that may publish snapshots. Replaces the retired
 *  sigma-marketing `Config` — no pause flag: new allocations are created by
 *  the launchpad's create, which has its own pause. */
export interface MarketingAuthorityAccount {
  authority: string;
  bump: number;
}

/**
 * Decode of a `MarketingAllocation` (PDA ["allocation", mint] under the
 * LAUNCHPAD) — Stream M §2 field order. Base58 pubkeys and bigint for every
 * u64/i64 so a 2e14-base-unit reserve survives untouched; the u16/u32 fields
 * are plain numbers.
 */
export interface AllocationAccount {
  mint: string;
  /** The launch creator — where the DEV leg of the paper-hands tax goes; it
   *  can never claim (MarketingFounderCannotClaim). */
  founder: string;
  allocationBps: number;
  /** TOTAL_SUPPLY × bps / 10_000, minted into the vault by the launchpad. */
  reserved: bigint;
  launchAt: bigint;
  /** launch_at + window_seconds: the threshold deadline and the publish cutoff. */
  claimEnd: bigint;
  /** The creator's airdrop window, 86_400..=1_814_400 seconds (P4). */
  windowSeconds: number;
  /** LEGACY, DERIVED: launch_at + TAX_PERIOD_SECS. The hook no longer reads
   *  an allocation-wide tax end — the 7-day period anchors on EACH WALLET's
   *  first claim (`PaperHandsRow.firstClaimAt`, O11). Kept so the campaigns
   *  route and the poll's discovery write keep a figure to show; nothing on
   *  the sell path quotes from it. */
  taxEnd: bigint;
  walletCapBps: number;
  /** (bps / 100) × 5 — five real wallets per percent (P3); 0 on a
   *  founder-curated allocation. */
  thresholdWallets: number;
  /** Founder-curated (founder, 2026-10-17): `thresholdWallets === 0` — the
   *  program's own signal (a farmed threshold is ≥ 5 on every legal bps). Its
   *  slices are published by the founder's signature, its cap is the whole
   *  bucket, and it has no gate and no member list. */
  curated: boolean;
  thresholdMet: boolean;
  /** 64 hex chars; all zeros until the first publish_marketing_snapshot. */
  snapshotRoot: string;
  totalPoints: bigint;
  participantCount: number;
  snapshotVersion: number;
  snapshotAt: bigint;
  totalClaimed: bigint;
  claimantCount: number;
  /** The vault's remainder was BURNED (`settle_marketing`) — both the unmet
   *  and the met-after-grace paths burn (O11). */
  settled: boolean;
  /** LEGACY ALIAS of `settled`, for readers that still spell it the retired
   *  program's way. Never diverges from `settled`. */
  swept: boolean;
  vaultBump: number;
  bump: number;
}

/** Decode of a `MarketingClaim` (PDA ["mclaim", allocation, claimant] under
 *  the LAUNCHPAD). */
export interface ClaimAccount {
  allocation: string;
  claimant: string;
  claimed: bigint;
  bump: number;
}

/** The dashboard's (and `MarketingParticipantStatus`'s) words for a wallet's
 *  standing on the founder's list; the chain stores 0 / 1 / 2
 *  (`MEMBER_STATUS_CODE`). */
export type MarketingMemberStatus = "CLEARED" | "APPROVED" | "REMOVED";

/** Which mode the CHAIN enforces: the gate's mode, OPEN when the gate is
 *  absent. (The campaign row's `mode` is the founder's intent; the two are
 *  compared, never conflated — §3.5.) */
export type MarketingGateMode = "OPEN" | "WHITELIST";

/** Decode of a `MarketingGate` (PDA ["mgate", allocation] under the
 *  LAUNCHPAD, 2026-10-17). Absent ⇔ open, version 0. */
export interface MarketingGateAccount {
  allocation: string;
  mode: MarketingGateMode;
  /** Program-maintained count of APPROVED members. */
  approvedCount: number;
  /** The compare-and-swap value the next set_marketing_mode must name. */
  version: number;
  updatedAt: bigint;
  bump: number;
}

/** Decode of a `MarketingMember` (PDA ["mmember", allocation, wallet] under
 *  the LAUNCHPAD). Absent ⇔ cleared. */
export interface MarketingMemberAccount {
  allocation: string;
  wallet: string;
  status: MarketingMemberStatus;
  updatedAt: bigint;
  bump: number;
}

/* ── programs/sigma-gold/src/state.rs — the composite hook's row ─────── */

/**
 * Decode of a `PaperHandsRow` (PDA ["ph", mint, wallet] under sigma-GOLD).
 * Absent ⇒ the wallet never claimed ⇒ never measured.
 */
export interface PaperHandsRowAccount {
  mint: string;
  wallet: string;
  /** Cumulative allocation claimed — the base the free 20% is measured on. */
  claimed: bigint;
  /** Unix seconds of the wallet's FIRST claim; the 7-day tax period runs
   *  from here (O11), not from launch. Set once by enroll_allocation. */
  firstClaimAt: bigint;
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
