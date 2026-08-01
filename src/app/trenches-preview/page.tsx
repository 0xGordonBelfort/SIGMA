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
import { serializeForCard } from "@/lib/launchpad/serialize";
import { getOpenPredictionMarkets } from "@/lib/predictions/getOpenMarkets";
import {
  withDemoFairLaunches,
  withDemoPresales,
} from "@/lib/launchpad/demoLaunches";
import { withDemoPredictionMarkets } from "@/lib/launchpad/demoPredictions";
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
      where: { kind: "FAIR_LAUNCH", status: { in: ["LIVE", "GRADUATED"] } },
      orderBy: [
        { volume24hUsd: { sort: "desc", nulls: "last" } },
        { createdAt: "desc" },
      ],
      take: 100,
    }),
    prisma.tokenLaunch.findMany({
      where: { kind: "PUMP_MAX", status: { in: ["PENDING", "LIVE"] } },
      orderBy: { createdAt: "desc" },
      take: 100,
    }),
    getOpenPredictionMarkets(),
  ]);

  return (
    <TrenchesPreviewClient
      // The Trenches BOARD is injected by the client (boardColumnsOverride);
      // these props feed the SURROUNDING tabs (Creators / Pre-Sales) and the
      // trending rail, which are empty against the frozen DB. DEMO_MODE
      // stand-in only — real rows win, [] with the flag off.
      fairLaunches={withDemoFairLaunches(fairRows.map(serializeForCard))}
      presales={withDemoPresales(presaleRows.map(serializeForCard))}
      predictionMarkets={withDemoPredictionMarkets(predictionMarkets)}
    />
  );
}
