// /launchpad — server entry for the unified Sigma Launchpad. Hosts
// BOTH Fair Launch and Sigma Presale under one destination, toggled
// via a tab bar in the page chrome. The standalone /presale route
// is gone — bookmarks redirect here via /presale → /launchpad?tab=
// presale.
//
// Server-side responsibilities:
//   1. Query both data sets in parallel (kind=FAIR_LAUNCH live/
//      graduated; kind=PUMP_MAX pending/live).
//   2. Read ?tab= from searchParams; default to "fair".
//   3. Hand both arrays + initialTab to the client layout. The
//      client owns subsequent tab state + URL updates via
//      router.replace().
//
// Reads from Prisma. When both queries return empty AND
// LAUNCHPAD_FALLBACK_FAKE=1 is set, falls back to the fake datasets
// so design preview environments still render cards.

import { prisma } from "@/lib/prisma";
import { serializeForCard } from "@/lib/launchpad/serialize";
import {
  LaunchpadPageLayout,
  type LaunchpadTab,
} from "@/components/launchpad/LaunchpadPageLayout";
import {
  activePresales,
  liveFairLaunches,
} from "@/components/launchpad/fakeLaunches";

export const metadata = {
  title: "Launchpad · Sigma",
};

export const dynamic = "force-dynamic";

export default async function LaunchpadPage({
  searchParams,
}: {
  searchParams: Promise<{ tab?: string }>;
}) {
  const sp = await searchParams;
  // Coerce the URL param to our tab union. Anything other than
  // "presale" lands on the fair-launch tab — same convention the
  // existing /pump-max page uses for its "feed"/"create" toggle.
  const initialTab: LaunchpadTab =
    sp?.tab === "presale" ? "presale" : "fair";

  let fairLaunches: ReturnType<typeof liveFairLaunches> = [];
  let presales: ReturnType<typeof activePresales> = [];

  try {
    const [fairRows, presaleRows] = await Promise.all([
      prisma.tokenLaunch.findMany({
        where: {
          kind: "FAIR_LAUNCH",
          status: { in: ["LIVE", "GRADUATED"] },
        },
        orderBy: [
          { volume24hUsd: { sort: "desc", nulls: "last" } },
          { createdAt: "desc" },
        ],
        take: 100,
      }),
      prisma.tokenLaunch.findMany({
        where: {
          kind: "PUMP_MAX",
          // Surface PENDING here too — creators should see their
          // own row optimistically while the indexer confirms.
          status: { in: ["PENDING", "LIVE"] },
        },
        orderBy: { createdAt: "desc" },
        take: 100,
      }),
    ]);
    fairLaunches = fairRows.map(serializeForCard);
    presales = presaleRows.map(serializeForCard);
  } catch (e) {
    console.warn(
      "[/launchpad] query failed:",
      e instanceof Error ? e.message : e
    );
  }

  if (
    fairLaunches.length === 0 &&
    presales.length === 0 &&
    process.env.LAUNCHPAD_FALLBACK_FAKE === "1"
  ) {
    fairLaunches = liveFairLaunches();
    presales = activePresales();
  }

  return (
    <LaunchpadPageLayout
      fairLaunches={fairLaunches}
      presales={presales}
      initialTab={initialTab}
    />
  );
}
