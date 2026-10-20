// /dex — server entry for the Sigma DEX surface. Renders the
// Birdeye-style bubble map + token cue-card grid in the middle
// column, with a swap-interface right rail registered via the
// override context.
//
// Data source
// -----------
// Reads live TokenLaunch rows directly from Prisma (status = LIVE
// | GRADUATED, kind = FAIR_LAUNCH). The indexer worker is the
// only writer.
//
// Fallback to fake data ONLY when all three:
//   (1) the table query returns zero rows, AND
//   (2) the env flag LAUNCHPAD_FALLBACK_FAKE=1 is set, AND
//   (3) the viewer's demo switch is on (getDemoMode, per request).
// This makes design previews still possible in pre-deploy environments
// without accidentally serving fake tokens in production — or to a beta
// viewer whose switch is off.
//
// Why direct Prisma vs fetching /api/launchpad/live?
// --------------------------------------------------
// Saves a round-trip on initial page load — the server component
// already runs in the same process as the DB. The /api/launchpad/
// live route exists for the eventual SWR-poll client refresh.

import { prisma } from "@/lib/prisma";
import { ROBINHOOD_NETWORK_FILTER } from "@/lib/launchpad/evmNetwork";
import { serializeForCard } from "@/lib/launchpad/serialize";
import { DexPageLayout } from "@/components/launchpad/DexPageLayout";
import { liveFairLaunches } from "@/components/launchpad/fakeLaunches";
import { getDemoMode } from "@/lib/demoModeServer";

export const metadata = {
  title: "DEX · Sigma",
};

export const dynamic = "force-dynamic";

export default async function DexPage() {
  let tokens: ReturnType<typeof liveFairLaunches> = [];
  try {
    const rows = await prisma.tokenLaunch.findMany({
      where: {
        kind: "FAIR_LAUNCH",
        status: { in: ["LIVE", "GRADUATED"] },
        // Beta (testnet) and production (mainnet) share this table: keep only
        // the Robinhood rows of the ACTIVE network. Solana rows pass untouched.
        // (Re-spread into a fresh array: the constant is `as const`, and Prisma's
        // `OR` wants a mutable TokenLaunchWhereInput[].)
        OR: [...ROBINHOOD_NETWORK_FILTER.OR],
      },
      orderBy: [
        { volume24hUsd: { sort: "desc", nulls: "last" } },
        { createdAt: "desc" },
      ],
      take: 100,
    });
    tokens = rows.map(serializeForCard);
  } catch (e) {
    console.warn(
      "[/dex] live-launch query failed:",
      e instanceof Error ? e.message : e
    );
  }

  if (tokens.length === 0 && process.env.LAUNCHPAD_FALLBACK_FAKE === "1") {
    // Designer / preview-environment safety net. Production should
    // never hit this branch — and the fixtures follow the viewer's demo
    // switch (empty with it off), so a beta viewer whose switch is off
    // keeps the honest empty board.
    tokens = liveFairLaunches(await getDemoMode());
  }

  return <DexPageLayout tokens={tokens} />;
}
