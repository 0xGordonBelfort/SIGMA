// Shared server helper: load the OPEN prediction-market set and map
// it into the LivePredictionCardData shape the cards consume.
//
// Extracted from /prediction-markets/page.tsx so BOTH that standalone
// page AND the Sigma Terminal "Sigma Predictions" tab (mounted under
// /launchpad) fetch identical card payloads from one code path.
//
// Decimal handling: Prisma Decimal values serialize awkwardly across
// the server -> client component boundary. We stringify each Decimal
// here so the client can parse on render without pulling Prisma's
// Decimal class into the browser bundle.
//
// Demo switch: the seeded simulator accounts' bets (simBetExclusion below)
// reach the topTraders / recentActivity strips only with the viewer's demo
// switch on — the same rule every predictions read applies.

import { prisma } from "@/lib/prisma";
import type { LivePredictionCardData } from "@/components/prediction-markets/LivePredictionCard";
import type {
  PredictionMarket,
  PredictionOutcome,
} from "@prisma/client";

const FEED_PAGE_SIZE = 50;

/** The seeded simulator accounts (prisma/seed.ts seedSimulatedTraders, driven
 *  by the admin-only /api/sim/prediction-bet) carry this reserved email TLD. */
const SIM_EMAIL_SUFFIX = "@sim.local";

/** A PredictionBet `where` fragment that leaves the simulator accounts' bets
 *  out unless the viewer's demo switch is on — they are seeded personas, not
 *  traders. `{}` with the switch on, so that read is exactly as before. Shared
 *  by every predictions read that names a trader (this feed, /open,
 *  /traders/top, /[slug]/traders, /[slug]/activity) so the surfaces agree. */
export function simBetExclusion(demo: boolean) {
  return demo ? {} : { user: { NOT: { email: { endsWith: SIM_EMAIL_SUFFIX } } } };
}

type MarketWithOutcomes = PredictionMarket & {
  outcomes: PredictionOutcome[];
};

export async function getOpenPredictionMarkets(
  demo: boolean
): Promise<LivePredictionCardData[]> {
  let markets: LivePredictionCardData[] = [];
  try {
    const rows = (await prisma.predictionMarket.findMany({
      // A thesis market (tokenMint set, beta item 26) is unmoderated and
      // belongs to its token page — never the site-wide feed.
      where: { status: "OPEN", tokenMint: null },
      orderBy: [
        { volumeUsdc: "desc" },
        { betCount: "desc" },
        { createdAt: "desc" },
      ],
      take: FEED_PAGE_SIZE,
      include: {
        outcomes: { orderBy: { order: "asc" } },
      },
    })) as MarketWithOutcomes[];

    // Bundled bet fetch — same shape as /api/prediction-markets/open
    // builds. Drives the per-card topTraders + recentActivity strips
    // without a per-card fetch fan-out.
    const marketIds = rows.map((m) => m.id);
    const bets = marketIds.length
      ? await prisma.predictionBet.findMany({
          where: { marketId: { in: marketIds }, ...simBetExclusion(demo) },
          include: {
            user: { select: { username: true, avatarUrl: true } },
            outcome: {
              select: { id: true, label: true, currentPrice: true },
            },
          },
          orderBy: { createdAt: "desc" },
          take: 5_000,
        })
      : [];
    const betsByMarket = new Map<string, typeof bets>();
    for (const b of bets) {
      let arr = betsByMarket.get(b.marketId);
      if (!arr) {
        arr = [];
        betsByMarket.set(b.marketId, arr);
      }
      arr.push(b);
    }

    // Per-outcome snapshot series — same shape as /api/prediction-
    // markets/open. One series per outcome so MULTI_OUTCOME cards
    // can render a colored line per outcome.
    const allOutcomeIds = rows.flatMap((m) =>
      m.outcomes.map((o) => o.id)
    );
    const snapshots = allOutcomeIds.length
      ? await prisma.predictionPriceSnapshot.findMany({
          where: { outcomeId: { in: allOutcomeIds } },
          orderBy: { capturedAt: "desc" },
          select: {
            marketId: true,
            outcomeId: true,
            price: true,
            capturedAt: true,
          },
          take: 32 * allOutcomeIds.length,
        })
      : [];
    const seriesByOutcome = new Map<
      string,
      Array<{ t: string; price: string }>
    >();
    for (const s of snapshots) {
      let arr = seriesByOutcome.get(s.outcomeId);
      if (!arr) {
        arr = [];
        seriesByOutcome.set(s.outcomeId, arr);
      }
      if (arr.length < 32) {
        arr.push({
          t: s.capturedAt.toISOString(),
          price: s.price.toString(),
        });
      }
    }
    for (const arr of seriesByOutcome.values()) arr.reverse();

    markets = rows.map((m) =>
      toCardData(
        m,
        betsByMarket.get(m.id) ?? [],
        m.outcomes.map((o) => ({
          outcomeId: o.id,
          label: o.label,
          order: o.order,
          points: seriesByOutcome.get(o.id) ?? [],
        }))
      )
    );
  } catch (err) {
    console.warn(
      "[prediction-markets] feed query failed:",
      err instanceof Error ? err.message : err
    );
  }

  return markets;
}

