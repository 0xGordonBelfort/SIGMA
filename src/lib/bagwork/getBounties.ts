import "server-only";

// Bag Work — server-side bounty feed loader (Prisma → BountyVM), multi-winner.
// Loads OPEN listings (plus anything the viewer posted or claimed), bundles
// each bounty's live claims to derive slot counts + the viewer's own claim,
// and builds a token-aware RewardVM with a best-effort USD estimate.
// Resilient: falls back to demo rows if the tables don't exist yet — only
// for a viewer whose demo switch is on (`demo`, read by the caller).

import { prisma } from "@/lib/prisma";
import { getBadgesForUsers } from "@/lib/badges";
import { fetchSolUsd } from "@/lib/launchpad/solUsdOracle";
import { demoBounties } from "./demo";
import { buildRewardVM, estimateRewardUsd } from "./reward";
import type {
  BountyCurrency,
  BountyStatus,
  BountyClaimStatus,
  BountyEscrowStatus,
  BountyUserVM,
  BountyVM,
  ViewerClaimVM,
} from "./types";
import type { UserBadge } from "@/components/org/BadgeIcon";

const FEED_PAGE_SIZE = 100;

type BadgeMap = Map<string, UserBadge[]>;
type UserSel = {
  id: string;
  username: string;
  displayName: string | null;
  avatarUrl: string | null;
  embeddedWalletAddress?: string | null;
  walletAddress?: string | null;
};

function userVM(u: UserSel): BountyUserVM {
  return { id: u.id, username: u.username, displayName: u.displayName, avatarUrl: u.avatarUrl };
}

interface ClaimSel {
  id: string;
  status: BountyClaimStatus;
  claimerUserId: string;
  expiresAt: Date;
  submissionUrl: string | null;
}

interface Row {
  id: string;
  title: string;
  description: string;
  graphicUrl: string | null;
  deliverables: string[];
  winners: number;
  winnersApproved: number;
  winnersPaid: number;
  featuredMint: string | null;
  currency: BountyCurrency;
  rewardRaw: bigint;
  rewardDecimals: number;
  rewardMint: string | null;
  rewardSymbol: string;
  rewardTokenName: string | null;
  rewardTokenImage: string | null;
  rewardUsd: unknown; // Prisma.Decimal | null
  status: BountyStatus;
  escrowStatus: BountyEscrowStatus;
  claimWindowSecs: number;
  completedAt: Date | null;
  listingExpiresAt: Date | null;
  depositTxSig: string | null;
  heartCount: number;
  createdAt: Date;
  posterUserId: string;
  poster: UserSel;
  claims: ClaimSel[];
}

