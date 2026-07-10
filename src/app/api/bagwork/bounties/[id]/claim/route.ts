import { NextResponse } from "next/server";
import { requireUser } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { rateLimit, rateLimited } from "@/lib/rateLimit";

export const dynamic = "force-dynamic";

// POST /api/bagwork/bounties/[id]/claim — join an OPEN, FUNDED bounty.
// MULTI-WINNER: claims are unlimited (no slot is held by claiming) — every
// claimer gets their OWN work window and races to submit. Guards: one live
// claim per user per bounty, poster can't claim, and no new claims once all
// winner slots are approved. Enforced inside a transaction so a concurrent
// approve/cancel can't slip between the checks and the insert.
export async function POST(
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

  const gate = rateLimit(`bagwork:claim:${user.id}`, { max: 40, windowMs: 60_000 });
  if (!gate.ok) return rateLimited(gate.retryAfterMs);

  try {
    const result = await prisma.$transaction(async (tx) => {
      const b = await tx.bounty.findUnique({
        where: { id },
        select: {
          status: true,
          escrowStatus: true,
          posterUserId: true,
          currency: true,
          rewardRaw: true,
          rewardDecimals: true,
          rewardMint: true,
          rewardSymbol: true,
          rewardUsd: true,
          winners: true,
          winnersApproved: true,
          claimWindowSecs: true,
        },
      });
      if (!b) return { error: "NOT_FOUND", status: 404 as const };
      if (b.escrowStatus !== "FUNDED") return { error: "NOT_FUNDED", status: 409 as const };
      if (b.status !== "OPEN") return { error: "NOT_OPEN", status: 409 as const };
      if (b.posterUserId === user.id) return { error: "OWN_BOUNTY", status: 403 as const };
      if (b.winnersApproved >= b.winners) return { error: "SLOTS_FULL", status: 409 as const };

      // One win per user per bounty: a REDEEMED (paid) claimer can't rejoin,
      // and a live claim in any pre-payout state blocks a second one.
      const existing = await tx.bountyClaim.findFirst({
        where: {
          bountyId: id,
          claimerUserId: user.id,
          status: { in: ["ACTIVE", "SUBMITTED", "APPROVED", "REDEEMED"] },
        },
        select: { id: true, status: true },
      });
      if (existing) {
        return {
          error: existing.status === "REDEEMED" ? "ALREADY_WON" : "ALREADY_CLAIMED_BY_YOU",
          status: 409 as const,
        };
      }

      // Take the bounty's row lock so a concurrent cancel can't commit a
      // CANCELED/REFUNDED listing while this claim inserts (the plain read
      // above doesn't lock under READ COMMITTED). Count 0 = lost the race.
      const still = await tx.bounty.updateMany({
        where: { id, status: "OPEN", escrowStatus: "FUNDED" },
        data: { updatedAt: new Date() },
      });
      if (still.count === 0) return { error: "NOT_OPEN", status: 409 as const };

      // The claim snapshots the claimer's SHARE (pool / winners), not the
      // pool — leaderboards and redeem sum claim.rewardRaw as the payout.
      // Integer floor division: any dust (rewardRaw % winners) stays in the
      // vault and returns to the poster with the escrow's refund/close path.
      const winners = BigInt(Math.max(1, b.winners));
      const shareRaw = b.rewardRaw / winners;
      const shareUsd = b.rewardUsd != null ? Number(b.rewardUsd) / b.winners : null;

      const expiresAt = new Date(Date.now() + b.claimWindowSecs * 1000);
      const claim = await tx.bountyClaim.create({
        data: {
          bountyId: id,
          claimerUserId: user.id,
          status: "ACTIVE",
          currency: b.currency,
          rewardRaw: shareRaw,
          rewardDecimals: b.rewardDecimals,
          rewardMint: b.rewardMint,
          rewardSymbol: b.rewardSymbol,
          rewardUsd: shareUsd,
          expiresAt,
        },
        select: { id: true },
      });
      return { ok: true as const, claimId: claim.id, expiresAt };
    });

    if ("error" in result) {
      return NextResponse.json({ error: result.error }, { status: result.status });
    }
    return NextResponse.json({
      ok: true,
      claimId: result.claimId,
      claimExpiresAt: result.expiresAt.toISOString(),
    });
  } catch (err) {
    console.error("[bagwork/claim] failed:", err instanceof Error ? err.message : err);
    return NextResponse.json({ error: "INTERNAL" }, { status: 500 });
  }
}
