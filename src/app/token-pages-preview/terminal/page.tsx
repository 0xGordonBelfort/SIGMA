// DEV-ONLY smoke/review mount of the REAL Sigma Terminal
// (LaunchpadPageLayout) — the exact component /launchpad renders behind
// the auth gate — over the same server queries the real page runs, so
// the Pre-Sale / Predictions cue-card grids and the Creators tab (the
// communities hub since 2026-11-23) can be reviewed without a session.
// Hard-404s outside `next dev`.
//
// Both contexts the layout consumes (RightRailOverride, TerminalMode)
// ship safe defaults, and the wallet hooks return not-ready snapshots
// without their providers, so the layout renders read-only here.

import { Suspense } from "react";
import { notFound } from "next/navigation";
import { prisma } from "@/lib/prisma";
import { ROBINHOOD_NETWORK_FILTER } from "@/lib/launchpad/evmNetwork";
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
import { DEMO_MODE } from "@/lib/demoMode";
import { loadCreatorsHub } from "@/lib/communities/creatorsHub";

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
    "thesis",
  ];
  const initialTab: LaunchpadTab = TABS.includes(sp?.tab as LaunchpadTab)
    ? (sp!.tab as LaunchpadTab)
    : "creator";

  // Same queries as src/app/(app)/launchpad/page.tsx.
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
    <DiamondRewardsProvider>
      <div className="min-h-screen bg-ink-900 px-4">
        <Suspense fallback={null}>
          <LaunchpadPageLayout
            // Same demo stand-in the real /launchpad page applies (there on
            // the viewer's switch; here, a preview route, on the build flag) —
            // real rows win, [] with the flag off.
            fairLaunches={withDemoFairLaunches(fairRows.map(serializeForCard), DEMO_MODE)}
            presales={withDemoPresales(presaleRows.map(serializeForCard), DEMO_MODE)}
            thesisMarkets={withDemoPredictionMarkets(predictionMarkets, DEMO_MODE)}
            initialTab={initialTab}
            viewer={null}
            // Same loader, same rule as the real page: only a Creators
            // request reads the directory (a click onto the tab reads it
            // through the hub's route instead — useCreatorsHub).
            creatorsHub={
              initialTab === "creator" ? await loadCreatorsHub(DEMO_MODE) : null
            }
          />
        </Suspense>
      </div>
    </DiamondRewardsProvider>
  );
}
