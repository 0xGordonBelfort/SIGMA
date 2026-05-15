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
    markets = rows.map(toCardData);
  } catch (err) {
    // Brand-new DB / transient DB error — the empty state covers
    // it visually. Log loud so ops can see real failures.
    console.warn(
      "[prediction-markets] feed query failed:",
      err instanceof Error ? err.message : err
    );
  }

  return (
    <PredictionMarketsPageLayout markets={markets} isAdmin={isAdmin} />
  );
}

function toCardData(m: MarketWithOutcomes): LivePredictionCardData {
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
    // Pass through all outcomes — MULTI_OUTCOME markets need them
    // all; the card's BINARY path will slice to two on its own.
    outcomes: m.outcomes.map((o) => ({
      id: o.id,
      label: o.label,
      currentPrice: o.currentPrice.toString(),
      sportsTeamName: o.sportsTeamName,
      sportsTeamLogoUrl: o.sportsTeamLogoUrl,
      sportsTeamColorHex: o.sportsTeamColorHex,
    })),
  };
}
