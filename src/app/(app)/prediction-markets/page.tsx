// /prediction-markets — server entry for the prediction-markets
// page. Loads the OPEN market set and hands it off to the
// PredictionMarketsPageLayout client component, which owns the
// 3-column UX (LeftSidebar from AppShell | middle cue-card stack |
// right rail registered via the AppShell override context).
//
// `dynamic = "force-dynamic"` matches the feed page — these rows
// change on every bet, so the page should never be statically
// cached at build time.
//
// Decimal handling: Prisma Decimal values serialize awkwardly
// across the server -> client component boundary. We stringify
// each `Decimal` here so the client can parse on render without
// pulling Prisma's Decimal class into the browser bundle.

import { prisma } from "@/lib/prisma";
import { PredictionMarketsPageLayout } from "@/components/prediction-markets/PredictionMarketsPageLayout";
import type { LivePredictionCardData } from "@/components/prediction-markets/LivePredictionCard";
import { getCurrentUser } from "@/lib/auth";
import { isAdminUser } from "@/lib/admin";
import type {
  PredictionMarket,
  PredictionOutcome,
} from "@prisma/client";

export const dynamic = "force-dynamic";

export const metadata = {
  title: "Prediction Markets · Sigma",
};

const FEED_PAGE_SIZE = 50;

type MarketWithOutcomes = PredictionMarket & {
  outcomes: PredictionOutcome[];
};

export default async function PredictionMarketsPage() {
  const me = await getCurrentUser();
  const isAdmin = isAdminUser(me);
  let markets: LivePredictionCardData[] = [];
  try {
    const rows = (await prisma.predictionMarket.findMany({
      where: { status: "OPEN" },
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
          where: { marketId: { in: marketIds } },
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

  return (
    <PredictionMarketsPageLayout markets={markets} isAdmin={isAdmin} />
  );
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
  };
}