function toCardData(
  m: MarketWithOutcomes,
  bets: Array<{
    userId: string;
    stakeUsdc: { toString(): string };
    priceAtBet: { toString(): string };
    shares: { toString(): string };
    createdAt: Date;
    user: { username: string; avatarUrl: string | null };
    outcome: {
      id: string;
      label: string;
      currentPrice: { toString(): string };
    };
  }>,
  chartSeries: Array<{
    outcomeId: string;
    label: string;
    order: number;
    points: Array<{ t: string; price: string }>;
  }>
): LivePredictionCardData {
  // ── Top traders + recent activity from the bundled bet array.
  // Mirror of the /api/prediction-markets/open aggregation so the
  // server-rendered page and the client-fetched /open endpoint
  // produce identical card shapes.
  const byUser = new Map<
    string,
    {
      username: string;
      avatarUrl: string | null;
      yesStake: number;
      noStake: number;
      totalStake: number;
      pnl: number;
    }
  >();
  for (const b of bets) {
    let entry = byUser.get(b.userId);
    if (!entry) {
      entry = {
        username: b.user.username,
        avatarUrl: b.user.avatarUrl,
        yesStake: 0,
        noStake: 0,
        totalStake: 0,
        pnl: 0,
      };
      byUser.set(b.userId, entry);
    }
    const stake = Number(b.stakeUsdc);
    const priceAtBet = Number(b.priceAtBet);
    const shares = Number(b.shares);
    const currentPrice = Number(b.outcome.currentPrice);
    entry.totalStake += stake;
    if (b.outcome.label.toLowerCase() === "yes") {
      entry.yesStake += stake;
    } else {
      entry.noStake += stake;
    }
    if (
      Number.isFinite(priceAtBet) &&
      Number.isFinite(shares) &&
      Number.isFinite(currentPrice)
    ) {
      entry.pnl += shares * (currentPrice - priceAtBet);
    }
  }
  const topTraders = [...byUser.values()]
    .sort((a, b) => b.totalStake - a.totalStake)
    .slice(0, 2)
    .map((e) => ({
      username: e.username,
      avatarUrl: e.avatarUrl,
      side: (e.yesStake >= e.noStake ? "YES" : "NO") as "YES" | "NO",
      stakeUsdc: e.totalStake.toFixed(2),
      pnlPct:
        e.totalStake > 0
          ? Number(((e.pnl / e.totalStake) * 100).toFixed(1))
          : 0,
    }));
  const recentActivity = bets.slice(0, 3).map((b) => ({
    username: b.user.username,
    avatarUrl: b.user.avatarUrl,
    side: (b.outcome.label.toLowerCase() === "yes" ? "YES" : "NO") as
      | "YES"
      | "NO",
    stakeUsdc: b.stakeUsdc.toString(),
    createdAt: b.createdAt.toISOString(),
  }));

  return {
    id: m.id,
    slug: m.slug,
    question: m.question,
    imageUrl: m.imageUrl,
    category: m.category,
    marketType: m.marketType,
    closesAt: m.closesAt.toISOString(),
    volumeUsdc: m.volumeUsdc.toString(),
    liquidityUsdc: m.liquidityUsdc ? m.liquidityUsdc.toString() : null,
    // Social-engagement counters — surface on the engagement
    // row + pinned-card chips. Server-rendered initial payload
    // matches the /open API shape so SSR + client hydration
    // line up.
    heartCount: m.heartCount,
    replyCount: m.replyCount,
    repostCount: m.repostCount,
    bookmarkCount: m.bookmarkCount,
    shareCount: m.shareCount,
    // Admin-configured: market identifier + per-market reward.
    displayNumber:
      m.marketNumber != null
        ? String(m.marketNumber).padStart(4, "0")
        : null,
    diamondReward:
      m.diamondRewardBase > 0
        ? m.diamondRewardBase
        : Number(m.diamondRewardPerDollar) > 0
          ? Math.round(Number(m.diamondRewardPerDollar) * 25)
          : null,
    outcomes: m.outcomes.map((o) => ({
      id: o.id,
      label: o.label,
      currentPrice: o.currentPrice.toString(),
      sportsTeamName: o.sportsTeamName,
      sportsTeamLogoUrl: o.sportsTeamLogoUrl,
      sportsTeamColorHex: o.sportsTeamColorHex,
    })),
    topTraders,
    recentActivity,
    chartSeries,
    // ── Predictions V3 (parimutuel) passthrough — additive. AMM markets keep
    // engine=AMM and the card renders exactly as before; PARIMUTUEL markets
    // carry live SOL/USDC pools + fees so the card shows real on-chain odds.
    engine: m.engine === "PARIMUTUEL" ? "PARIMUTUEL" : "AMM",
    currency: m.currency ?? null,
    escrowAddress: m.escrowAddress ?? null,
    poolYesRaw: m.poolYesRaw != null ? m.poolYesRaw.toString() : null,
    poolNoRaw: m.poolNoRaw != null ? m.poolNoRaw.toString() : null,
    platformFeeBps: m.platformFeeBps,
    creatorFeeBps: m.creatorFeeBps,
    winningSide: m.winningSide ?? null,
    voided: m.voided,
  };
}
