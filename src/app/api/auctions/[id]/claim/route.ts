import { NextResponse } from "next/server";
import { requireUser } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { rateLimit, rateLimited } from "@/lib/rateLimit";

export const dynamic = "force-dynamic";

// POST /api/auctions/[id]/claim — the winner claims their won item. Guarded:
// winner-only, ENDED, within the claim window, not already claimed. Records
// claimedAt (idempotent via the guarded updateMany).
//
// PHASE 1: for DIAMONDS auctions the winner already paid at bid time, so a
// claim records intent to take delivery. The actual delivery — NFT transfer
// and loot-box reveal, and SOL pay-to-claim settlement — lands with the
// on-chain auction escrow (phase 2). Marking claimedAt here is the safe,
// honest first step: it opens delivery and stops the claim window lapsing.
//
// DIAMONDS ONLY. A SOL auction is escrowed on chain and delivers inside the
// program's `settle`; there is nothing to claim (docs/auction-p0-app-work-
// 2026-11-14.md §4.3, §4.5).
export async function POST(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  let user;
  try {
    user = await requireUser();
  } catch {
    return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });
  }
  const { id } = await params;

  const gate = await rateLimit(`auctions:claim:${user.id}`, { max: 20, windowMs: 60_000 });
  if (!gate.ok) return rateLimited(gate.retryAfterMs);

  const a = await prisma.auction.findUnique({
    where: { id },
    select: { status: true, currency: true, winnerUserId: true, claimedAt: true, claimExpiresAt: true },
  });
  if (!a) return NextResponse.json({ error: "NOT_FOUND" }, { status: 404 });
  if (a.currency !== "DIAMONDS") {
    return NextResponse.json(
      { error: "NOT_CLAIMABLE", message: "This auction delivers on chain when it settles; there is nothing to claim." },
      { status: 409 }
    );
  }
  if (a.winnerUserId !== user.id) return NextResponse.json({ error: "NOT_WINNER" }, { status: 403 });
  if (a.status !== "ENDED") return NextResponse.json({ error: "NOT_CLAIMABLE", message: "This auction isn't ready to claim." }, { status: 409 });
  if (a.claimedAt) return NextResponse.json({ ok: true, alreadyClaimed: true });
  if (a.claimExpiresAt && a.claimExpiresAt.getTime() <= Date.now()) {
    return NextResponse.json({ error: "CLAIM_EXPIRED", message: "The claim window has closed." }, { status: 409 });
  }

  const claimedAt = new Date();
  // Guarded flip — winner-only, ENDED, still unclaimed (idempotent under a race).
  const flipped = await prisma.auction.updateMany({
    where: { id, winnerUserId: user.id, status: "ENDED", currency: "DIAMONDS", claimedAt: null },
    data: { claimedAt },
  });
  if (flipped.count === 0) {
    const cur = await prisma.auction.findUnique({ where: { id }, select: { claimedAt: true } });
    if (cur?.claimedAt) return NextResponse.json({ ok: true, alreadyClaimed: true });
    return NextResponse.json({ error: "NOT_CLAIMABLE" }, { status: 409 });
  }

  return NextResponse.json({ ok: true, claimedAt: claimedAt.toISOString() });
}
