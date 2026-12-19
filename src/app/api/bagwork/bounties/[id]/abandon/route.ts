import { NextResponse } from "next/server";
import { z } from "zod";
import { requireUser } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { rateLimit, rateLimited } from "@/lib/rateLimit";
import { isBagworkEscrowConfigured, verifyClaimTicketOnChain } from "@/lib/bagwork/escrow";

export const dynamic = "force-dynamic";

const AbandonSchema = z.object({
  reason: z.string().trim().min(3).max(500),
});

// POST /api/bagwork/bounties/[id]/abandon — the caller steps off THEIR claim,
// reason required. MULTI-WINNER: only their own pipeline ends (ACTIVE or
// SUBMITTED → ABANDONED); the bounty stays OPEN for everyone else. The reason
// is kept on the claim ledger for audit + standing.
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

  let body: z.infer<typeof AbandonSchema>;
  try {
    body = AbandonSchema.parse(await req.json());
  } catch {
    return NextResponse.json({ error: "REASON_REQUIRED" }, { status: 400 });
  }

  const gate = await rateLimit(`bagwork:abandon:${user.id}`, { max: 30, windowMs: 60_000 });
  if (!gate.ok) return rateLimited(gate.retryAfterMs);

  // ── On-chain approval guard ──
  // The poster signs approve_claim on chain BEFORE the DB mirrors APPROVED,
  // and that mirror can fail (e.g. TICKET_NOT_ONCHAIN on commitment lag).
  // In that window the claim still reads SUBMITTED here while a ClaimTicket
  // exists — and redeem is permissionless for the ticket holder. Abandoning
  // then would leave the DB saying "quit" (slot offered again) while the
  // chain pays the worker and the next approval fails SlotsFull. So when the
  // bounty is really escrowed, a live ticket refuses the abandon; an RPC
  // failure refuses too (we can't rule a ticket out).
  const live = await prisma.bountyClaim.findFirst({
    where: { bountyId: id, claimerUserId: user.id, status: { in: ["ACTIVE", "SUBMITTED"] } },
    select: {
      bounty: { select: { depositTxSig: true } },
      claimer: { select: { embeddedWalletAddress: true, walletAddress: true } },
    },
  });
  if (!live) return NextResponse.json({ error: "NO_LIVE_CLAIM" }, { status: 409 });
  const wallet = live.claimer.embeddedWalletAddress ?? live.claimer.walletAddress;
  if (live.bounty.depositTxSig && isBagworkEscrowConfigured() && wallet) {
    const ticket = await verifyClaimTicketOnChain(id, wallet);
    if (ticket.ok) {
      return NextResponse.json(
        {
          error: "APPROVED_ONCHAIN",
          message: "The poster already approved you on chain — your share is waiting to be redeemed.",
        },
        { status: 409 }
      );
    }
    if (ticket.error !== "TICKET_NOT_ONCHAIN") {
      return NextResponse.json({ error: ticket.error, message: ticket.message }, { status: ticket.status });
    }
  }

  const flipped = await prisma.bountyClaim.updateMany({
    where: {
      bountyId: id,
      claimerUserId: user.id,
      status: { in: ["ACTIVE", "SUBMITTED"] },
    },
    data: { status: "ABANDONED", abandonReason: body.reason },
  });
  if (flipped.count === 0) {
    return NextResponse.json({ error: "NO_LIVE_CLAIM" }, { status: 409 });
  }

  // Engagement stat only — the listing itself never left the board.
  await prisma.bounty
    .update({ where: { id }, data: { reopenCount: { increment: 1 } } })
    .catch(() => {});

  return NextResponse.json({ ok: true });
}
