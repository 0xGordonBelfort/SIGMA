// Trenches quick-trade review — a DEV-ONLY no-auth route (established
// /communities-preview convention). INSPECTION build: mounts the COMPLETE
// REAL Sigma Terminal (LaunchpadPageLayout — wordmark, DEX/Swap/Trenches/
// Creators/Pre-Sales/Predictions nav, search, trending cue rail, DEX
// boost rail, bottom bar) with the Trenches (multidex) tab active, its
// board fed a deterministic 14-token dataset through the layout's
// boardColumnsOverride seam so the CURRENT card design can be evaluated
// in full context. No redesign here. Hard-404s outside `next dev`.
//
// The surrounding tabs get the same server data the real /launchpad page
// queries (fair launches / presales / open markets), so tab-switching
// shows their real content too.

import { notFound } from "next/navigation";
import { prisma } from "@/lib/prisma";
import { ROBINHOOD_NETWORK_FILTER } from "@/lib/launchpad/evmNetwork";
import { serializeForCard } from "@/lib/launchpad/serialize";
import { getOpenPredictionMarkets } from "@/lib/predictions/getOpenMarkets";
import {
  withDemoFairLaunches,
  withDemoPresales,
} from "@/lib/launchpad/demoLaunches";
import { withDemoPredictionMarkets } from "@/lib/launchpad/demoPredictions";
import { DEMO_MODE } from "@/lib/demoMode";
import { TrenchesPreviewClient } from "./TrenchesPreviewClient";

export const dynamic = "force-dynamic";

export const metadata = {
  title: "Trenches — Terminal Preview",
};

export default async function TrenchesPreviewPage() {
  if (process.env.NODE_ENV !== "development") notFound();

  // Same queries as src/app/(app)/launchpad/page.tsx so the non-Trenches
  // tabs render their real content.
  const [fairRows, presaleRows, predictionMarkets] = await Promise.all([
    prisma.tokenLaunch.findMany({
      // Same network filter as the real page: Robinhood rows of the ACTIVE
      // network only (beta and production share the table); Solana untouched.
      // Re-spread into a fresh array: the constant is `as const`, Prisma's OR is mutable.
      where: { kind: "FAIR_LAUNCH", status: { in: ["LIVE", "GRADUATED"] }, OR: [...ROBINHOOD_NETWORK_FILTER.OR] },
      orderBy: [
        { volume24hUsd: { sort: "desc", nulls: "last" } },
        { createdAt: "desc" },
      ],
      take: 100,
    }),
    prisma.tokenLaunch.findMany({
      where: { kind: "PUMP_MAX", status: { in: ["PENDING", "LIVE"] }, OR: [...ROBINHOOD_NETWORK_FILTER.OR] },
      orderBy: { createdAt: "desc" },
      take: 100,
    }),
    getOpenPredictionMarkets(DEMO_MODE),
  ]);

  return (
    <TrenchesPreviewClient
      // The Trenches BOARD is injected by the client (boardColumnsOverride);
      // these props feed the SURROUNDING tabs (Creators / Pre-Sales) and the
      // trending rail, which are empty against the frozen DB. DEMO_MODE
      // stand-in only — real rows win, [] with the flag off.
      fairLaunches={withDemoFairLaunches(fairRows.map(serializeForCard), DEMO_MODE)}
      presales={withDemoPresales(presaleRows.map(serializeForCard), DEMO_MODE)}
      predictionMarkets={withDemoPredictionMarkets(predictionMarkets, DEMO_MODE)}
    />
  );
}
