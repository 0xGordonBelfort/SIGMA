// GET /api/prediction-markets/[slug]/traders
//
// Returns ranked traders for a single market, aggregated across all
// of their bets on that market. Used by the page's DETAIL-mode right
// rail leaderboard, the future detail-modal full-leaderboard view,
// and any trader-deep-link surface that wants per-market breakdowns.
//
// Aggregation per user:
//   - totalStakeUsdc  = sum of stakeUsdc across all their bets
//   - sideStakes      = {yes, no} stake totals (or unknown if multi-
//                       outcome — flagged in code)
//   - displayedSide   = whichever side they have more stake on (ties
//                       break to YES)
//   - pnlUsdc         = sum over bets of `shares * (currentPrice -
//                       priceAtBet)`. Reflects "what would I get if I
//                       sold now" — accurate without snapshot history.
//   - pnlPct          = pnlUsdc / totalStakeUsdc, as a percentage
//
// Sort: totalStakeUsdc DESC, then bet count DESC, then createdAt of
// their first bet ASC (earlier entrants surface first on tie).
//
// Soft-fails to `traders: []` on transient DB error so the consuming
// UI degrades to its empty/skeleton state rather than 500ing.

import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { fetchSolUsd } from "@/lib/launchpad/solUsdOracle";

export const dynamic = "force-dynamic";

/** Base units → whole tokens (lamports / USDC 1e6) — mirrors
 *  rawToTokens in predictions/escrow/bets/route.ts. */
function rawToTokens(raw: bigint, currency: string): number {
  return Number(raw) / (currency === "USDC" ? 1e6 : 1e9);
}

const MAX_TRADERS_PER_REQUEST = 50;

interface TraderRowResponse {
  userId: string;
  username: string;
  displayName: string | null;
  avatarUrl: string | null;
  side: "YES" | "NO";
  stakeUsdc: string;
  pnlUsdc: string;
  pnlPct: number;
  betCount: number;
}

export async function GET(
  _req: Request,
  { params }: { params: Promise<{ slug: string }> }
) {
  const { slug } = await params;
  try {
    const market = await prisma.predictionMarket.findUnique({
      where: { slug },
      select: { id: true },
    });
    if (!market) {
      return NextResponse.json(
        { ok: true, traders: [] satisfies TraderRowResponse[] },
        { status: 200 }
      );
    }

    const bets = await prisma.predictionBet.findMany({
      where: { marketId: market.id },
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
      firstAt: number;
    };

    // Escrow-mirrored bets store TOKEN COUNTS in stakeUsdc (e.g. 0.05
    // for a 0.05 SOL bet — predictions/escrow/bets fills the non-null
    // AMM columns with stand-ins), so a $-denominated aggregation must
    // convert through stakeRaw + currency instead. SOL converts at the
    // live oracle rate; if the oracle is DOWN those bets are EXCLUDED
    // (the trades route's rule: render nothing rather than a stale or
    // invented rate) instead of mixing token counts into dollars.
    const needsSolUsd = bets.some(
      (b) => b.depositTxHash !== null && b.currency === "SOL"
    );
    const solUsd = needsSolUsd ? await fetchSolUsd().catch(() => null) : null;
    const stakeUsdOf = (bet: (typeof bets)[number]): number | null => {
      if (bet.depositTxHash === null) return Number(bet.stakeUsdc);
      if (bet.stakeRaw == null) return null;
      const tokens = rawToTokens(bet.stakeRaw, bet.currency ?? "SOL");
      if (bet.currency === "USDC") return tokens;
      return solUsd != null ? tokens * solUsd : null;
    };

    const byUser = new Map<string, Entry>();
    for (const bet of bets) {
      const stake = stakeUsdOf(bet);
      if (stake === null) continue;
      let entry = byUser.get(bet.userId);
      if (!entry) {
        entry = {
          user: bet.user,
          totalStake: 0,
          yesStake: 0,
          noStake: 0,
          pnl: 0,
          betCount: 0,
          firstAt: bet.createdAt.getTime(),
        };
        byUser.set(bet.userId, entry);
      }
      entry.totalStake += stake;
      entry.betCount += 1;
      entry.firstAt = Math.min(entry.firstAt, bet.createdAt.getTime());
      if (bet.outcome.label.toLowerCase() === "yes") {
        entry.yesStake += stake;
      } else {
        entry.noStake += stake;
      }
      // Unrealized PnL: shares * (currentPrice - priceAtBet).
      // For losing bets this goes negative; for winning bets positive.
      // Accurate "what would I get right now" without needing snapshot
      // history — that's a different metric (peak-PnL) for later.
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

    const ranked = [...byUser.values()].sort((a, b) => {
      if (b.totalStake !== a.totalStake) return b.totalStake - a.totalStake;
      if (b.betCount !== a.betCount) return b.betCount - a.betCount;
      return a.firstAt - b.firstAt;
    });

    const traders: TraderRowResponse[] = ranked
      .slice(0, MAX_TRADERS_PER_REQUEST)
      .map((e) => {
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
        };
      });

    return NextResponse.json({ ok: true, traders });
  } catch (err) {
    console.warn(
      "[prediction-markets/traders] query failed:",
      err instanceof Error ? err.message : err
    );
    return NextResponse.json({ ok: true, traders: [] });
  }
}
