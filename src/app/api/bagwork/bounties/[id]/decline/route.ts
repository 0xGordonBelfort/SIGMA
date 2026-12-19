import { NextResponse } from "next/server";
import { z } from "zod";
import { requireUser } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { rateLimit, rateLimited } from "@/lib/rateLimit";
import { isBagworkEscrowConfigured, verifyClaimTicketOnChain } from "@/lib/bagwork/escrow";
import { DECLINED_REASON_PREFIX } from "@/lib/bagwork/state";

export const dynamic = "force-dynamic";

const DeclineSchema = z.object({
  claimId: z.string().min(1).max(60),
  reason: z.string().trim().max(300).optional(),
});

// POST /api/bagwork/bounties/[id]/decline — the poster turns down ONE
// submitted claim. Before this existed the review queue only had Approve, and
// a SUBMITTED claim never expires (the reopen cron only expires ACTIVE ones),
// so any signed-in non-poster could claim, submit junk, and block the
// poster's cancel — and refund — forever.
//
// No schema change: the claim moves SUBMITTED → ABANDONED with an
// abandonReason carrying DECLINED_REASON_PREFIX, which the claim route reads
// to stop the same worker re-claiming (and re-blocking) this bounty.
//
// On-chain guard: if the poster's approve_claim already landed (ClaimTicket
// exists) the worker can redeem it regardless of the DB, so declining would
// desync the slot count from custody. Refuse and point at Approve instead.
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

  let body: z.infer<typeof DeclineSchema>;
  try {
    body = DeclineSchema.parse(await req.json());
  } catch {
    return NextResponse.json({ error: "INVALID_BODY" }, { status: 400 });
  }

  const gate = await rateLimit(`bagwork:decline:${user.id}`, { max: 60, windowMs: 60_000 });
  if (!gate.ok) return rateLimited(gate.retryAfterMs);

  const claim = await prisma.bountyClaim.findUnique({
    where: { id: body.claimId },
    select: {
      bountyId: true,
      status: true,
      bounty: { select: { posterUserId: true, status: true, depositTxSig: true } },
      claimer: { select: { embeddedWalletAddress: true, walletAddress: true } },
    },
  });
  if (!claim || claim.bountyId !== id) {
    return NextResponse.json({ error: "CLAIM_NOT_FOUND" }, { status: 404 });
  }
  if (claim.bounty.posterUserId !== user.id) {
    return NextResponse.json({ error: "NOT_POSTER" }, { status: 403 });
  }
  if (claim.bounty.status !== "OPEN") return NextResponse.json({ error: "NOT_OPEN" }, { status: 409 });
  if (claim.status !== "SUBMITTED") return NextResponse.json({ error: "NOT_SUBMITTED" }, { status: 409 });

  if (claim.bounty.depositTxSig && isBagworkEscrowConfigured()) {
    const wallet = claim.claimer.embeddedWalletAddress ?? claim.claimer.walletAddress;
    if (wallet) {
      const ticket = await verifyClaimTicketOnChain(id, wallet);
      if (ticket.ok) {
        return NextResponse.json(
          {
            error: "APPROVED_ONCHAIN",
            message: "Your on-chain approval for this worker already landed — finish the approval instead.",
          },
          { status: 409 }
        );
      }
      if (ticket.error !== "TICKET_NOT_ONCHAIN") {
        // Can't tell whether a ticket exists — fail closed rather than risk
        // marking a payable winner as declined.
        return NextResponse.json({ error: ticket.error, message: ticket.message }, { status: ticket.status });
      }
    }
  }

  const reason = body.reason ? `${DECLINED_REASON_PREFIX} ${body.reason}` : DECLINED_REASON_PREFIX;
  const flipped = await prisma.bountyClaim.updateMany({
    where: { id: body.claimId, bountyId: id, status: "SUBMITTED" },
    data: { status: "ABANDONED", abandonReason: reason },
  });
  if (flipped.count === 0) {
    return NextResponse.json({ error: "NOT_SUBMITTED" }, { status: 409 });
  }

  await prisma.bounty
    .update({ where: { id }, data: { reopenCount: { increment: 1 } } })
    .catch(() => {});

  return NextResponse.json({ ok: true });
}
