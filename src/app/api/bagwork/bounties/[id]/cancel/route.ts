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

  const gate = rateLimit(`bagwork:cancel:${user.id}`, { max: 30, windowMs: 60_000 });
  if (!gate.ok) return rateLimited(gate.retryAfterMs);

  const b = await prisma.bounty.findUnique({
    where: { id },
    select: {
      status: true,
      escrowStatus: true,
      posterUserId: true,
      depositTxSig: true,
      releaseTxSig: true,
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
  if (b.status !== "OPEN") return NextResponse.json({ error: "BAD_STATE" }, { status: 409 });
  if (b._count.claims > 0) {
    return NextResponse.json(
      { error: "CLAIMS_IN_FLIGHT", message: "Workers are on this bounty — wait for them to finish or abandon." },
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

  // On-chain refund is gated on REAL custody (depositTxSig) — a DEMO_MODE row
  // (FUNDED with no deposit sig) cancels DB-only even after deploy.
  const onChainFunded = isBagworkEscrowConfigured() && !!b.depositTxSig;
  let refundTxSig: string | null = null;
  const needsRefund = b.escrowStatus === "FUNDED";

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
    // Reaching here means the chain has ALREADY returned the money, and the
    // write below INTENDS to record that. It is not unconditional, and the
    // residual is the point:
    //   • the claims check at the top of this handler runs BEFORE any
    //     signature is read, so a poster who preflighted, signed + confirmed
    //     the refund, and only then POSTed here is 409'd CLAIMS_IN_FLIGHT
    //     with the money already back in their wallet;
    //   • the guarded updateMany below can still match 0 rows and 409.
    // Either way the escrow is empty on chain while the row stays OPEN/FUNDED
    // with refundTxSig null — the state the preflight above narrows but does
    // not close, and nothing reconciles it (bagwork's only cron is reopen).
    // Closing it means recording a verified refund even when the cancel
    // itself is refused; that does not exist today.
  } else if (needsRefund && !onChainFunded && !DEMO_MODE) {
    return NextResponse.json(
      { error: "ESCROW_NOT_DEPLOYED", message: "Refund is unavailable until the escrow program is deployed." },
      { status: 503 }
    );
  }

  try {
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
  } catch (err) {
    console.error("[bagwork/cancel] failed:", err instanceof Error ? err.message : err);
    return NextResponse.json({ error: "ALREADY_SETTLED" }, { status: 409 });
  }

  return NextResponse.json({ ok: true, refundTxSig });
}