function toVM(r: Row, viewerId: string | null, badges: BadgeMap, solUsd: number | null): BountyVM {
  // RE-PRICED ON READ (founder 2026-08-30). This used to read
  // `storedUsd ?? estimate(...)` — the create-time snapshot WON and the live
  // conversion only ran when the snapshot was null, so a SOL bounty's headline
  // dollar figure was frozen at the rate it was posted at and never moved
  // again. usdDisplay.ts:9-10 requires conversion through the LIVE oracle,
  // never a stale rate, and a months-old snapshot presented as the current
  // value is exactly the stale figure that rule exists to prevent.
  //
  // The reward ITSELF is untouched: currency, rewardRaw and rewardDecimals are
  // the escrowed amount and are not re-denominated. Only the dollar figure the
  // reader sees is refreshed.
  //
  // Order is now live-first, and there is deliberately NO fallback to the
  // snapshot: with the oracle down, `estimateRewardUsd` returns null for SOL
  // and the surfaces withhold the figure. Falling back would put the stale
  // number back on screen at precisely the moment we cannot verify it.
  // (USDC is face value and never depends on the oracle; TOKEN rewards have no
  // price feed here and were already null.)
  //
  // Bounty.rewardUsd is still WRITTEN at create time and is left in place —
  // it is the historical record of what the poster funded, which is a
  // different question from what the reward is worth now.
  const usd = estimateRewardUsd(r.currency, r.rewardRaw, r.rewardDecimals, solUsd);

  const activeClaims = r.claims.filter((c) => c.status === "ACTIVE").length;
  const submittedClaims = r.claims.filter((c) => c.status === "SUBMITTED").length;
  const approvedClaims = r.claims.filter((c) => c.status === "APPROVED").length;

  // The viewer's most-advanced live claim (REDEEMED > APPROVED > SUBMITTED > ACTIVE).
  const RANK: Record<string, number> = { REDEEMED: 4, APPROVED: 3, SUBMITTED: 2, ACTIVE: 1 };
  let viewerClaim: ViewerClaimVM | null = null;
  if (viewerId) {
    const mine = r.claims
      .filter((c) => c.claimerUserId === viewerId && RANK[c.status])
      .sort((a, b) => (RANK[b.status] ?? 0) - (RANK[a.status] ?? 0))[0];
    if (mine) {
      viewerClaim = {
        id: mine.id,
        status: mine.status,
        expiresAt: mine.expiresAt.toISOString(),
        submissionUrl: mine.submissionUrl,
      };
    }
  }

  return {
    id: r.id,
    title: r.title,
    description: r.description,
    graphicUrl: r.graphicUrl,
    deliverables: r.deliverables ?? [],
    featuredMint: r.featuredMint,
    reward: buildRewardVM({
      currency: r.currency,
      mint: r.rewardMint,
      symbol: r.rewardSymbol,
      decimals: r.rewardDecimals,
      raw: r.rewardRaw,
      usd,
      imageUrl: r.rewardTokenImage,
    }),
    status: r.status,
    escrowStatus: r.escrowStatus,
    poster: { ...userVM(r.poster), badges: badges.get(r.posterUserId) ?? [] },
    winners: r.winners,
    winnersApproved: r.winnersApproved,
    winnersPaid: r.winnersPaid,
    activeClaims,
    submittedClaims,
    approvedClaims,
    viewerClaim,
    claimWindowSecs: r.claimWindowSecs,
    completedAt: r.completedAt?.toISOString() ?? null,
    listingExpiresAt: r.listingExpiresAt?.toISOString() ?? null,
    createdAt: r.createdAt.toISOString(),
    onChainEscrow: !!r.depositTxSig,
    posterWallet: r.poster.embeddedWalletAddress ?? r.poster.walletAddress ?? null,
    viewerIsPoster: !!viewerId && r.posterUserId === viewerId,
    hearts: r.heartCount,
    diamonds: r.heartCount,
  };
}

export async function getBounties(
  viewerId: string | null,
  demo: boolean
): Promise<{ available: BountyVM[]; mine: BountyVM[] }> {
  const userSelect = {
    select: {
      id: true,
      username: true,
      displayName: true,
      avatarUrl: true,
      embeddedWalletAddress: true,
      walletAddress: true,
    },
  };
  try {
    const [rows, solUsd] = await Promise.all([
      prisma.bounty.findMany({
        where: {
          OR: [
            { escrowStatus: "FUNDED", status: "OPEN" },
            ...(viewerId
              ? [
                  { posterUserId: viewerId },
                  { claims: { some: { claimerUserId: viewerId } } },
                ]
              : []),
          ],
        },
        orderBy: [{ status: "asc" }, { createdAt: "desc" }],
        take: FEED_PAGE_SIZE,
        include: {
          poster: userSelect,
          // Live claims only — enough for slot counts + the viewer's pipeline.
          claims: {
            where: { status: { in: ["ACTIVE", "SUBMITTED", "APPROVED", "REDEEMED"] } },
            select: { id: true, status: true, claimerUserId: true, expiresAt: true, submissionUrl: true },
          },
        },
      }) as unknown as Promise<Row[]>,
      fetchSolUsd().catch(() => null),
    ]);

    const posterIds = Array.from(new Set(rows.map((r) => r.posterUserId)));
    let badgeMap: BadgeMap = new Map();
    try {
      badgeMap = await getBadgesForUsers(posterIds);
    } catch {
      /* badges are cosmetic — ignore failures */
    }

    const vms = rows.map((r) => toVM(r, viewerId, badgeMap, solUsd));
    const available = vms.filter((v) => v.escrowStatus === "FUNDED" && v.status === "OPEN");
    const mine = viewerId ? vms.filter((v) => v.viewerIsPoster || v.viewerClaim) : [];

    if (available.length === 0 && demo) {
      const d = demoBounties(viewerId, demo);
      return { available: d.available, mine: mine.length ? mine : d.mine };
    }
    return { available, mine };
  } catch (err) {
    // Never silently swap in fake bounties outside demo mode — a DB failure
    // (e.g. tables not yet `prisma db push`ed) must read as an empty board,
    // not a live marketplace.
    console.warn("[bagwork] getBounties failed:", err instanceof Error ? err.message : err);
    if (demo) {
      const d = demoBounties(viewerId, demo);
      return { available: d.available, mine: d.mine };
    }
    return { available: [], mine: [] };
  }
}
