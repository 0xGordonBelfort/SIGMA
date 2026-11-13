// POST /api/admin/prediction-markets/[id]/approve
//
// Flips a SUGGESTED market to OPEN so it shows on /prediction-markets.
// Idempotent — markets already at status OPEN are a no-op. Any other status
// (REJECTED, CLOSED, RESOLVED, CANCELLED, …) is refused with 409.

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
    // Precondition in the WHERE: only a SUGGESTED market is approved. This
    // was a bare update to OPEN, so one click could flip a RESOLVED,
    // CANCELLED or REJECTED market — escrow ones included — back to live.
    const { count } = await prisma.predictionMarket.updateMany({
      where: { id, status: "SUGGESTED" },
      data: { status: "OPEN" },
    });
    const market = await prisma.predictionMarket.findUnique({
      where: { id },
      select: { id: true, slug: true, status: true, marketNumber: true },
    });
    if (!market) {
      return NextResponse.json({ error: "NOT_FOUND" }, { status: 404 });
    }
    if (count === 0 && market.status !== "OPEN") {
      return NextResponse.json(
        {
          error: "NOT_SUGGESTED",
          message: `Only suggested markets can be approved (this one is ${market.status.toLowerCase()}).`,
        },
        { status: 409 }
      );
    }
    // count === 0 && OPEN ⇒ already approved: idempotent no-op.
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
