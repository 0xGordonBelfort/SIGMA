// GET /api/prediction-markets/open
//
// Returns OPEN prediction markets for the in-room Predictions tab
// AND the /prediction-markets page's middle column. Each row now
// bundles a compact activity preview + leaderboard preview so cue
// cards render dense Polymarket-style chrome without a per-card
// fetch fan-out.
//
// Implementation:
//   1. Fetch all OPEN markets (capped at PAGE_SIZE).
//   2. Fetch all bets for those markets in one query (we cap at
//      MAX_BETS_PER_MARKET * marketCount records — large but
//      bounded; in practice the simulator + organic activity
//      stay well under this).
//   3. Aggregate in memory per market for:
//        - topTraders[2]   — by sum(stakeUsdc) DESC
//        - recentActivity[3] — by createdAt DESC
//
// Decimal fields are stringified at the boundary so the consuming
// client doesn't need to pull Prisma's Decimal class into the
// browser bundle.

import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import type {
  PredictionMarket,
  PredictionOutcome,
} from "@prisma/client";

export const dynamic = "force-dynamic";

const PAGE_SIZE = 50;
const MAX_TOP_TRADERS = 2;
const MAX_RECENT_ACTIVITY = 3;
// Server-side soft cap on the bet fetch. A 50-market feed with
// ~100 bets each = 5K rows × ~16 columns × small types = ~few
// hundred KB. Cheap enough for the page load.
const MAX_BETS_FETCH = 5_000;
// Per-market snapshot cap for the card-level sparkline. Card is
// only ~1000px wide at viewBox scale; ~32 points produces a smooth
// curve at that resolution. Newest snapshots win on tie-break.
const MAX_SNAPSHOTS_PER_MARKET = 32;

type MarketWithOutcomes = PredictionMarket & {
  outcomes: PredictionOutcome[];
};

interface TraderPreview {
  username: string;
  avatarUrl: string | null;
  side: "YES" | "NO";
  stakeUsdc: string;
  pnlPct: number;
}

interface ActivityPreview {
  username: string;
  avatarUrl: string | null;
  side: "YES" | "NO";
  stakeUsdc: string;
  createdAt: string;
}

interface CardChartPoint {
  /** ISO timestamp of the snapshot. */
  t: string;
  /** Price 0..1 as a decimal string. */
  price: string;
}

