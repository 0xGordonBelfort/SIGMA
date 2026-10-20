// GET /api/prediction-markets/[slug]/activity?limit=20
//
// Recent bet activity for a market — drives the chart's floating
// avatar/stake markers and the comments stream below the chart.
//
// Response per bet:
//   { betId, createdAt, user: { username, avatarUrl }, outcomeLabel,
//     stakeUsdc, priceAtBet, shares }
//
// Sorted by createdAt DESC (newest first). Default limit 20.

import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { fetchSolUsd } from "@/lib/launchpad/solUsdOracle";
import { getDemoMode } from "@/lib/demoModeServer";
import { simBetExclusion } from "@/lib/predictions/getOpenMarkets";

export const dynamic = "force-dynamic";

const DEFAULT_LIMIT = 20;
const MAX_LIMIT = 100;

/** Base units → whole tokens (lamports / USDC 1e6) — mirrors
 *  rawToTokens in predictions/escrow/bets/route.ts. */
function rawToTokens(raw: bigint, currency: string): number {
  return Number(raw) / (currency === "USDC" ? 1e6 : 1e9);
}

interface ActivityRow {
  betId: string;
  createdAt: string;
  user: {
    userId: string;
    username: string;
    avatarUrl: string | null;
  };
  outcomeId: string;
  outcomeLabel: string;
  side: "YES" | "NO";
  stakeUsdc: string;
  priceAtBet: string;
  shares: string;
}

export async function GET(
  req: Request,
  { params }: { params: Promise<{ slug: string }> }
) {
  const { slug } = await params;
  const url = new URL(req.url);
  const limitRaw = Number(url.searchParams.get("limit") ?? DEFAULT_LIMIT);
  const limit = Math.max(
    1,
    Math.min(MAX_LIMIT, Number.isFinite(limitRaw) ? limitRaw : DEFAULT_LIMIT)
  );

  try {
    const market = await prisma.predictionMarket.findUnique({
      where: { slug },
      select: { id: true },
    });
    if (!market) {
      return NextResponse.json(
        { ok: true, activity: [] satisfies ActivityRow[] },
        { status: 200 }
      );
    }

    // The seeded simulator accounts' bets show only with the viewer's demo
    // switch on — the rule /open and /traders/top apply.
    const demo = await getDemoMode();
    const bets = await prisma.predictionBet.findMany({
      where: { marketId: market.id, ...simBetExclusion(demo) },
      orderBy: { createdAt: "desc" },
      take: limit,
      include: {
        user: { select: { id: true, username: true, avatarUrl: true } },
        outcome: { select: { id: true, label: true } },
      },
    });

    // Escrow-mirrored bets store TOKEN COUNTS in stakeUsdc (e.g. 0.05
    // for a 0.05 SOL bet — predictions/escrow/bets fills the non-null
    // AMM columns with stand-ins), so the $-formatted stake must be
    // derived from stakeRaw + currency. SOL converts at the live
    // oracle rate; if the oracle is DOWN the stake is emitted as "—"
    // (both formatUsdc consumers render non-finite values as "—" —
    // the trades route's rule: never invent a rate).
    const needsSolUsd = bets.some(
      (b) => b.depositTxHash !== null && b.currency === "SOL"
    );
    const solUsd = needsSolUsd ? await fetchSolUsd().catch(() => null) : null;
    const stakeUsdOf = (bet: (typeof bets)[number]): string => {
      if (bet.depositTxHash === null) return bet.stakeUsdc.toString();
      if (bet.stakeRaw == null) return "—";
      const tokens = rawToTokens(bet.stakeRaw, bet.currency ?? "SOL");
      if (bet.currency === "USDC") return tokens.toString();
      return solUsd != null ? (tokens * solUsd).toString() : "—";
    };

    const activity: ActivityRow[] = bets.map((b) => ({
      betId: b.id,
      createdAt: b.createdAt.toISOString(),
      user: {
        userId: b.user.id,
        username: b.user.username,
        avatarUrl: b.user.avatarUrl,
      },
      outcomeId: b.outcome.id,
      outcomeLabel: b.outcome.label,
      side: b.outcome.label.toLowerCase() === "yes" ? "YES" : "NO",
      stakeUsdc: stakeUsdOf(b),
      priceAtBet: b.priceAtBet.toString(),
      shares: b.shares.toString(),
    }));

    return NextResponse.json({ ok: true, activity });
  } catch (err) {
    console.warn(
      "[prediction-markets/activity] query failed:",
      err instanceof Error ? err.message : err
    );
    return NextResponse.json({ ok: true, activity: [] });
  }
}
