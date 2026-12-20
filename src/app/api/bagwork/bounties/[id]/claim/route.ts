import { NextResponse } from "next/server";
import { requireUser } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { rateLimit, rateLimited } from "@/lib/rateLimit";
import { isBagworkEscrowConfigured, readBountyOnChain } from "@/lib/bagwork/escrow";
import { DECLINED_REASON_PREFIX } from "@/lib/bagwork/state";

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

  const gate = await rateLimit(`bagwork:claim:${user.id}`, { max: 40, windowMs: 60_000 });
  if (!gate.ok) return rateLimited(gate.retryAfterMs);

  // ── On-chain custody + deadline (network read, outside the transaction) ──
  // The DB has no refund_after column — only refundDays — so the board used
  // to accept claims whose work window ran past the escrow's on-chain
  // deadline, after which ANYONE may refund it to the poster: the worker
  // finished the work and approve/redeem then failed on chain. The Bounty
  // PDA carries the real deadline, so read it. The same read catches an
  // escrow that was refunded straight through the program (the row still
  // says FUNDED) and mirrors that instead of selling a claim on it.
  //
  // An RPC failure does NOT block the claim — it moves no money and refusing
  // would take the whole board down with the RPC — but it is logged.
  const pre = await prisma.bounty.findUnique({
    where: { id },
    select: { depositTxSig: true, escrowStatus: true, status: true, claimWindowSecs: true },
  });
  if (pre?.depositTxSig && pre.escrowStatus === "FUNDED" && pre.status === "OPEN" && isBagworkEscrowConfigured()) {
    try {
      const chain = await readBountyOnChain(id);
      if (!chain || chain.state !== "Funded") {
        if (chain?.state === "Refunded") {
          // Escrow refunded on chain: stop advertising it. Guarded so a
          // concurrent cancel that already recorded the refund is untouched.
          // Only an EXPLICIT Refunded state writes — a missing account could
          // be a misconfigured RPC/cluster, and must never cancel listings.
          // Same shape as cancel's recordingRefund write: live ACTIVE/
          // SUBMITTED claims are closed out in the same transaction so no
          // worker keeps working against an empty escrow. APPROVED claims are
          // left alone — a refund only lands when approved == paid, so an
          // APPROVED row here is a redeem that landed on chain but not in the
          // DB; the redeem route still settles it on a CANCELED/REFUNDED row.
          // refundTxSig stays null (we have no signature here); the cancel
          // route answers ALREADY_SETTLED to a poster's stashed refund
          // signature on such a row so their stash clears.
          await prisma
            .$transaction(async (tx) => {
              const flipped = await tx.bounty.updateMany({
                where: { id, status: "OPEN", escrowStatus: "FUNDED" },
                data: { status: "CANCELED", escrowStatus: "REFUNDED" },
              });
              if (flipped.count === 0) return;
              await tx.bountyClaim.updateMany({
                where: { bountyId: id, status: { in: ["ACTIVE", "SUBMITTED"] } },
                data: {
                  status: "ABANDONED",
                  abandonReason: "The poster refunded the escrow and closed this bounty.",
                },
              });
            })
            .catch((e) => console.error("[bagwork/claim] refund mirror failed:", e));
        }
        return NextResponse.json(
          { error: "NOT_FUNDED", message: "This bounty's escrow is no longer funded on chain." },
          { status: 409 }
        );
      }
      const windowEndsSec = Math.floor(Date.now() / 1000) + pre.claimWindowSecs;
      if (windowEndsSec > chain.refundAfter) {
        return NextResponse.json(
          {
            error: "PAST_ESCROW_DEADLINE",
            message:
              "Not enough time left: this bounty's escrow can be refunded before your work window would end.",
          },
          { status: 409 }
        );
      }
    } catch (e) {
      console.warn(`[bagwork/claim] could not read the escrow for ${id}; allowing the claim.`, e);
    }
  }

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

      // A worker the poster DECLINED can't re-claim the same bounty — or a
      // junk submitter could re-claim right after each decline and keep the
      // poster's cancel blocked indefinitely.
      const declined = await tx.bountyClaim.findFirst({
        where: {
          bountyId: id,
          claimerUserId: user.id,
          status: "ABANDONED",
          abandonReason: { startsWith: DECLINED_REASON_PREFIX },
        },
        select: { id: true },
      });
      if (declined) return { error: "DECLINED", status: 409 as const };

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
