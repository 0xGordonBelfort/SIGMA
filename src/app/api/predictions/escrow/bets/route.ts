// POST /api/predictions/escrow/bets
//
// Records a parimutuel bet AFTER its on-chain `place_bet` lands, and refreshes
// the market's cached pools from chain. The client signs the deposit in the
// user's wallet, then calls this with { signature, escrowAddress, side,
// userWallet }. The persisted stake/side come from the on-chain Position
// account, never from the request body.

import { NextResponse } from "next/server";
import { Connection, PublicKey } from "@solana/web3.js";
import { requireUser } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import {
  derivePosition,
  decodeMarket,
  decodePosition,
  Side,
} from "@/lib/escrow/programs";

const RPC = process.env.SOLANA_RPC_URL ?? "https://api.devnet.solana.com";

function rawToTokens(raw: bigint, currency: string): number {
  return Number(raw) / (currency === "USDC" ? 1e6 : 1e9);
}

export async function POST(req: Request) {
  let user;
  try {
    user = await requireUser();
  } catch {
    return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });
  }

  let body: Record<string, unknown>;
  try {
    body = ((await req.json()) ?? {}) as Record<string, unknown>;
  } catch {
    return NextResponse.json({ error: "INVALID_JSON" }, { status: 400 });
  }

  const escrowAddress =
    typeof body.escrowAddress === "string" ? body.escrowAddress : "";
  const sideStr = body.side === "NO" ? "NO" : "YES";
  const signature = typeof body.signature === "string" ? body.signature : null;
  let marketPda: PublicKey;
  try {
    marketPda = new PublicKey(escrowAddress);
  } catch {
    return NextResponse.json({ error: "BAD_ESCROW_ADDRESS" }, { status: 400 });
  }
  if (!signature) {
    return NextResponse.json({ error: "SIGNATURE_REQUIRED" }, { status: 400 });
  }
  // The bettor's wallet is required to derive the correct Position PDA — no
  // silent fallback to a placeholder key (which would store a wrong betPda).
  let userWallet: PublicKey;
  try {
    userWallet = new PublicKey(String(body.userWallet ?? ""));
  } catch {
    return NextResponse.json({ error: "MISSING_USER_WALLET" }, { status: 400 });
  }

  const market = await prisma.predictionMarket.findUnique({
    where: { escrowAddress },
    include: { outcomes: { orderBy: { order: "asc" } } },
  });
  if (!market) {
    return NextResponse.json({ error: "MARKET_NOT_FOUND" }, { status: 404 });
  }
  const currency = market.currency ?? "SOL";
  const outcome =
    market.outcomes.find((o) =>
      sideStr === "YES"
        ? o.label.toLowerCase() === "yes"
        : o.label.toLowerCase() === "no"
    ) ?? market.outcomes[0];
  if (!outcome) {
    return NextResponse.json({ error: "OUTCOME_NOT_FOUND" }, { status: 500 });
  }

  // Idempotent on depositTxHash.
  const dup = await prisma.predictionBet.findUnique({
    where: { depositTxHash: signature },
    select: { id: true },
  });
  if (dup) {
    return NextResponse.json({ ok: true, betId: dup.id, deduped: true });
  }

  // Re-read on-chain pools + the bettor's Position (authoritative). Fail
  // closed: an RPC error rejects the mirror rather than recording an
  // unverified stake.
  const connection = new Connection(RPC, "confirmed");
  const [positionPda] = derivePosition(marketPda, userWallet, sideStr);
  let onchain: ReturnType<typeof decodeMarket>;
  let position: ReturnType<typeof decodePosition>;
  try {
    const [marketAcc, positionAcc] = await Promise.all([
      connection.getAccountInfo(marketPda, "confirmed"),
      connection.getAccountInfo(positionPda, "confirmed"),
    ]);
    onchain = marketAcc ? decodeMarket(marketAcc.data) : null;
    position = positionAcc ? decodePosition(positionAcc.data) : null;
  } catch {
    return NextResponse.json(
      { error: "VERIFICATION_UNAVAILABLE" },
      { status: 502 }
    );
  }
  if (!position) {
    return NextResponse.json({ error: "POSITION_NOT_FOUND" }, { status: 402 });
  }
  if (position.side !== (sideStr === "YES" ? Side.YES : Side.NO)) {
    return NextResponse.json({ error: "SIDE_MISMATCH" }, { status: 409 });
  }

  // The on-chain Position amount (cumulative per side) is the persisted stake.
  const stakeRaw = position.amount;
  const stakeTokens = rawToTokens(stakeRaw, currency);

  try {
    const bet = await prisma.predictionBet.create({
      data: {
        marketId: market.id,
        outcomeId: outcome.id,
        userId: user.id,
        // AMM columns are non-null — fill with parimutuel stand-ins.
        stakeUsdc: stakeTokens,
        priceAtBet: 0.5,
        shares: 0,
        // Parimutuel fields.
        side: sideStr,
        currency: currency as "SOL" | "USDC",
        stakeRaw,
        depositTxHash: signature,
        betPda: positionPda.toBase58(),
      },
      select: { id: true },
    });

    // Refresh cached pools + volume.
    const poolYes = onchain ? onchain.poolYes : market.poolYesRaw + (sideStr === "YES" ? stakeRaw : 0n);
    const poolNo = onchain ? onchain.poolNo : market.poolNoRaw + (sideStr === "NO" ? stakeRaw : 0n);
    await prisma.predictionMarket.update({
      where: { id: market.id },
      data: {
        poolYesRaw: poolYes,
        poolNoRaw: poolNo,
        totalPotRaw: poolYes + poolNo,
        volumeUsdc: { increment: stakeTokens },
        betCount: { increment: 1 },
      },
    });

    return NextResponse.json({
      ok: true,
      betId: bet.id,
      poolYesRaw: poolYes.toString(),
      poolNoRaw: poolNo.toString(),
    });
  } catch (err) {
    return NextResponse.json(
      {
        error: "PERSIST_FAILED",
        message: err instanceof Error ? err.message : "unknown",
      },
      { status: 500 }
    );
  }
}
