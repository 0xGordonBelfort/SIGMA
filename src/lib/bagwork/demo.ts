// Bag Work — demo bounties + Top Earners (DEMO_MODE / empty-DB fallback only).
// Multi-winner shape: slot counts + a viewerClaim on the rows that simulate
// "you" working. Every row is { demo: true } with "demo-" ids so nothing here
// is mistaken for real, funded money.

import { toRaw } from "./format";
import { buildRewardVM } from "./reward";
import { heartCount, diamondReward } from "./engagement";
import type {
  BountyCurrency,
  BountyStatus,
  BountyUserVM,
  BountyVM,
  HighestOpenVM,
  RecentPayoutVM,
  RewardVM,
  TopEarnerVM,
  ViewerClaimVM,
} from "./types";
import type { UserBadge } from "@/components/org/BadgeIcon";

const GOLD: UserBadge = { kind: "ORG", orgSlug: "sigma", orgName: "Sigma", badgeUrl: null, goldCheck: true };
const DELTA: UserBadge = { kind: "DELTA", orgSlug: "sigma-team", orgName: "Sigma Team", badgeUrl: null };
const MATRIX: UserBadge = { kind: "GREEN_MATRIX", orgSlug: "matrix", orgName: "Matrix", badgeUrl: null };

function u(username: string, displayName?: string, badges: UserBadge[] = []): BountyUserVM {
  return { id: `demo-${username}`, username, displayName: displayName ?? null, avatarUrl: null, badges };
}

const now = () => Date.now();
const iso = (ms: number) => new Date(now() + ms).toISOString();
const ago = (ms: number) => new Date(now() - ms).toISOString();
const HOUR = 3_600_000;
const DAY = 24 * HOUR;

interface RewardSeed {
  currency: BountyCurrency;
  symbol: string;
  decimals: number;
  amount: number;
  mint?: string | null;
  usd?: number | null;
  imageUrl?: string | null;
}
function reward(r: RewardSeed): RewardVM {
  return buildRewardVM({
    currency: r.currency,
    mint: r.mint ?? null,
    symbol: r.symbol,
    decimals: r.decimals,
    raw: toRaw(r.amount, r.decimals),
    usd: r.usd ?? null,
    imageUrl: r.imageUrl ?? null,
  });
}

interface Seed {
  id: string;
  title: string;
  description: string;
  deliverables: string[];
  reward: RewardVM;
  status: BountyStatus;
  poster: BountyUserVM;
  winners?: number;
  winnersApproved?: number;
  winnersPaid?: number;
  activeClaims?: number;
  submittedClaims?: number;
  approvedClaims?: number;
  viewerClaim?: ViewerClaimVM | null;
  featuredMint?: string | null;
  viewerIsPoster?: boolean;
}

const SEEDS: Seed[] = [
  {
    id: "demo-badges",
    title: "Design 5 animated diamond-tier badges",
    description: "Looping Lottie/MP4 badges for Gold, Blue, and Green tiers to drop into the Diamonds showcase.",
    deliverables: ["5 looping badges (Gold, Blue, Green + 2 variants)", "Source files (After Effects or Lottie JSON)", "Transparent background, ≤2s loop"],
    reward: reward({ currency: "SOL", symbol: "SOL", decimals: 9, amount: 3.5, usd: 525 }),
    status: "OPEN",
    poster: u("sigmastudio", "Sigma Studio", [GOLD]),
    activeClaims: 2,
  },
  {
    id: "demo-heat",
    title: "Meme us to the moon: 2M $HEAT for a viral clip",
    description: "Make a 15–30s clip that makes $HEAT go viral. Degen energy encouraged, keep it SFW. Top 3 clips win.",
    deliverables: ["15–30s vertical clip", "Post it + tag @heatstreet", "Ticker visible on screen"],
    reward: reward({ currency: "TOKEN", symbol: "HEAT", decimals: 6, amount: 2_000_000, mint: "HEATdemo1111111111111111111111111111111111", usd: 53 }),
    status: "OPEN",
    poster: u("djheat", "DJ Heat", [GOLD, DELTA]),
    featuredMint: "HEATdemo1111111111111111111111111111111111",
    winners: 3,
    winnersApproved: 1,
    activeClaims: 6,
    submittedClaims: 2,
  },
  {
    id: "demo-thread",
    title: "Write the launch-day thread for $GRIND",
    description: "8–12 post thread, punchy degen tone, one hook + CTA to the launchpad. Two writers win.",
    deliverables: ["8–12 posts", "One strong hook", "CTA to the launchpad"],
    reward: reward({ currency: "USDC", symbol: "USDC", decimals: 6, amount: 500, usd: 500 }),
    status: "OPEN",
    poster: u("copychief", "Copy Chief", [GOLD, DELTA]),
    winners: 2,
    activeClaims: 3,
    viewerClaim: { id: "demo-claim-thread", status: "ACTIVE", expiresAt: iso(4 * 60_000 + 37 * 1000), submissionUrl: null },
  },
  {
    id: "demo-clip",
    title: "Shoot a 30-second promo clip for Streams",
    description: "Vertical 9:16, show a live room + super-chat moment. 4 submissions in — review to award the slots.",
    deliverables: ["30s vertical clip", "Show a live room + super-chat", "No watermark"],
    reward: reward({ currency: "USDC", symbol: "USDC", decimals: 6, amount: 250, usd: 250 }),
    status: "OPEN",
    poster: u("you", "You"),
    winners: 2,
    activeClaims: 1,
    submittedClaims: 4,
    viewerIsPoster: true,
  },
  {
    id: "demo-communities",
    title: "Seed 10 new communities with intro posts",
    description: "All slots delivered and paid from escrow. Counts toward Top Earners.",
    deliverables: ["10 communities", "One intro post each"],
    reward: reward({ currency: "SOL", symbol: "SOL", decimals: 9, amount: 1.2, usd: 180 }),
    status: "COMPLETED",
    poster: u("modteam", "Mod Team", [GOLD]),
    winners: 2,
    winnersApproved: 2,
    winnersPaid: 2,
  },
  {
    id: "demo-i18n",
    title: "Translate onboarding flow to Spanish",
    description: "Natural, not machine-literal. Your submission is approved — redeem your share from escrow.",
    deliverables: ["Translate all onboarding strings", "Natural, not machine-literal"],
    reward: reward({ currency: "USDC", symbol: "USDC", decimals: 6, amount: 180, usd: 180 }),
    status: "OPEN",
    poster: u("globaldegen", "Global Degen", [MATRIX]),
    winners: 2,
    winnersApproved: 1,
    viewerClaim: { id: "demo-claim-i18n", status: "APPROVED", expiresAt: iso(12 * HOUR), submissionUrl: "https://sigma.example/proof" },
  },
];

