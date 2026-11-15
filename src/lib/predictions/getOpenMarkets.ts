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
  Prisma,
  PredictionMarket,
  PredictionOutcome,
} from "@prisma/client";
import { resolveThesisTokens } from "@/lib/thesisMarkets/list";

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
  /** The poster — the card's creator row (a thesis market's poster is the
   *  whole point of the card). */
  createdBy?: { username: string; displayName: string | null; avatarUrl: string | null } | null;
};

export async function getOpenPredictionMarkets(
  demo: boolean
): Promise<LivePredictionCardData[]> {
  return loadMarketCards(
    {
      // A thesis market (tokenMint set, beta item 26) is unmoderated and
      // belongs to its token's surfaces — never the site-wide feed.
      // Past its close a market is no longer bettable (placePaperBet answers
      // MARKET_PAST_CLOSE) — nothing flips it to CLOSED, so the feed drops it
      // by time. An escrow market stays listed past close: its card carries
      // the resolve / claim state for real money.
      where: { status: "OPEN", tokenMint: null, ...stillOpen(new Date()) },
      orderBy: [
        { volumeUsdc: "desc" },
        { betCount: "desc" },
        { createdAt: "desc" },
      ],
      take: FEED_PAGE_SIZE,
    },
    demo
  );
}

/** THESIS MARKETS (founder correction 2026-10-23: "reuse that same card and
 *  flow — rebrand, don't rebuild"): the OPEN paper markets about one token
 *  (`mint`) or every token, in the SAME card shape the prediction feed
 *  serves, with `thesis` set so the card's chrome names the token. Biggest
 *  pool first, newest next. */
export async function getThesisMarketCards(opts: {
  mint?: string;
  demo: boolean;
  limit?: number;
}): Promise<LivePredictionCardData[]> {
  const take = Math.min(THESIS_MAX_LIMIT, Math.max(1, opts.limit ?? THESIS_DEFAULT_LIMIT));
  return loadMarketCards(
    {
      where: {
        status: "OPEN",
        engine: "AMM",
        escrowAddress: null,
        tokenMint: opts.mint ? opts.mint : { not: null },
        // A thesis market past its close takes no bets (MARKET_PAST_CLOSE)
        // and is never resolved by design, so it leaves the board at close
        // rather than sitting on it forever with dead Bet buttons.
        closesAt: { gt: new Date() },
      },
      orderBy: [{ volumeUsdc: "desc" }, { createdAt: "desc" }],
      take,
    },
    opts.demo
  );
}

/** The feed's "still bettable" fragment: a paper market past closesAt is
 *  over (nothing flips it to CLOSED); an escrow market stays, since its card
 *  carries the on-chain resolve / claim state. Shared with /open. */
export function stillOpen(now: Date): Prisma.PredictionMarketWhereInput {
  return { OR: [{ closesAt: { gt: now } }, { escrowAddress: { not: null } }] };
}

/** ONE market's card by id or slug — the deep-link target. The share links,
 *  profile callouts and the feed/dock Bet buttons all name a market that may
 *  not be on the thesis board (a site-wide market, or one past close), so the
 *  board loads it on demand instead of landing on a list without it. Any
 *  moderated market (never SUGGESTED / REJECTED). Null when there is none. */
export async function getMarketCardByRef(
  ref: string,
  demo: boolean
): Promise<LivePredictionCardData | null> {
  if (!ref || ref.length > 200) return null;
  const cards = await loadMarketCards(
    {
      where: {
        OR: [{ id: ref }, { slug: ref }],
        status: { notIn: ["SUGGESTED", "REJECTED"] },
      },
      orderBy: [{ createdAt: "desc" }],
      take: 1,
    },
    demo
  );
  return cards[0] ?? null;
}

const THESIS_DEFAULT_LIMIT = 20;
const THESIS_MAX_LIMIT = 50;

async function loadMarketCards(
  query: {
    where: Prisma.PredictionMarketWhereInput;
    orderBy: Prisma.PredictionMarketOrderByWithRelationInput[];
    take: number;
  },
  demo: boolean
): Promise<LivePredictionCardData[]> {
  let markets: LivePredictionCardData[] = [];
  try {
    const rows = (await prisma.predictionMarket.findMany({
      ...query,
      include: {
        outcomes: { orderBy: { order: "asc" } },
        createdBy: { select: { username: true, displayName: true, avatarUrl: true } },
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

    // The token each THESIS market is about — one batched read, so the
    // card's chrome can say "Thesis · $TICKER".
    const tokens = await resolveThesisTokens(
      rows.map((m) => m.tokenMint).filter((m): m is string => !!m)
    );
    markets = rows.map((m) =>
      toCardData(
        m,
        betsByMarket.get(m.id) ?? [],
        m.outcomes.map((o) => ({
          outcomeId: o.id,
          label: o.label,
          order: o.order,
          points: seriesByOutcome.get(o.id) ?? [],
        })),
        m.tokenMint
          ? { tokenMint: m.tokenMint, ticker: tokens.get(m.tokenMint)?.ticker ?? null, sigma: tokens.get(m.tokenMint)?.sigma ?? false }
          : null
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
  }>,
  thesis: { tokenMint: string; ticker: string | null; sigma: boolean } | null = null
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
    thesis,
    createdBy: m.createdBy ?? null,
    createdAt: m.createdAt.toISOString(),
  };
}
