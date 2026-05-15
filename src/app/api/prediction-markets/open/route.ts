// GET /api/prediction-markets/open
//
// Returns OPEN prediction markets for the in-room Predictions tab.
// Ordered by activity (volume DESC, betCount DESC, recency DESC) to
// match the main /prediction-markets feed.
//
// Decimal fields are stringified at the boundary so the client tab
// doesn't need to pull Prisma's Decimal class into the bundle.

import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import type {
  PredictionMarket,
  PredictionOutcome,
} from "@prisma/client";

export const dynamic = "force-dynamic";

const PAGE_SIZE = 50;

type MarketWithOutcomes = PredictionMarket & {
  outcomes: PredictionOutcome[];
};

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

    const markets = rows.map((m) => ({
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
    }));

    return NextResponse.json({ ok: true, markets });
  } catch (err) {
    console.warn(
      "[prediction-markets/open] query failed:",
      err instanceof Error ? err.message : err
    );
    // The in-room tab treats `markets: []` as the empty state, so a
    // transient DB hiccup degrades gracefully instead of hard-erroring.
    return NextResponse.json({ ok: true, markets: [] });
  }
}
