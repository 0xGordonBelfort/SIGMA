// GET /api/prediction-markets/traders/top
//
// Platform-wide top traders across every OPEN market — used by the
// /prediction-markets page's right-rail DEFAULT mode. Same shape
// as the per-market leaderboard so the consuming UI can render the
// same row component regardless of scope.
//
// Aggregation per user:
//   - totalStakeUsdc  = sum of stakeUsdc across bets on any OPEN
//                       market (closed markets don't count toward
//                       'today's top traders' — they're history)
//   - displayedSide   = which side they have more aggregate stake on
//                       (across markets — coarse heuristic for a
//                       platform-level row; the per-market row is
//                       the accurate one for individual market reads)
//   - pnlPct          = aggregate unrealized PnL / aggregate stake
//
// Sort: totalStake DESC.
//
// Cap: top 25 (more than we render anywhere today, but cheap to
// compute and lets the UI scroll if it ever wants). The aggregation
// itself reads at most MAX_BETS_FETCH of the newest bets.

import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { getDemoMode } from "@/lib/demoModeServer";
import { simBetExclusion } from "@/lib/predictions/getOpenMarkets";

export const dynamic = "force-dynamic";

const MAX_RESULTS = 25;
// Server-side soft cap on the bet fetch, mirroring /prediction-markets/open's
// MAX_BETS_FETCH. This is a polled right-rail surface and the ledger only
// grows (30 bets/user/hour plus the admin simulator), so an uncapped findMany
// would stream the whole table into the heap on every request. Newest bets
// win the cut — "today's top traders" is a recency read, not an all-time one.
const MAX_BETS_FETCH = 5_000;

interface TopTraderResponse {
  userId: string;
  username: string;
  displayName: string | null;
  avatarUrl: string | null;
  side: "YES" | "NO";
  stakeUsdc: string;
  pnlUsdc: string;
  pnlPct: number;
  betCount: number;
  marketCount: number;
}

export async function GET() {
  try {
    const demo = await getDemoMode();
    const bets = await prisma.predictionBet.findMany({
      // PAPER rows only: the consuming UI hard-labels this list
      // "Paper P&L" (play money, no funds move), and the escrow
      // bets mirror writes REAL on-chain stakes into PredictionBet
      // (with stakeUsdc holding raw token counts, not dollars).
      // Scoping to escrowAddress:null markets keeps the label true
      // and keeps token-denominated stakes out of $ aggregation.
      where: {
        market: { status: "OPEN", escrowAddress: null },
        // The seeded simulator accounts rank only with the viewer's demo
        // switch on.
        ...simBetExclusion(demo),
      },
      include: {
        user: {
          select: {
            id: true,
            username: true,
            displayName: true,
            avatarUrl: true,
          },
        },
        outcome: { select: { label: true, currentPrice: true } },
      },
      orderBy: { createdAt: "desc" },
      take: MAX_BETS_FETCH,
    });

    type Entry = {
      user: {
        id: string;
        username: string;
        displayName: string | null;
        avatarUrl: string | null;
      };
      totalStake: number;
      yesStake: number;
      noStake: number;
      pnl: number;
      betCount: number;
      markets: Set<string>;
    };

    const byUser = new Map<string, Entry>();
    for (const bet of bets) {
      let entry = byUser.get(bet.userId);
      if (!entry) {
        entry = {
          user: bet.user,
          totalStake: 0,
          yesStake: 0,
          noStake: 0,
          pnl: 0,
          betCount: 0,
          markets: new Set<string>(),
        };
        byUser.set(bet.userId, entry);
      }
      const stake = Number(bet.stakeUsdc);
      entry.totalStake += stake;
      entry.betCount += 1;
      entry.markets.add(bet.marketId);
      if (bet.outcome.label.toLowerCase() === "yes") {
        entry.yesStake += stake;
      } else {
        entry.noStake += stake;
      }
      const currentPrice = Number(bet.outcome.currentPrice);
      const priceAtBet = Number(bet.priceAtBet);
      const shares = Number(bet.shares);
      if (
        Number.isFinite(currentPrice) &&
        Number.isFinite(priceAtBet) &&
        Number.isFinite(shares)
      ) {
        entry.pnl += shares * (currentPrice - priceAtBet);
      }
    }

    const ranked = [...byUser.values()]
      .sort((a, b) => b.totalStake - a.totalStake)
      .slice(0, MAX_RESULTS);

    const traders: TopTraderResponse[] = ranked.map((e) => {
      const side: "YES" | "NO" = e.yesStake >= e.noStake ? "YES" : "NO";
      const pnlPct =
        e.totalStake > 0 ? (e.pnl / e.totalStake) * 100 : 0;
      return {
        userId: e.user.id,
        username: e.user.username,
        displayName: e.user.displayName,
        avatarUrl: e.user.avatarUrl,
        side,
        stakeUsdc: e.totalStake.toFixed(2),
        pnlUsdc: e.pnl.toFixed(2),
        pnlPct: Number(pnlPct.toFixed(2)),
        betCount: e.betCount,
        marketCount: e.markets.size,
      };
    });

    return NextResponse.json({ ok: true, traders });
  } catch (err) {
    console.warn(
      "[prediction-markets/traders/top] query failed:",
      err instanceof Error ? err.message : err
    );
    return NextResponse.json({ ok: true, traders: [] });
  }
}
