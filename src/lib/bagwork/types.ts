// Bag Work — shared view-model + enum types.

import type { UserBadge } from "@/components/org/BadgeIcon";

/** SOL (native) · USDC · TOKEN (any SPL — platform meme coin or arbitrary mint). */
export type BountyCurrency = "SOL" | "USDC" | "TOKEN";

export type BountyStatus =
  | "OPEN"
  | "CLAIMED"
  | "SUBMITTED"
  | "APPROVED"
  | "COMPLETED"
  | "EXPIRED"
  | "CANCELED";

export type BountyEscrowStatus = "UNFUNDED" | "FUNDED" | "RELEASED" | "REFUNDED";

export interface BountyUserVM {
  id: string;
  username: string;
  displayName: string | null;
  avatarUrl: string | null;
  badges?: UserBadge[];
}

/** A denormalized, JSON-safe reward (SOL / USDC / arbitrary SPL token). */
export interface RewardVM {
  currency: BountyCurrency;
  /** null for native SOL; mint address for USDC + any SPL token. */
  mint: string | null;
  symbol: string; // "SOL" | "USDC" | "GOAT"
  decimals: number; // 9=SOL, 6=USDC/platform tokens
  raw: string; // stringified BigInt base units
  display: string; // full human amount, e.g. "3.5" / "2,000,000"
  compact: string; // compacted for cards, e.g. "2M"
  usd: number | null; // best-effort USD estimate (SOL/USDC known; SPL often null)
  imageUrl: string | null; // token artwork for the chip (null for SOL/USDC)
}

/** An option in the reward-token picker (presets + platform launches). */
export interface RewardTokenOption {
  currency: BountyCurrency;
  mint: string | null;
  symbol: string;
  name: string;
  decimals: number;
  imageUrl: string | null;
  marketCapUsd?: number | null;
  priceUsd?: number | null;
}

export type BountyClaimStatus =
  | "ACTIVE"
  | "SUBMITTED"
  | "APPROVED"
  | "REDEEMED"
  | "ABANDONED"
  | "EXPIRED";

/** The VIEWER's own live claim on a bounty (their personal pipeline). */
export interface ViewerClaimVM {
  id: string;
  status: BountyClaimStatus;
  /** ISO — the viewer's personal work-window deadline. */
  expiresAt: string;
  submissionUrl: string | null;
}

export interface BountyVM {
  id: string;
  title: string;
  description: string;

  graphicUrl: string | null;
  deliverables: string[];
  featuredMint: string | null;

  reward: RewardVM;

  status: BountyStatus;
  escrowStatus: BountyEscrowStatus;

  poster: BountyUserVM;

  // ── Multi-winner slots ──
  winners: number;
  winnersApproved: number;
  winnersPaid: number;
  /** Claims currently ACTIVE (working) on this bounty. */
  activeClaims: number;
  /** APPROVED-but-not-yet-redeemed claims — these block poster cancel. */
  approvedClaims: number;
  /** True when the reward really sits in the on-chain escrow (verified
   *  deposit) — redeem/cancel then sign the program instruction first. */
  onChainEscrow: boolean;
  /** The poster's wallet (embedded → legacy) — the on-chain bounty.poster;
   *  redeem needs it (closed-ticket rent returns there). Public on-chain. */
  posterWallet: string | null;
  /** Claims SUBMITTED and awaiting the poster's review. */
  submittedClaims: number;

  /** The viewer's own live claim (ACTIVE/SUBMITTED/APPROVED/REDEEMED), if any. */
  viewerClaim: ViewerClaimVM | null;

  claimWindowSecs: number;
  completedAt: string | null;
  listingExpiresAt: string | null;
  createdAt: string;

  viewerIsPoster: boolean;

  hearts: number;
  diamonds: number;

  demo?: boolean;
}

export interface HighestOpenVM {
  id: string;
  title: string;
  rewardUsd: number | null;
  rewardCompact: string;
  rewardSymbol: string;
}

export interface RecentPayoutVM {
  id: string;
  username: string;
  displayName: string | null;
  avatarUrl: string | null;
  amountUsd: number | null;
  amountCompact: string;
  symbol: string;
}

export interface BagWorkStats {
  live: number; // open + claimable
  openRewardUsd: number | null; // sum of open-bounty USD where known
  inProgress: number; // claimed/submitted/approved
  paidOut: number; // completed count
}

export interface TopEarnerVM {
  rank: number;
  id: string;
  username: string;
  displayName: string | null;
  avatarUrl: string | null;
  totalSol: number;
  totalUsdc: number;
  totalTokenBounties: number;
  completed: number;
  demo?: boolean;
}

export type BountyEntitlementVia =
  | "MATRIX"
  | "GOLD_ORG"
  | "DELTA"
  | "FOUNDER"
  /** Founder-granted affiliate access via OrgWhitelistEntry — no payment. */
  | "WHITELIST";

export interface BagWorkEligibility {
  ok: boolean;
  reason?: "UNAUTHENTICATED" | "NOT_SUBSCRIBED";
  via?: BountyEntitlementVia;
}
