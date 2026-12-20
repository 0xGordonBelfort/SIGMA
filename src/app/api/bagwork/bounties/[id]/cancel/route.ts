import { NextResponse } from "next/server";
import { z } from "zod";
import { requireUser } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { isAdminUser } from "@/lib/admin";
import { rateLimit, rateLimited } from "@/lib/rateLimit";
import { DEMO_MODE } from "@/lib/demoMode";
import {
  isBagworkEscrowConfigured,
  verifyBountyProgramTx,
  deriveBountyEscrow,
  BAGWORK_ESCROW_PROGRAM_ID,
} from "@/lib/bagwork/escrow";
import { getConnection } from "@/lib/solanaConfig";

export const dynamic = "force-dynamic";

const CancelSchema = z.object({
  // Present once the escrow program is deployed: the confirmed refund tx.
  signature: z.string().min(32).max(120).optional(),
  /** Ask whether a cancel would be ACCEPTED, without writing anything.
   *  The client calls this BEFORE signing the on-chain refund — see the
   *  preflight branch in the handler for why that ordering matters. */
  preflight: z.boolean().optional(),
});

// POST /api/bagwork/bounties/[id]/cancel — poster (or admin) cancels the
// listing. OPEN → CANCELED; escrow FUNDED → REFUNDED (funds returned to the
// poster). MULTI-WINNER guard: only allowed while NOTHING is in flight — no
// ACTIVE/SUBMITTED/APPROVED claims — so no worker is stiffed mid-pipeline.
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

  let body: z.infer<typeof CancelSchema>;
  try {
    body = CancelSchema.parse(await req.json().catch(() => ({})));
  } catch {
    return NextResponse.json({ error: "INVALID_BODY" }, { status: 400 });
  }

  const gate = await rateLimit(`bagwork:cancel:${user.id}`, { max: 30, windowMs: 60_000 });
  if (!gate.ok) return rateLimited(gate.retryAfterMs);

  const b = await prisma.bounty.findUnique({
    where: { id },
    select: {
      status: true,
      escrowStatus: true,
      posterUserId: true,
      depositTxSig: true,
      releaseTxSig: true,
      refundTxSig: true,
      poster: { select: { embeddedWalletAddress: true, walletAddress: true } },
      _count: {
        select: {
          claims: { where: { status: { in: ["ACTIVE", "SUBMITTED", "APPROVED"] } } },
        },
      },
    },
  });
  if (!b) return NextResponse.json({ error: "NOT_FOUND" }, { status: 404 });
  const isOwnerOrAdmin =
    b.posterUserId === user.id || isAdminUser(user as { isAdmin?: boolean; email?: string });
  if (!isOwnerOrAdmin) return NextResponse.json({ error: "FORBIDDEN" }, { status: 403 });
  // ── A STASHED REFUND SIGNATURE ON AN ALREADY-REFUNDED ROW IS SETTLED ──
  // The claim route mirrors an on-chain Refunded PDA to CANCELED/REFUNDED
  // without a signature (refundTxSig null). A poster retrying their stashed
  // refund signature against that row used to get BAD_STATE, so the stash
  // was never cleared. The refund is already mirrored: answer ALREADY_SETTLED
  // (the client's success end-state), and backfill refundTxSig when the
  // signature verifies as THIS bounty's refund to THIS poster.
  if (
    b.status === "CANCELED" &&
    b.escrowStatus === "REFUNDED" &&
    body.signature &&
    body.preflight !== true
  ) {
    if (
      !b.refundTxSig &&
      isBagworkEscrowConfigured() &&
      body.signature !== b.depositTxSig &&
      body.signature !== b.releaseTxSig
    ) {
      try {
        const posterWallet = b.poster.embeddedWalletAddress ?? b.poster.walletAddress ?? undefined;
        const verified = await verifyBountyProgramTx(body.signature, id, "refund", { posterWallet });
        if (verified.ok) {
          await prisma.bounty.updateMany({
            where: { id, refundTxSig: null },
            data: { refundTxSig: verified.signature },
          });
        }
      } catch (e) {
        // Best effort — the row is already settled either way.
        console.warn(`[bagwork/cancel] refundTxSig backfill failed for ${id}:`, e);
      }
    }
    return NextResponse.json({ error: "ALREADY_SETTLED" }, { status: 409 });
  }
  if (b.status !== "OPEN") return NextResponse.json({ error: "BAD_STATE" }, { status: 409 });

  // On-chain refund is gated on REAL custody (depositTxSig) — a DEMO_MODE row
  // (FUNDED with no deposit sig) cancels DB-only even after deploy.
  const onChainFunded = isBagworkEscrowConfigured() && !!b.depositTxSig;
  const needsRefund = b.escrowStatus === "FUNDED";

  // ── A VERIFIED REFUND IS RECORDED EVEN WITH CLAIMS IN FLIGHT ──
  // The claims rule below is the PRODUCT's "no worker gets stiffed" guard,
  // and the preflight enforces it before the poster signs anything. But once
  // a poster arrives here with a refund signature, the chain has ALREADY
  // returned the money (the program allows it whenever approved == paid).
  // Refusing at that point left the row OPEN/FUNDED over an empty escrow —
  // the board advertising money that no longer exists, workers claiming it,
  // approve failing with WrongState. So a signature-carrying POST skips the
  // claims check, verifies the refund, and records the truth; live claims
  // are closed out with a reason (below) instead of left hanging.
  const recordingRefund = needsRefund && onChainFunded && !!body.signature && body.preflight !== true;
  if (b._count.claims > 0 && !recordingRefund) {
    return NextResponse.json(
      {
        error: "CLAIMS_IN_FLIGHT",
        message:
          "Workers are on this bounty — review and decline submissions you won't approve, or wait for active workers to finish or abandon.",
      },
      { status: 409 }
    );
  }

  // ── PREFLIGHT: ANSWER "MAY I CANCEL?" WITHOUT WRITING ANYTHING ──
  // The client used to sign and CONFIRM ixRefund — emptying the escrow — and
  // only then POST here. So the "no worker gets stiffed" rule above existed
  // solely in Postgres while the program lets a poster refund whenever nobody
  // is approved. `canCancel` came from the last refetch and the board has no
  // polling at all, so an open tab's claim count is arbitrarily stale.
  //
  // The failure that produced: worker W claims while the poster's refund is
  // confirming; this route then 409s BEFORE any write, leaving the row
  // OPEN/FUNDED with refundTxSig null — the board advertising escrow that no
  // longer exists, further workers free to claim it, and approve failing with
  // WrongState.
  //
  // Asking first costs one round trip and closes the window to the few hundred
  // milliseconds between this check and the signature, instead of the whole
  // lifetime of a stale tab.
  if (body.preflight === true) {
    return NextResponse.json({ ok: true, needsRefund: b.escrowStatus === "FUNDED" });
  }

  let refundTxSig: string | null = null;

  // ── AN "UNFUNDED" ROW MAY STILL HAVE MONEY ON CHAIN ──
  // needsRefund is decided purely from the DB mirror, and that mirror can be
  // wrong in the one direction that costs the poster: create_bounty starts
  // custody atomically, but verifyBountyDeposit can fail transiently —
  // getParsedTransaction returns null on a lagging RPC, or getConnection
  // throws — leaving the row UNFUNDED with depositTxSig null while the escrow
  // vault is funded.
  //
  // Cancelling then CLOSED the recovery route: GET .../escrow refuses a row
  // that is not OPEN, and BountyCard only renders Fund now / Cancel while
  // OPEN. The funds are not lost — the program lets the poster call refund
  // unilaterally — but only from outside the product, which is not a recovery
  // path anyone will find.
  //
  // So ask the chain before believing the mirror. A read failure does NOT
  // block the cancel: an unreachable RPC is not evidence of a deposit, and
  // refusing on it would strand every cancel behind an outage.
  if (!needsRefund && isBagworkEscrowConfigured()) {
    try {
      const vault = deriveBountyEscrow(id);
      const info = await getConnection().getAccountInfo(vault, "confirmed");
      if (info && info.owner.equals(BAGWORK_ESCROW_PROGRAM_ID)) {
        return NextResponse.json(
          {
            error: "DEPOSIT_LANDED",
            message:
              "A deposit for this bounty is already on chain. Refresh and confirm it — cancelling now would strand the funds.",
          },
          { status: 409 }
        );
      }
    } catch (e) {
      console.warn(
        `[bagwork/cancel] could not check the escrow vault for ${id}; ` +
          `allowing the cancel rather than blocking on an RPC failure.`,
        e
      );
    }
  }

  if (needsRefund && onChainFunded) {
    if (!body.signature) return NextResponse.json({ error: "SIGNATURE_REQUIRED" }, { status: 400 });
    // The bounty's public deposit/release sigs must never double as refund proof.
    if (body.signature === b.depositTxSig || body.signature === b.releaseTxSig) {
      return NextResponse.json({ error: "SIGNATURE_REUSED" }, { status: 400 });
    }
    // Bind the refund sig to this bounty's poster (the program's only allowed
    // refund destination) so a stray refund tx can't stand in as proof.
    const posterWallet = b.poster.embeddedWalletAddress ?? b.poster.walletAddress ?? undefined;
    const verified = await verifyBountyProgramTx(body.signature, id, "refund", { posterWallet });
    if (!verified.ok) {
      return NextResponse.json({ error: verified.error, message: verified.message }, { status: verified.status });
    }
    refundTxSig = verified.signature;
    // Reaching here means the chain has ALREADY returned the money. The
    // write below records it whatever the claim state (see the
    // recordingRefund note above); only a row that is no longer OPEN, or a
    // signature already recorded (P2002), stops it.
  } else if (needsRefund && !onChainFunded && !DEMO_MODE) {
    return NextResponse.json(
      { error: "ESCROW_NOT_DEPLOYED", message: "Refund is unavailable until the escrow program is deployed." },
      { status: 503 }
    );
  }

  try {
    if (refundTxSig) {
      // Money already returned on chain — record it. Guarded only on the row
      // still being OPEN; any ACTIVE/SUBMITTED claim is closed out so no
      // worker keeps working against an escrow that is now empty.
      const done = await prisma.$transaction(async (tx) => {
        const flipped = await tx.bounty.updateMany({
          where: { id, status: "OPEN" },
          data: { status: "CANCELED", escrowStatus: "REFUNDED", refundTxSig },
        });
        if (flipped.count === 0) return false;
        await tx.bountyClaim.updateMany({
          where: { bountyId: id, status: { in: ["ACTIVE", "SUBMITTED"] } },
          data: { status: "ABANDONED", abandonReason: "The poster refunded the escrow and closed this bounty." },
        });
        return true;
      });
      if (!done) {
        return NextResponse.json({ error: "BAD_STATE", message: "This bounty is no longer open." }, { status: 409 });
      }
    } else {
      // Guarded write: only lands if the row is STILL open with nothing in
      // flight, so a concurrent claim can't be stomped into a CANCELED bounty.
      const flipped = await prisma.bounty.updateMany({
        where: {
          id,
          status: "OPEN",
          claims: { none: { status: { in: ["ACTIVE", "SUBMITTED", "APPROVED"] } } },
        },
        data: {
          status: "CANCELED",
          escrowStatus: needsRefund ? "REFUNDED" : b.escrowStatus,
          refundTxSig,
        },
      });
      if (flipped.count === 0) {
        return NextResponse.json({ error: "BAD_STATE", message: "Someone claimed it first." }, { status: 409 });
      }
    }
  } catch (err) {
    console.error("[bagwork/cancel] failed:", err instanceof Error ? err.message : err);
    // Only a UNIQUE violation on refundTxSig (P2002) means this refund was
    // already recorded. Everything else — a dropped connection, a timeout —
    // used to come back as the same ALREADY_SETTLED, which the client treats
    // as success and so DELETED its only copy of the refund signature while
    // the row stayed OPEN/FUNDED. Answer 500 so the retry path keeps it.
    // Same split as redeem and escrow/confirm.
    const code =
      typeof err === "object" && err !== null && "code" in err
        ? (err as { code?: string }).code
        : undefined;
    if (code === "P2002") {
      return NextResponse.json({ error: "ALREADY_SETTLED" }, { status: 409 });
    }
    return NextResponse.json(
      {
        error: "SETTLE_FAILED",
        message: "Couldn't record the cancel just now. Your refund is safe — retry in a moment.",
      },
      { status: 500 }
    );
  }

  return NextResponse.json({ ok: true, refundTxSig });
}
