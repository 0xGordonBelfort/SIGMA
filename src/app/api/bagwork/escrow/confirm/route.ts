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
    await prisma.bounty.update({
      where: { id: bounty.id },
      data: { escrowStatus: "FUNDED", depositTxSig: verified.signature },
    });
  } catch (err) {
    console.error("[bagwork/escrow/confirm] failed:", err instanceof Error ? err.message : err);
    return NextResponse.json({ error: "SIGNATURE_ALREADY_USED" }, { status: 409 });
  }

  return NextResponse.json({ ok: true });
}
