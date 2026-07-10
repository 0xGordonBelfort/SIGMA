import { NextResponse } from "next/server";
import { z } from "zod";
import { requireUser } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { isAdminUser } from "@/lib/admin";
import { rateLimit, rateLimited } from "@/lib/rateLimit";
import { DEMO_MODE } from "@/lib/demoMode";
import { isBagworkEscrowConfigured, verifyBountyProgramTx } from "@/lib/bagwork/escrow";

export const dynamic = "force-dynamic";

const CancelSchema = z.object({
  // Present once the escrow program is deployed: the confirmed refund tx.
  signature: z.string().min(32).max(120).optional(),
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

  // On-chain refund is gated on REAL custody (depositTxSig) — a DEMO_MODE row
  // (FUNDED with no deposit sig) cancels DB-only even after deploy.
  const onChainFunded = isBagworkEscrowConfigured() && !!b.depositTxSig;
  let refundTxSig: string | null = null;
  const needsRefund = b.escrowStatus === "FUNDED";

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
