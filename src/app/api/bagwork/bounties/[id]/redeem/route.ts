import { NextResponse } from "next/server";
import { z } from "zod";
import { requireUser } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { rateLimit, rateLimited } from "@/lib/rateLimit";
import { DEMO_MODE } from "@/lib/demoMode";
import { isBagworkEscrowConfigured, verifyBountyProgramTx } from "@/lib/bagwork/escrow";

export const dynamic = "force-dynamic";

const RedeemSchema = z.object({
  // Present once the bounty-escrow program is deployed: the confirmed release
  // tx signature for THIS winner's share (client-signed per the program spec).
  signature: z.string().min(32).max(120).optional(),
});

// POST /api/bagwork/bounties/[id]/redeem — a winner collects THEIR share.
// MULTI-WINNER: each approved claim redeems rewardRaw / winners; the claim
// flips APPROVED → REDEEMED (counts toward Top Earners) and winnersPaid
// increments. When the LAST slot is paid the bounty COMPLETES and the escrow
// is fully RELEASED. payoutTxSig is @unique per claim so a signature can't
// settle two shares; the bounty's own deposit/refund sigs are rejected.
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

  let body: z.infer<typeof RedeemSchema>;
  try {
    body = RedeemSchema.parse(await req.json().catch(() => ({})));
  } catch {
    return NextResponse.json({ error: "INVALID_BODY" }, { status: 400 });
  }

  const gate = await rateLimit(`bagwork:redeem:${user.id}`, { max: 20, windowMs: 60_000 });
  if (!gate.ok) return rateLimited(gate.retryAfterMs);

  const b = await prisma.bounty.findUnique({
    where: { id },
    select: {
      status: true,
      escrowStatus: true,
      winners: true,
      depositTxSig: true,
      refundTxSig: true,
    },
  });
  if (!b) return NextResponse.json({ error: "NOT_FOUND" }, { status: 404 });

  // On-chain settle is gated on REAL custody (depositTxSig), matching the
  // client's onChainEscrow flag — a DEMO_MODE-funded row (no deposit sig)
  // stays DB-only even after the program is deployed.
  const onChainFunded = isBagworkEscrowConfigured() && !!b.depositTxSig;

  // ── A PAID SHARE UNDER A REFUNDED BOUNTY STILL SETTLES ──
  // The program only lets the poster refund when approved == paid, so an
  // APPROVED claim on a CANCELED/REFUNDED row is a redeem that LANDED on
  // chain but whose DB mirror did not (cancel's recordingRefund and the
  // claim route's refund mirror deliberately leave APPROVED claims alone).
  // Refusing NOT_OPEN here would strand the worker's already-paid share
  // outside leaderboards and payouts forever. So a signature-carrying POST
  // on such a row is accepted; the signature is verified exactly as below,
  // and the bounty itself is not moved to COMPLETED.
  const settlingAfterRefund =
    b.status === "CANCELED" && b.escrowStatus === "REFUNDED" && onChainFunded && !!body.signature;
  if (!settlingAfterRefund) {
    if (b.status !== "OPEN") return NextResponse.json({ error: "NOT_OPEN" }, { status: 409 });
    if (b.escrowStatus !== "FUNDED") return NextResponse.json({ error: "NOT_FUNDED" }, { status: 409 });
  }

  const claim = await prisma.bountyClaim.findFirst({
    where: { bountyId: id, claimerUserId: user.id, status: "APPROVED" },
    select: { id: true },
  });
  if (!claim) return NextResponse.json({ error: "NOT_APPROVED" }, { status: 409 });

  let payoutTxSig: string | null = null;

  if (onChainFunded) {
    if (!body.signature) {
      return NextResponse.json({ error: "SIGNATURE_REQUIRED" }, { status: 400 });
    }
    // A bounty's own deposit/refund signatures are public — they must never
    // double as "release proof" (the per-column @unique doesn't catch this).
    if (body.signature === b.depositTxSig || body.signature === b.refundTxSig) {
      return NextResponse.json({ error: "SIGNATURE_REUSED" }, { status: 400 });
    }
    // Bind the (public) signature to THIS caller's on-chain ticket so a
    // co-winner can't replay another winner's confirmed redeem sig here.
    const redeemer = await prisma.user.findUnique({
      where: { id: user.id },
      select: { embeddedWalletAddress: true, walletAddress: true },
    });
    const claimerWallet = redeemer?.embeddedWalletAddress ?? redeemer?.walletAddress;
    if (!claimerWallet) return NextResponse.json({ error: "NO_WALLET" }, { status: 400 });

    const verified = await verifyBountyProgramTx(body.signature, id, "redeem", { claimerWallet });
    if (!verified.ok) {
      return NextResponse.json(
        { error: verified.error, message: verified.message },
        { status: verified.status }
      );
    }
    payoutTxSig = verified.signature;
  } else if (!DEMO_MODE) {
    return NextResponse.json(
      {
        error: "ESCROW_NOT_DEPLOYED",
        message: "Payout is unavailable until the bounty-escrow program is deployed.",
      },
      { status: 503 }
    );
  }

  const now = new Date();
  try {
    const completed = await prisma.$transaction(async (tx) => {
      // Settle THIS claim (guarded — a concurrent redeem of the same claim loses).
      const flipped = await tx.bountyClaim.updateMany({
        where: { id: claim.id, status: "APPROVED" },
        data: { status: "REDEEMED", redeemedAt: now, payoutTxSig },
      });
      if (flipped.count === 0) throw new Error("ALREADY_SETTLED");

      const updated = await tx.bounty.update({
        where: { id },
        data: { winnersPaid: { increment: 1 } },
        select: { winnersPaid: true, winners: true },
      });

      // Last slot paid → the listing completes and the escrow is fully released.
      // Guarded on OPEN: a share settled after the poster's refund (see
      // settlingAfterRefund) counts toward winnersPaid but must not rewrite
      // a CANCELED/REFUNDED bounty as COMPLETED/RELEASED.
      if (updated.winnersPaid >= updated.winners) {
        const done = await tx.bounty.updateMany({
          where: { id, status: "OPEN" },
          data: {
            status: "COMPLETED",
            escrowStatus: "RELEASED",
            completedAt: now,
            releaseTxSig: payoutTxSig,
          },
        });
        return done.count > 0;
      }
      return false;
    });
    return NextResponse.json({ ok: true, payoutTxSig, bountyCompleted: completed });
  } catch (err) {
    if (err instanceof Error && err.message === "ALREADY_SETTLED") {
      return NextResponse.json({ error: "ALREADY_SETTLED" }, { status: 409 });
    }
    // Only a UNIQUE violation on payoutTxSig means this signature really did
    // already settle a share (P2002). Everything else — a dropped connection,
    // a timeout, any transient failure — used to be reported as the same
    // terminal 409, telling the client the payout was permanently settled
    // when it may not have run at all, so the claimant stopped retrying and
    // the escrow sat unreleased. Surface those as 500 so the retry path works.
    console.error("[bagwork/redeem] settle failed:", err instanceof Error ? err.message : err);
    const code =
      typeof err === "object" && err !== null && "code" in err
        ? (err as { code?: string }).code
        : undefined;
    if (code === "P2002") {
      return NextResponse.json({ error: "ALREADY_SETTLED" }, { status: 409 });
    }
    return NextResponse.json({ error: "SETTLE_FAILED" }, { status: 500 });
  }
}
