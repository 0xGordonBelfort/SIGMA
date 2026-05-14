// /prediction-markets — server entry for the cue-card feed.
//
// V1 query: every OPEN market, ordered "most active first"
// (volume DESC, betCount DESC, recency DESC), capped at
// FEED_PAGE_SIZE rows. The client wrapper filters by category tab
// over the loaded set; infinite scroll + per-category endpoints
// land in a follow-up.
//
// `dynamic = "force-dynamic"` matches the feed page — these rows
// change on every bet, so the page should never be statically
// cached at build time.
//
// Decimal handling: Prisma Decimal values serialize awkwardly
// across the server -> client component boundary. We stringify
// each `Decimal` here (its `.toString()` canonical form) so the
// client can parse on render without pulling Prisma's Decimal
// class into the browser bundle.

import { prisma } from "@/lib/prisma";
import { PredictionMarketsFeed } from "@/components/prediction-markets/PredictionMarketsFeed";
import type { PredictionMarketCardData } from "@/components/prediction-markets/PredictionMarketCard";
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
  let markets: PredictionMarketCardData[] = [];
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
    markets = rows.map(toCardData);
  } catch (err) {
    // Brand-new DB / transient DB error — the empty state covers
    // it visually. Log loud so ops can see real failures.
    console.warn(
      "[prediction-markets] feed query failed:",
      err instanceof Error ? err.message : err
    );
  }

  return <PredictionMarketsFeed markets={markets} />;
}

function toCardData(m: MarketWithOutcomes): PredictionMarketCardData {
  return {
    id: m.id,
    slug: m.slug,
    question: m.question,
    imageUrl: m.imageUrl,
    category: m.category,
    closesAt: m.closesAt.toISOString(),
    volumeUsdc: m.volumeUsdc.toString(),
    liquidityUsdc: m.liquidityUsdc ? m.liquidityUsdc.toString() : null,
    // Slice to two for binary v1 — schema supports more, the UI
    // doesn't render them yet.
    outcomes: m.outcomes.slice(0, 2).map((o) => ({
      id: o.id,
      label: o.label,
      currentPrice: o.currentPrice.toString(),
    })),
  };
}
