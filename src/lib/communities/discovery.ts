import { prisma } from "@/lib/prisma";

// One discovery card on /communities. PLAIN serializable types only (no
// Prisma Decimal / BigInt) so the view-model can cross into the client
// CommunitiesView without a serialization error.
export interface CommunityCardVM {
  mint: string;
  name: string;
  ticker: string;
  imageUrl: string | null;
  memberCount: number;
  holderCount: number;
  marketCapUsd: number | null;
  /** minHoldRaw > 0 → requires a threshold; false → open to any holder. */
  gated: boolean;
}

// Every token community (1:1 with a launch), newest first. Excludes FAILED
// launches. Capped — the client view does search / filter / sort over this
// set. holderCount + marketCapUsd are indexer-driven (real); memberCount is
// the cached join count (0 until the join flow lands).
export async function getCommunities(): Promise<CommunityCardVM[]> {
  const rows = await prisma.community.findMany({
    where: { launch: { status: { not: "FAILED" } } },
    select: {
      minHoldRaw: true,
      memberCount: true,
      launch: {
        select: {
          mint: true,
          name: true,
          ticker: true,
          imageUrl: true,
          holderCount: true,
          marketCapUsd: true,
        },
      },
    },
    orderBy: { createdAt: "desc" },
    take: 200,
  });

  return rows.map((r) => ({
    mint: r.launch.mint,
    name: r.launch.name,
    ticker: r.launch.ticker,
    imageUrl: r.launch.imageUrl,
    memberCount: r.memberCount,
    holderCount: r.launch.holderCount,
    marketCapUsd: r.launch.marketCapUsd != null ? Number(r.launch.marketCapUsd) : null,
    gated: r.minHoldRaw > 0n,
  }));
}
