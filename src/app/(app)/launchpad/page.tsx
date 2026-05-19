// /launchpad — server entry for the Sigma Launchpad. FAIR LAUNCH
// product surface only — Sigma Presales live on /presale, trading
// lives on /dex.
//
// Renders the Fair Launch creation form at the top of the middle
// column (with a live LaunchPreview side panel on lg+) + a pump.fun-
// style discovery rhythm above it (featured by market cap, then a
// trending row by 24h volume), with a recently-launched grid below.
//
// Reads kind=FAIR_LAUNCH rows directly from Prisma. The on-chain
// kind enum is preserved across the frontend rebrand — only the
// user-facing labels changed. Indexer worker is the only writer.
// When the query returns zero rows AND LAUNCHPAD_FALLBACK_FAKE=1
// is set, we drop in the FAKE_SIGMA_LAUNCHES dataset so design
// preview environments still show cards.

import { prisma } from "@/lib/prisma";
import { serializeForCard } from "@/lib/launchpad/serialize";
import { LaunchpadPageLayout } from "@/components/launchpad/LaunchpadPageLayout";
import { liveFairLaunches } from "@/components/launchpad/fakeLaunches";

export const metadata = {
  title: "Launchpad · Sigma",
};

export const dynamic = "force-dynamic";

export default async function LaunchpadPage() {
  let fairLaunches: ReturnType<typeof liveFairLaunches> = [];

  try {
    const rows = await prisma.tokenLaunch.findMany({
      where: {
        kind: "FAIR_LAUNCH",
        status: { in: ["LIVE", "GRADUATED"] },
      },
      orderBy: [
        { volume24hUsd: { sort: "desc", nulls: "last" } },
        { createdAt: "desc" },
      ],
      take: 100,
    });
    fairLaunches = rows.map(serializeForCard);
  } catch (e) {
    console.warn(
      "[/launchpad] fair-launch query failed:",
      e instanceof Error ? e.message : e
    );
  }

  if (
    fairLaunches.length === 0 &&
    process.env.LAUNCHPAD_FALLBACK_FAKE === "1"
  ) {
    fairLaunches = liveFairLaunches();
  }

  return <LaunchpadPageLayout fairLaunches={fairLaunches} />;
}
