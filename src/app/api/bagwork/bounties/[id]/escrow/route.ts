import { NextResponse } from "next/server";
import { requireUser } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { isBagworkEscrowConfigured } from "@/lib/bagwork/escrow";
import { rawToNumber } from "@/lib/bagwork/format";

export const dynamic = "force-dynamic";

// GET /api/bagwork/bounties/[id]/escrow — the deposit parameters for an
// existing UNFUNDED bounty, so "Fund now" can reopen the create modal
// directly at the Review & Fund step and rebuild the exact same deal
// (amount, winners, deadline) against the SAME bountyId. Poster-only.
export async function GET(
  _req: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  let user;
  try {
    user = await requireUser();
  } catch {
    return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });
  }
  const { id } = await params;

  const b = await prisma.bounty.findUnique({
    where: { id },
    select: {
      posterUserId: true,
      status: true,
      escrowStatus: true,
      title: true,
      currency: true,
      rewardRaw: true,
      rewardDecimals: true,
      rewardMint: true,
      rewardSymbol: true,
      rewardUsd: true,
      winners: true,
      claimWindowSecs: true,
      refundDays: true,
    },
  });
  if (!b) return NextResponse.json({ error: "NOT_FOUND" }, { status: 404 });
  if (b.posterUserId !== user.id) return NextResponse.json({ error: "NOT_POSTER" }, { status: 403 });
  if (b.escrowStatus === "FUNDED") return NextResponse.json({ ok: true, alreadyFunded: true });
  if (b.status !== "OPEN" || b.escrowStatus !== "UNFUNDED") {
    return NextResponse.json({ error: "BAD_STATE" }, { status: 409 });
  }

  const configured = isBagworkEscrowConfigured();
  return NextResponse.json({
    ok: true,
    alreadyFunded: false,
    bountyId: id,
    display: {
      title: b.title,
      amount: rawToNumber(b.rewardRaw, b.rewardDecimals),
      symbol: b.rewardSymbol,
      usd: b.rewardUsd != null ? Number(b.rewardUsd) : null,
      winners: b.winners,
      claimWindowHours: Math.round(b.claimWindowSecs / 3600),
      refundDays: b.refundDays,
    },
    escrow: {
      configured,
      needsDeposit: configured,
      rewardRaw: b.rewardRaw.toString(),
      mint: b.rewardMint, // null = native SOL
      decimals: b.rewardDecimals,
      symbol: b.rewardSymbol,
      winners: b.winners,
      // Deadline re-anchors at funding time — same deal, fresh clock.
      // SUGGESTION ONLY: the client builds and signs create_bounty, and
      // verifyBountyDeposit does not compare the refund_after it used against
      // this value, so refundDays above is what the listing ADVERTISES, not
      // what the escrow enforces.
      refundAfter: Math.floor(Date.now() / 1000) + b.refundDays * 24 * 60 * 60,
    },
  });
}
