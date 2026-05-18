// POST /api/admin/prediction-markets/[id]/approve
//
// Flips a SUGGESTED market to OPEN so it shows on /prediction-markets.
// Idempotent — markets already at status OPEN are a no-op.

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
      data: { status: "OPEN" },
      select: { id: true, slug: true, status: true, marketNumber: true },
    });
    return NextResponse.json({ ok: true, market });
  } catch (err) {
    console.error(
      "[admin/prediction-markets approve] failed:",
      err instanceof Error ? err.message : err
    );
    return NextResponse.json(
      { error: "INTERNAL", message: "Failed to approve market." },
      { status: 500 }
    );
  }
}
