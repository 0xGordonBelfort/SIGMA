import { NextResponse } from "next/server";
import { z } from "zod";
import { requireUser } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { verifyBountyDeposit } from "@/lib/bagwork/escrow";

export const dynamic = "force-dynamic";

const ConfirmSchema = z.object({
  bountyId: z.string().min(1).max(60),
  signature: z.string().min(32).max(120),
});

// POST /api/bagwork/escrow/confirm — step 2 of create. After the poster funds
// the escrow vault client-side, the client posts the confirmed signature
// here. The server re-derives the deposit from chain truth (verifyBountyDeposit:
// tx landed, references bounty-escrow, signed by the poster wallet), then flips
// the bounty UNFUNDED → FUNDED (→ listed). depositTxSig is @unique so a
// signature can fund at most one bounty.
export async function POST(req: Request) {
  let user;
  try {
    user = await requireUser();
  } catch {
    return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });
  }

  let body: z.infer<typeof ConfirmSchema>;
  try {
    body = ConfirmSchema.parse(await req.json());
  } catch {
    return NextResponse.json({ error: "INVALID_BODY" }, { status: 400 });
  }

  const [bounty, poster] = await Promise.all([
    prisma.bounty.findUnique({
      where: { id: body.bountyId },
      select: {
        id: true,
        posterUserId: true,
        escrowStatus: true,
        rewardRaw: true,
        rewardMint: true,
        winners: true,
      },
    }),
    prisma.user.findUnique({
      where: { id: user.id },
      select: { embeddedWalletAddress: true, walletAddress: true },
    }),
  ]);

  if (!bounty) return NextResponse.json({ error: "NOT_FOUND" }, { status: 404 });
  if (bounty.posterUserId !== user.id) return NextResponse.json({ error: "NOT_POSTER" }, { status: 403 });
  if (bounty.escrowStatus === "FUNDED") return NextResponse.json({ ok: true, alreadyFunded: true });
  if (bounty.escrowStatus !== "UNFUNDED") return NextResponse.json({ error: "BAD_STATE" }, { status: 409 });

  const posterWallet = poster?.embeddedWalletAddress ?? poster?.walletAddress;
  if (!posterWallet) return NextResponse.json({ error: "NO_WALLET" }, { status: 400 });

  // Full instruction-decode verify: exact amount (base units), winner count
  // and mint must match the DB row — an under-funded or mis-configured
  // deposit can never flip this bounty FUNDED.
  const verified = await verifyBountyDeposit(body.signature, {
    posterWallet,
    bountyId: bounty.id,
    amountRaw: bounty.rewardRaw,
    winners: bounty.winners,
    mint: bounty.rewardMint,
  });
  if (!verified.ok) {
    return NextResponse.json({ error: verified.error, message: verified.message }, { status: verified.status });
  }

  try {
    // Guarded write, like every other bagwork mutation (cancel, redeem,
    // claim): the row must STILL be the open, unfunded bounty we verified
    // against. The read above checks escrowStatus but not `status`, and a
    // cancel of an UNFUNDED bounty leaves escrowStatus UNFUNDED while setting
    // status CANCELED — so an unguarded update here marks a canceled listing
    // FUNDED, a row the board hides with real money still in the escrow PDA.
    const flipped = await prisma.bounty.updateMany({
      where: { id: bounty.id, status: "OPEN", escrowStatus: "UNFUNDED" },
      data: { escrowStatus: "FUNDED", depositTxSig: verified.signature },
    });
    if (flipped.count === 0) {
      // Either a sibling request already banked THIS signature (idempotent
      // success — do not report it as a failure), or the listing is no longer
      // open, in which case the deposit is on chain and only the program's
      // poster-signed refund can return it.
      const current = await prisma.bounty.findUnique({
        where: { id: bounty.id },
        select: { escrowStatus: true, depositTxSig: true },
      });
      if (current?.escrowStatus === "FUNDED" && current.depositTxSig === verified.signature) {
        return NextResponse.json({ ok: true, alreadyFunded: true });
      }
      return NextResponse.json(
        {
          error: "BAD_STATE",
          message: "This bounty is no longer open, so the deposit can't be recorded against it.",
        },
        { status: 409 }
      );
    }
  } catch (err) {
    console.error("[bagwork/escrow/confirm] failed:", err instanceof Error ? err.message : err);
    // Only a UNIQUE violation on depositTxSig (P2002) means this signature
    // really did already fund a bounty. Everything else — a dropped
    // connection, a timeout, any transient failure — used to be reported as
    // the same terminal 409, telling the poster their CONFIRMED deposit was
    // permanently consumed while the escrow PDA stayed funded and the row
    // stayed UNFUNDED, so they stopped retrying. Surface those as 500 so the
    // client's retry path (it keeps the signature in state + localStorage)
    // actually runs. Same split as bounties/[id]/redeem's settle catch.
    const code =
      typeof err === "object" && err !== null && "code" in err
        ? (err as { code?: string }).code
        : undefined;
    if (code === "P2002") {
      return NextResponse.json({ error: "SIGNATURE_ALREADY_USED" }, { status: 409 });
    }
    return NextResponse.json(
      {
        error: "CONFIRM_FAILED",
        message:
          "Couldn't record the deposit just now. Your funds are safe on-chain — retry in a moment.",
      },
      { status: 500 }
    );
  }

  return NextResponse.json({ ok: true });
}
