// DEV-ONLY smoke/review mount of the REAL Sigma Terminal
// (LaunchpadPageLayout) — the exact component /launchpad renders behind
// the auth gate — over the same server queries the real page runs, so
// the cue-card grid swap on the Creator / Pre-Sale / Predictions tabs
// can be reviewed without a session. Hard-404s outside `next dev`.
//
// Both contexts the layout consumes (RightRailOverride, TerminalMode)
// ship safe defaults, and the wallet hooks return not-ready snapshots
// without their providers, so the layout renders read-only here.

import { Suspense } from "react";
import { notFound } from "next/navigation";
import { prisma } from "@/lib/prisma";
import { serializeForCard } from "@/lib/launchpad/serialize";
import { getOpenPredictionMarkets } from "@/lib/predictions/getOpenMarkets";
import {
  LaunchpadPageLayout,
  type LaunchpadTab,
} from "@/components/launchpad/LaunchpadPageLayout";
import { DiamondRewardsProvider } from "@/components/rewards/DiamondRewards";
import {
  withDemoFairLaunches,
  withDemoPresales,
} from "@/lib/launchpad/demoLaunches";
import { withDemoPredictionMarkets } from "@/lib/launchpad/demoPredictions";

export const dynamic = "force-dynamic";

export const metadata = {
  title: "Sigma Terminal — Preview",
};

export default async function TerminalSmokePage({
  searchParams,
}: {
  searchParams: Promise<{ tab?: string }>;
}) {
  if (process.env.NODE_ENV !== "development") notFound();
  const sp = await searchParams;
  const TABS: LaunchpadTab[] = [
    "trending",
    "dex",
    "multidex",
    "creator",
    "presale",
    "predictions",
  ];
  const initialTab: LaunchpadTab = TABS.includes(sp?.tab as LaunchpadTab)
    ? (sp!.tab as LaunchpadTab)
    : "creator";

  // Same queries as src/app/(app)/launchpad/page.tsx.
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
    <DiamondRewardsProvider>
      <div className="min-h-screen bg-ink-900 px-4">
        <Suspense fallback={null}>
          <LaunchpadPageLayout
            // Same DEMO_MODE stand-in the real /launchpad page applies —
            // real rows win, [] with the flag off.
            fairLaunches={withDemoFairLaunches(fairRows.map(serializeForCard))}
            presales={withDemoPresales(presaleRows.map(serializeForCard))}
            predictionMarkets={withDemoPredictionMarkets(predictionMarkets)}
            initialTab={initialTab}
            viewer={null}
          />
        </Suspense>
      </div>
    </DiamondRewardsProvider>
  );
}
