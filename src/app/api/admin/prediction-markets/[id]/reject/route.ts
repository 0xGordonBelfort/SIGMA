// POST /api/admin/prediction-markets/[id]/reject
//
// Sets a SUGGESTED market to REJECTED so it stays in the DB for
// audit + leaderboard math without ever appearing on the public
// /prediction-markets feed. Use DELETE for genuine cleanup; this
// is the moderation soft-no.
//
// Only a SUGGESTED market with no bets and no escrow account can be
// rejected. REJECTED drops the market from every feed, the deep link and
// engagement; a market holding bets or an on-chain escrow would be stranded
// (bets left OPEN with no refund path, escrow funds without their DB
// surface) — the same lock the PATCH editor applies. The admin table only
// draws Reject on SUGGESTED rows, but that list can be stale (another admin
// approved it, bets came in), so the check is atomic with the write.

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
    // One conditional write: the status / bets / escrow predicate and the
    // update land together, so a bet or approval racing the click can't slip
    // between a read and the write.
    const { count } = await prisma.predictionMarket.updateMany({
      where: {
        id,
        status: "SUGGESTED",
        escrowAddress: null,
        bets: { none: {} },
      },
      data: { status: "REJECTED" },
    });
    if (count === 0) {
      const current = await prisma.predictionMarket.findUnique({
        where: { id },
        select: {
          status: true,
          escrowAddress: true,
          _count: { select: { bets: true } },
        },
      });
      if (!current) {
        return NextResponse.json({ error: "NOT_FOUND" }, { status: 404 });
      }
      const holdsMoney =
        current._count.bets > 0 || current.escrowAddress != null;
      return NextResponse.json(
        {
          error: "STATUS_LOCKED",
          message: holdsMoney
            ? "This market has bets or an escrow account, so it can't be hidden. Once it reaches its resolution time, void it through the resolution flow instead."
            : `Only suggested markets can be rejected; this one is ${current.status.toLowerCase()}.`,
        },
        { status: 409 }
      );
    }
    const market = await prisma.predictionMarket.findUnique({
      where: { id },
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