function toVM(seed: Seed): BountyVM {
  return {
    id: seed.id,
    title: seed.title,
    description: seed.description,
    graphicUrl: null,
    deliverables: seed.deliverables,
    featuredMint: seed.featuredMint ?? null,
    reward: seed.reward,
    status: seed.status,
    escrowStatus: seed.status === "COMPLETED" ? "RELEASED" : "FUNDED",
    poster: seed.poster,
    winners: seed.winners ?? 1,
    winnersApproved: seed.winnersApproved ?? 0,
    winnersPaid: seed.winnersPaid ?? 0,
    activeClaims: seed.activeClaims ?? 0,
    submittedClaims: seed.submittedClaims ?? 0,
    approvedClaims: seed.approvedClaims ?? (seed.viewerClaim?.status === "APPROVED" ? 1 : 0),
    viewerClaim: seed.viewerClaim ?? null,
    claimWindowSecs: DAY / 1000,
    completedAt: seed.status === "COMPLETED" ? ago(3 * HOUR) : null,
    listingExpiresAt: null,
    createdAt: ago(5 * HOUR),
    onChainEscrow: false,
    posterWallet: null,
    viewerIsPoster: !!seed.viewerIsPoster,
    hearts: heartCount(seed.id),
    diamonds: diamondReward(seed.id),
    demo: true,
  };
}

export function demoBounties(_viewerId: string | null): { available: BountyVM[]; mine: BountyVM[] } {
  const all = SEEDS.map(toVM);
  const available = all.filter((b) => b.escrowStatus === "FUNDED" && b.status === "OPEN");
  const mine = all.filter((b) => b.viewerIsPoster || b.viewerClaim);
  return { available, mine };
}

export function demoHighestOpen(): HighestOpenVM[] {
  return [
    { id: "demo-badges", title: "Design 5 animated diamond-tier badges", rewardUsd: 525, rewardCompact: "3.5", rewardSymbol: "SOL" },
    { id: "demo-heat", title: "Meme us to the moon: 2M $HEAT for a viral clip", rewardUsd: 53, rewardCompact: "2M", rewardSymbol: "HEAT" },
    { id: "demo-thread", title: "Write the launch-day thread for $GRIND", rewardUsd: 500, rewardCompact: "500", rewardSymbol: "USDC" },
  ];
}

export function demoRecentPayouts(): RecentPayoutVM[] {
  return [
    { id: "p1", username: "pixelwitch", displayName: null, avatarUrl: null, amountUsd: 90, amountCompact: "0.6", symbol: "SOL" },
    { id: "p2", username: "gigabrain", displayName: null, avatarUrl: null, amountUsd: 250, amountCompact: "250", symbol: "USDC" },
    { id: "p3", username: "zeroknowledge", displayName: null, avatarUrl: null, amountUsd: 18, amountCompact: "666.7K", symbol: "HEAT" },
    { id: "p4", username: "diamondhands", displayName: null, avatarUrl: null, amountUsd: 300, amountCompact: "2", symbol: "SOL" },
    { id: "p5", username: "copychief", displayName: null, avatarUrl: null, amountUsd: 250, amountCompact: "250", symbol: "USDC" },
  ];
}

export function demoTopEarners(): TopEarnerVM[] {
  const rows: Omit<TopEarnerVM, "rank">[] = [
    { id: "demo-diamondhands", username: "diamondhands", displayName: null, avatarUrl: null, totalSol: 42.8, totalUsdc: 0, totalTokenBounties: 4, completed: 31, demo: true },
    { id: "demo-zeroknowledge", username: "zeroknowledge", displayName: null, avatarUrl: null, totalSol: 31.2, totalUsdc: 0, totalTokenBounties: 2, completed: 24, demo: true },
    { id: "demo-gigabrain", username: "gigabrain", displayName: null, avatarUrl: null, totalSol: 18.9, totalUsdc: 0, totalTokenBounties: 1, completed: 17, demo: true },
    { id: "demo-copychief", username: "copychief", displayName: null, avatarUrl: null, totalSol: 0, totalUsdc: 9400, totalTokenBounties: 0, completed: 15, demo: true },
    { id: "demo-pixelwitch", username: "pixelwitch", displayName: null, avatarUrl: null, totalSol: 12.1, totalUsdc: 1200, totalTokenBounties: 6, completed: 12, demo: true },
  ];
  return rows.map((r, i) => ({ ...r, rank: i + 1 }));
}
