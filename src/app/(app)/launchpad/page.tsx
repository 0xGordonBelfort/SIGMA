// /launchpad — server entry for the Sigma Launchpad. PURE CREATION
// + DISCOVERY surface. Trading lives entirely on /dex.
//
// Renders the Fair Launch creation form at the top of the middle
// column + a Sigma Presale modal trigger in the chrome, with a
// unified pump.fun-style stream of recently-launched tokens
// (presales + fair launches, sorted newest-first) below. The right
// rail switches between an onboarding "How it works" surface and a
// per-launch detail panel with the matching trade interface (swap
// for live, contribute for presale).
//
// Reads live TokenLaunch rows directly from Prisma. The on-chain
// kind enum is still PUMP_MAX for presales / FAIR_LAUNCH for fair
// launches — only the user-facing branding rebranded. Indexer
// worker is the only writer. When both query splits return zero
// rows AND LAUNCHPAD_FALLBACK_FAKE=1 is set, we drop in the
// FAKE_SIGMA_LAUNCHES dataset so design preview environments
// still show cards.

import { prisma } from "@/lib/prisma";
import { serializeForCard } from "@/lib/launchpad/serialize";
import { LaunchpadPageLayout } from "@/components/launchpad/LaunchpadPageLayout";
import {
  activePresales,
  liveFairLaunches,
} from "@/components/launchpad/fakeLaunches";

export const metadata = {
  title: "Launchpad · Sigma",
};

export const dynamic = "force-dynamic";

export default async function LaunchpadPage() {
  let fairLaunches: ReturnType<typeof liveFairLaunches> = [];
  let presales: ReturnType<typeof activePresales> = [];

  try {
    // Two parallel queries — one per surface. Same row table, just
    // different `kind` + `status` filters. Promise.all keeps the
    // page render cost ~one query's worth.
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
        take: 50,
      }),
      prisma.tokenLaunch.findMany({
        where: {
          kind: "PUMP_MAX",
          // Surface PENDING here too — the creator should see their
          // own row even before the indexer confirms it.
          status: { in: ["PENDING", "LIVE"] },
        },
        orderBy: { createdAt: "desc" },
        take: 50,
      }),
    ]);
    fairLaunches = fairRows.map(serializeForCard);
    presales = presaleRows.map(serializeForCard);
  } catch (e) {
    console.warn(
      "[/launchpad] live-launch query failed:",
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
    />
  );
}
