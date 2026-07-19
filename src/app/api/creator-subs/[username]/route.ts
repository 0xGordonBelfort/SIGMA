// GET /api/creator-subs/[username] — public creator-sub status for a
// profile / gated card: is this creator monetized, at what price, and
// does the VIEWER hold a live sub. Anonymous viewers get
// subscribed:false (no auth wall — the Subscribe CTA needs to render
// signed-out too). Pre-migration everything reads disabled.
import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import {
  getCreatorSub,
  getCreatorSubSettings,
} from "@/lib/creatorSubs";

export async function GET(
  _req: Request,
  { params }: { params: Promise<{ username: string }> }
) {
  const { username } = await params;
  const creator = await prisma.user.findUnique({
    where: { username: username.toLowerCase() },
    select: { id: true },
  });
  if (!creator) {
    return NextResponse.json({ error: "NOT_FOUND" }, { status: 404 });
  }

  const [viewer, settings] = await Promise.all([
    getCurrentUser(),
    getCreatorSubSettings(creator.id),
  ]);

  let subscribed = false;
  let subStatus: string | null = null;
  let currentPeriodEnd: string | null = null;
  if (viewer) {
    if (viewer.id === creator.id) {
      subscribed = true; // the author always "has access"
      subStatus = "SELF";
    } else {
      const sub = await getCreatorSub(viewer.id, creator.id);
      if (sub) {
        subStatus = sub.status;
        currentPeriodEnd = sub.currentPeriodEnd.toISOString();
        subscribed = sub.status === "ACTIVE" || sub.status === "GRACE_PERIOD";
      }
    }
  }

  return NextResponse.json({
    enabled: settings?.enabled ?? false,
    priceUsd: settings?.enabled ? settings.priceUsdCents / 100 : null,
    subscribed,
    subStatus,
    currentPeriodEnd,
  });
}
