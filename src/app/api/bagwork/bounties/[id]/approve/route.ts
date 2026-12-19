import { NextResponse } from "next/server";
import { z } from "zod";
import { requireUser } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { rateLimit, rateLimited } from "@/lib/rateLimit";
import { isBagworkEscrowConfigured, verifyClaimTicketOnChain } from "@/lib/bagwork/escrow";

export const dynamic = "force-dynamic";

const ApproveSchema = z.object({
  claimId: z.string().min(1).max(60),
});

// POST /api/bagwork/bounties/[id]/approve — the poster approves ONE submitted
// claim, consuming a winner slot. Both writes are guarded inside a
// transaction: the claim flip only lands while SUBMITTED, and the slot
// increment only lands while winnersApproved < winners — concurrent approvals
// past the slot count roll back with SLOTS_FULL.
export async function POST(
  req: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  let user;
  try {
    user = await requireUser();
  } catch {
    return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });
  }
  const { id } = await params;

  let body: z.infer<typeof ApproveSchema>;
  try {
    body = ApproveSchema.parse(await req.json());
  } catch {
    return NextResponse.json({ error: "INVALID_BODY" }, { status: 400 });
  }

  const gate = await rateLimit(`bagwork:approve:${user.id}`, { max: 60, windowMs: 60_000 });
  if (!gate.ok) return rateLimited(gate.retryAfterMs);

  // ── On-chain gate (outside the DB transaction — it's a network read) ──
  // When this bounty's funds really sit in escrow (verified depositTxSig),
  // the DB may only mirror an approval whose ClaimTicket EXISTS on-chain:
  // the poster signs approve_claim client-side first (SubmissionsModal),
  // then this route confirms chain truth before flipping APPROVED.
  const pre = await prisma.bounty.findUnique({
    where: { id },
    select: { depositTxSig: true },
  });
  if (pre?.depositTxSig && isBagworkEscrowConfigured()) {
    const claimPre = await prisma.bountyClaim.findUnique({
      where: { id: body.claimId },
      select: {
        bountyId: true,
        claimer: { select: { embeddedWalletAddress: true, walletAddress: true } },
      },
    });
    if (!claimPre || claimPre.bountyId !== id) {
      return NextResponse.json({ error: "CLAIM_NOT_FOUND" }, { status: 404 });
    }
    const claimerWallet =
      claimPre.claimer.embeddedWalletAddress ?? claimPre.claimer.walletAddress;
    if (!claimerWallet) {
      return NextResponse.json(
        { error: "CLAIMER_NO_WALLET", message: "This winner has no wallet to receive the payout." },
        { status: 409 }
      );
    }
    const ticket = await verifyClaimTicketOnChain(id, claimerWallet);
    if (!ticket.ok) {
      return NextResponse.json({ error: ticket.error, message: ticket.message }, { status: ticket.status });
    }
  }

  try {
    const result = await prisma.$transaction(async (tx) => {
      const b = await tx.bounty.findUnique({
        where: { id },
        select: { status: true, posterUserId: true, winners: true },
      });
      if (!b) return { error: "NOT_FOUND", status: 404 as const };
      if (b.posterUserId !== user.id) return { error: "NOT_POSTER", status: 403 as const };
      if (b.status !== "OPEN") return { error: "NOT_OPEN", status: 409 as const };

      const claim = await tx.bountyClaim.findUnique({
        where: { id: body.claimId },
        select: { bountyId: true, status: true },
      });
      if (!claim || claim.bountyId !== id) return { error: "CLAIM_NOT_FOUND", status: 404 as const };
      if (claim.status !== "SUBMITTED") return { error: "NOT_SUBMITTED", status: 409 as const };

      // Consume a slot — guarded so approvals can never exceed `winners`.
      const slot = await tx.bounty.updateMany({
        where: { id, winnersApproved: { lt: b.winners } },
        data: { winnersApproved: { increment: 1 } },
      });
      if (slot.count === 0) return { error: "SLOTS_FULL", status: 409 as const };

      const flipped = await tx.bountyClaim.updateMany({
        where: { id: body.claimId, status: "SUBMITTED" },
        data: { status: "APPROVED", approvedAt: new Date() },
      });
      if (flipped.count === 0) throw new Error("CLAIM_RACE"); // rolls back the slot

      return { ok: true as const };
    });

    if ("error" in result) {
      return NextResponse.json({ error: result.error }, { status: result.status });
    }
    return NextResponse.json({ ok: true });
  } catch (err) {
    if (err instanceof Error && err.message === "CLAIM_RACE") {
      return NextResponse.json({ error: "NOT_SUBMITTED" }, { status: 409 });
    }
    console.error("[bagwork/approve] failed:", err instanceof Error ? err.message : err);
    return NextResponse.json({ error: "INTERNAL" }, { status: 500 });
  }
}
