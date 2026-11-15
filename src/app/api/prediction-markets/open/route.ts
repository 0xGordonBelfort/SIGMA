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
//
// Demo switch: the three page call sites (launchpad, token-pages-preview
// terminal, trenches-preview) already wrap their server-side rows in
// withDemoPredictionMarkets(). This route is the FETCH-side twin of
// those pages — the For You dock's Predictions module, the in-room
// Predictions tab and the /prediction-markets middle column all read
// it — so it applies the SAME helper to the SAME fixture cohort. Real
// rows always win: the helper only substitutes when the live query
// came back empty, and it returns [] outright when the viewer's demo
// switch is off, leaving this response byte-identical to before.

import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { withDemoPredictionMarkets } from "@/lib/launchpad/demoPredictions";
import { getDemoMode } from "@/lib/demoModeServer";
import { simBetExclusion, stillOpen } from "@/lib/predictions/getOpenMarkets";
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
  createdBy: {
    username: string;
    displayName: string | null;
    avatarUrl: string | null;
  } | null;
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
    const demo = await getDemoMode();
    const rows = (await prisma.predictionMarket.findMany({
      // A thesis market (tokenMint set, beta item 26) is unmoderated and
      // belongs to its token page — never the site-wide feed.
      // Past close a paper market takes no bets and nothing flips it to
      // CLOSED, so it leaves the feed by time (stillOpen keeps escrow ones).
      where: { status: "OPEN", tokenMint: null, ...stillOpen(new Date()) },
      orderBy: [
        { volumeUsdc: "desc" },
        { betCount: "desc" },
        { createdAt: "desc" },
      ],
      take: PAGE_SIZE,
      include: {
        outcomes: { orderBy: { order: "asc" } },
        // Real market author — the cue cards were inventing demo
        // creator identities because this feed carried none.
        createdBy: {
          select: { username: true, displayName: true, avatarUrl: true },
        },
      },
    })) as MarketWithOutcomes[];

    // One query for the bets across all returned markets. We
    // include user + outcome for the side/avatar lookups in the
    // aggregation step. Cap is purely defensive — the simulator
    // can run for hours and stay well under it.
    // Previews are PAPER-only: escrow markets' mirrored bets store
    // raw token counts (lamports-scale SOL/USDC) in stakeUsdc, so
    // aggregating them here would render token counts as dollars in
    // the topTraders / recentActivity strips. Escrow cards simply
    // show empty previews until a currency-aware preview exists.
    const marketIds = rows
      .filter((m) => m.escrowAddress == null)
      .map((m) => m.id);
    const bets = marketIds.length
      ? await prisma.predictionBet.findMany({
          where: {
            marketId: { in: marketIds },
            // The seeded simulator accounts' bets reach the topTraders /
            // recentActivity previews only with the viewer's demo switch on.
            ...simBetExclusion(demo),
          },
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

    // Per-outcome snapshot series. We collect ALL outcomes'
    // snapshots — multi-outcome cards render up to OUTCOME_COLORS
    // lines (6 by default); other types render only the first
    // outcome's series. Bundling per outcome keeps the payload
    // bounded (cap × outcomes × markets) and lets the consumer
    // choose how many lines to draw.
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
          take: MAX_SNAPSHOTS_PER_MARKET * allOutcomeIds.length,
        })
      : [];
    // Group snapshots by outcome, capping each list to keep the
    // payload tight.
    const seriesByOutcome = new Map<string, CardChartPoint[]>();
    for (const s of snapshots) {
      let arr = seriesByOutcome.get(s.outcomeId);
      if (!arr) {
        arr = [];
        seriesByOutcome.set(s.outcomeId, arr);
      }
      if (arr.length < MAX_SNAPSHOTS_PER_MARKET) {
        arr.push({
          t: s.capturedAt.toISOString(),
          price: s.price.toString(),
        });
      }
    }
    // Flip each outcome's series to chronological order so chart
    // paths render left-to-right.
    for (const arr of seriesByOutcome.values()) {
      arr.reverse();
    }

    const markets = rows.map((m) => {
      const marketBets = betsByMarket.get(m.id) ?? [];
      const { topTraders, recentActivity } = buildPreviews(marketBets);
      return {
        id: m.id,
        slug: m.slug,
        question: m.question,
        // The author's thesis (PredictionMarket.description) — read back for
        // the first time so creator-audit surfaces can peek it; null when the
        // market was created without one.
        description: m.description ?? null,
        imageUrl: m.imageUrl,
        category: m.category,
        marketType: m.marketType,
        createdAt: m.createdAt.toISOString(),
        createdBy: m.createdBy
          ? {
              username: m.createdBy.username,
              displayName: m.createdBy.displayName,
              avatarUrl: m.createdBy.avatarUrl,
            }
          : null,
        closesAt: m.closesAt.toISOString(),
        volumeUsdc: m.volumeUsdc.toString(),
        liquidityUsdc: m.liquidityUsdc ? m.liquidityUsdc.toString() : null,
        // Social-engagement counters — drive the engagement row
        // below Bet Yes/No + the pinned-card chips. Incremented
        // by the /[slug]/engagement endpoint inside a Prisma tx.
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
        diamondReward: null,
        // ↑ NOT the admin's diamondRewardBase / diamondRewardPerDollar: no bet
        // path credits them (placePaperBet and the escrow mirror write no
        // diamonds), so serialising them advertised "+N ◆ for betting" that
        // was never paid. Whether paper bets mint diamonds is the founder's
        // call (paper stakes are free, so a per-dollar rate is farmable);
        // until it is wired the chip stays dark.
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
        // Chart series array, one entry per outcome. Multi-outcome
        // cards render all entries (up to palette length) as
        // color-coded lines; other types use only the first
        // entry. Empty when the market has no snapshots yet.
        chartSeries: m.outcomes.map((o) => ({
          outcomeId: o.id,
          label: o.label,
          order: o.order,
          points: seriesByOutcome.get(o.id) ?? [],
        })),
        // ── Engine passthrough — mirrors getOpenPredictionMarkets()
        // so clients fetching cards from this route can key the
        // paper-vs-on-chain presentation off isPaperMarket()
        // (escrowAddress) instead of guessing. Without these fields
        // a future escrow-backed row would render mislabeled as
        // paper on /open consumers (live-room tabs, presale drawer).
        // `as const` keeps the literal union instead of widening to
        // `string` — this object literal has no contextual type, and the
        // widened form isn't assignable to LivePredictionCardData.engine.
        engine: (m.engine === "PARIMUTUEL" ? "PARIMUTUEL" : "AMM") as
          | "AMM"
          | "PARIMUTUEL",
        currency: m.currency ?? null,
        escrowAddress: m.escrowAddress ?? null,
        poolYesRaw: m.poolYesRaw != null ? m.poolYesRaw.toString() : null,
        poolNoRaw: m.poolNoRaw != null ? m.poolNoRaw.toString() : null,
        platformFeeBps: m.platformFeeBps,
        creatorFeeBps: m.creatorFeeBps,
        winningSide: m.winningSide ?? null,
        voided: m.voided,
      };
    });

    // Real rows win outright; the fixture cohort only fills a genuinely
    // empty feed, and only with the viewer's demo switch on.
    return NextResponse.json({
      ok: true,
      markets: withDemoPredictionMarkets(markets, demo),
    });
  } catch (err) {
    console.warn(
      "[prediction-markets/open] query failed:",
      err instanceof Error ? err.message : err
    );
    // A failed query is NOT an empty feed. Returning ok:true + the demo
    // fallback here made a database outage indistinguishable from "no
    // open markets" for every consumer, and under DEMO_MODE it painted
    // the fixture cohort over the outage — real-looking cards nobody can
    // bet on. Every caller (dock Predictions module, in-room Predictions
    // tab, presale drawer) already throws on !res.ok, so a real status
    // is what gives them their error state back. `markets: []` keeps the
    // body shape stable for anything that reads it without checking.
    return NextResponse.json(
      {
        ok: false,
        error: "Failed to load open thesis markets",
        markets: [],
      },
      { status: 503 }
    );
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