export async function GET() {
  try {
    const rows = (await prisma.predictionMarket.findMany({
      where: { status: "OPEN" },
      orderBy: [
        { volumeUsdc: "desc" },
        { betCount: "desc" },
        { createdAt: "desc" },
      ],
      take: PAGE_SIZE,
      include: {
        outcomes: { orderBy: { order: "asc" } },
      },
    })) as MarketWithOutcomes[];

    // One query for the bets across all returned markets. We
    // include user + outcome for the side/avatar lookups in the
    // aggregation step. Cap is purely defensive — the simulator
    // can run for hours and stay well under it.
    const marketIds = rows.map((m) => m.id);
    const bets = marketIds.length
      ? await prisma.predictionBet.findMany({
          where: { marketId: { in: marketIds } },
          include: {
            user: {
              select: { username: true, avatarUrl: true },
            },
            outcome: {
              select: {
                id: true,
                label: true,
                currentPrice: true,
              },
            },
          },
          orderBy: { createdAt: "desc" },
          take: MAX_BETS_FETCH,
        })
      : [];

    // Group bets by marketId so we can compute topTraders +
    // recentActivity per market in one pass.
    const betsByMarket = new Map<string, typeof bets>();
    for (const b of bets) {
      let arr = betsByMarket.get(b.marketId);
      if (!arr) {
        arr = [];
        betsByMarket.set(b.marketId, arr);
      }
      arr.push(b);
    }

    // Per-market snapshot series — scoped to the FIRST outcome of
    // each market (binary YES, multi-outcome leader, etc.). One
    // bulk fetch + in-memory group-and-limit; bounded by
    // MAX_SNAPSHOTS_PER_MARKET × marketCount.
    const firstOutcomeIds = rows
      .map((m) => m.outcomes[0]?.id)
      .filter((id): id is string => Boolean(id));
    const snapshots = firstOutcomeIds.length
      ? await prisma.predictionPriceSnapshot.findMany({
          where: { outcomeId: { in: firstOutcomeIds } },
          orderBy: { capturedAt: "desc" },
          select: {
            marketId: true,
            price: true,
            capturedAt: true,
          },
          // Defensive cap — at MAX × marketCount we already have
          // more than enough for a smooth sparkline.
          take: MAX_SNAPSHOTS_PER_MARKET * rows.length,
        })
      : [];
    const seriesByMarket = new Map<string, CardChartPoint[]>();
    for (const s of snapshots) {
      let arr = seriesByMarket.get(s.marketId);
      if (!arr) {
        arr = [];
        seriesByMarket.set(s.marketId, arr);
      }
      // Skip if we've already collected the per-market cap. The
      // outer query returned newest-first, so we keep the freshest
      // N points; chart consumer reverses to render oldest→newest.
      if (arr.length < MAX_SNAPSHOTS_PER_MARKET) {
        arr.push({
          t: s.capturedAt.toISOString(),
          price: s.price.toString(),
        });
      }
    }
    // Flip each market's series to chronological order so the chart
    // path renders left-to-right.
    for (const arr of seriesByMarket.values()) {
      arr.reverse();
    }

    const markets = rows.map((m) => {
      const marketBets = betsByMarket.get(m.id) ?? [];
      const { topTraders, recentActivity } = buildPreviews(marketBets);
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
        outcomes: m.outcomes.map((o) => ({
          id: o.id,
          label: o.label,
          currentPrice: o.currentPrice.toString(),
          sportsTeamName: o.sportsTeamName,
          sportsTeamLogoUrl: o.sportsTeamLogoUrl,
          sportsTeamColorHex: o.sportsTeamColorHex,
        })),
        // NEW — drives the cue card's density additions.
        topTraders,
        recentActivity,
        // Chart series for the card's mini sparkline. Scoped to the
        // first outcome's price history; activity markers reposition
        // to real (timestamp, priceAtBet) coordinates against this.
        chartSeries: seriesByMarket.get(m.id) ?? [],
      };
    });

    return NextResponse.json({ ok: true, markets });
  } catch (err) {
    console.warn(
      "[prediction-markets/open] query failed:",
      err instanceof Error ? err.message : err
    );
    return NextResponse.json({ ok: true, markets: [] });
  }
}

/** Two compact previews — top traders by total stake, and the
 *  N most recent bets. Single pass over the per-market bet array,
 *  in-memory aggregation. */
function buildPreviews(bets: Array<{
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
}>): {
  topTraders: TraderPreview[];
  recentActivity: ActivityPreview[];
} {
  // Top traders — group by userId, sum stake, compute PnL.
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
  const topTraders: TraderPreview[] = [...byUser.values()]
    .sort((a, b) => b.totalStake - a.totalStake)
    .slice(0, MAX_TOP_TRADERS)
    .map((e) => ({
      username: e.username,
      avatarUrl: e.avatarUrl,
      side: e.yesStake >= e.noStake ? "YES" : "NO",
      stakeUsdc: e.totalStake.toFixed(2),
      pnlPct: e.totalStake > 0
        ? Number(((e.pnl / e.totalStake) * 100).toFixed(1))
        : 0,
    }));

  // Recent activity — already sorted by createdAt DESC from the
  // outer query, so slice the first N.
  const recentActivity: ActivityPreview[] = bets
    .slice(0, MAX_RECENT_ACTIVITY)
    .map((b) => ({
      username: b.user.username,
      avatarUrl: b.user.avatarUrl,
      side: b.outcome.label.toLowerCase() === "yes" ? "YES" : "NO",
      stakeUsdc: b.stakeUsdc.toString(),
      createdAt: b.createdAt.toISOString(),
    }));

  return { topTraders, recentActivity };
}
