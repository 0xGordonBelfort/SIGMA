// The row of a community that has none yet (/c/[mint]/open). Launches from
// before there were communities get theirs when somebody first opens the page:
// the desktop's page makes it while it is drawn (../page.tsx, the back-fill),
// and a phone asks for it here, once the room is on its screen
// (components/communities/phone/useOpened). The same write, by the same rules:
// only where there is no row at all, and it names neither chatEnabled nor
// gated, so nothing a creator chose is ever touched.
import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { normalizeMintParam } from "@/lib/launchpad/mintParam";
import { prisma } from "@/lib/prisma";
import { safeDecodeURIComponent } from "@/lib/safeDecode";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(_req: Request, { params }: { params: Promise<{ mint: string }> }) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });

  const mint = normalizeMintParam(safeDecodeURIComponent((await params).mint));
  const launch = await prisma.tokenLaunch.findUnique({
    where: { mint },
    select: { id: true, mint: true, community: { select: { id: true } } },
  });
  if (!launch) return NextResponse.json({ error: "NOT_FOUND" }, { status: 404 });
  if (!launch.community) {
    await prisma.community.upsert({
      where: { launchId: launch.id },
      create: { launchId: launch.id, gateMint: launch.mint },
      update: {},
      select: { id: true },
    });
  }
  return NextResponse.json({ ok: true });
}
