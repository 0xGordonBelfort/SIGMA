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

export const dynamic = "force-dynamic";

const DEFAULT_LIMIT = 20;
const MAX_LIMIT = 100;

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

    const bets = await prisma.predictionBet.findMany({
      where: { marketId: market.id },
      orderBy: { createdAt: "desc" },
      take: limit,
      include: {
        user: { select: { id: true, username: true, avatarUrl: true } },
        outcome: { select: { id: true, label: true } },
      },
    });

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
      stakeUsdc: b.stakeUsdc.toString(),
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
