// /presale — server entry for Sigma Presale, the project-grade
// raise surface. Standalone product page, separate from /launchpad
// (fair launches) and /dex (live trading).
//
// Surfaces:
//   • Inline CreateSigmaPresaleForm — the dominant creation CTA.
//   • Featured presales scroller — top 5 by raise progress %.
//   • Active presales grid — every PENDING + LIVE Sigma Presale,
//     sorted by curve-fill % desc.
//
// Once a presale graduates (status → GRADUATED), the token moves
// off this page and onto /dex like any other tradeable token.
//
// Reads kind=PUMP_MAX rows directly from Prisma. The PUMP_MAX enum
// value is the preserved on-chain ↔ DB contract — only the
// user-facing label rebranded to "Sigma Presale."

import { prisma } from "@/lib/prisma";
import { serializeForCard } from "@/lib/launchpad/serialize";
import { PresalePageLayout } from "@/components/launchpad/PresalePageLayout";
import { activePresales } from "@/components/launchpad/fakeLaunches";

export const metadata = {
  title: "Sigma Presale · Sigma",
};

export const dynamic = "force-dynamic";

export default async function PresalePage() {
  let presales: ReturnType<typeof activePresales> = [];

  try {
    const rows = await prisma.tokenLaunch.findMany({
      where: {
        kind: "PUMP_MAX",
        // Surface PENDING here too — the creator should see their
        // own row even before the indexer confirms it. Graduated
        // presales filter out so they only show up on /dex.
        status: { in: ["PENDING", "LIVE"] },
      },
      orderBy: { createdAt: "desc" },
      take: 100,
    });
    presales = rows.map(serializeForCard);
  } catch (e) {
    console.warn(
      "[/presale] live-launch query failed:",
      e instanceof Error ? e.message : e
    );
  }

  if (
    presales.length === 0 &&
    process.env.LAUNCHPAD_FALLBACK_FAKE === "1"
  ) {
    presales = activePresales();
  }

  return <PresalePageLayout presales={presales} />;
}
