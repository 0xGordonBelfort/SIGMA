// POST /api/admin/prediction-markets/[id]/reject
//
// Sets a SUGGESTED market to REJECTED so it stays in the DB for
// audit + leaderboard math without ever appearing on the public
// /prediction-markets feed. Use DELETE for genuine cleanup; this
// is the moderation soft-no.

import { NextResponse } from "next/server";
import { requireAdmin } from "@/lib/admin";
import { prisma } from "@/lib/prisma";

export const dynamic = "force-dynamic";

export async function POST(
  _req: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    await requireAdmin();
  } catch {
    return NextResponse.json({ error: "FORBIDDEN" }, { status: 403 });
  }
  const { id } = await params;
  try {
    const market = await prisma.predictionMarket.update({
      where: { id },
      data: { status: "REJECTED" },
      select: { id: true, slug: true, status: true },
    });
    return NextResponse.json({ ok: true, market });
  } catch (err) {
    console.error(
      "[admin/prediction-markets reject] failed:",
      err instanceof Error ? err.message : err
    );
    return NextResponse.json(
      { error: "INTERNAL", message: "Failed to reject market." },
      { status: 500 }
    );
  }
}
