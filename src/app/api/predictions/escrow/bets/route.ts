// POST /api/predictions/escrow/bets
//
// Records a parimutuel bet AFTER its on-chain `place_bet` lands, and refreshes
// the market's cached pools from chain. The client signs the deposit in the
// user's wallet, then calls this with { signature, marketId, side, stakeRaw }.

import { NextResponse } from "next/server";
import { Connection, PublicKey } from "@solana/web3.js";
import { requireUser } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { derivePosition, decodeMarket } from "@/lib/escrow/programs";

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
  const stakeRaw = (() => {
    try {
      return BigInt(String(body.stakeRaw ?? "0"));
    } catch {
      return 0n;
    }
  })();
  const signature = typeof body.signature === "string" ? body.signature : null;
  let marketPda: PublicKey;
  try {
    marketPda = new PublicKey(escrowAddress);
  } catch {
    return NextResponse.json({ error: "BAD_ESCROW_ADDRESS" }, { status: 400 });
  }
  if (stakeRaw <= 0n) {
    return NextResponse.json({ error: "BAD_INPUT" }, { status: 400 });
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

  // Re-read on-chain pools (authoritative).
  const connection = new Connection(RPC, "confirmed");
  const acc = await connection.getAccountInfo(marketPda, "confirmed");
  const onchain = acc ? decodeMarket(acc.data) : null;

  const [positionPda] = derivePosition(marketPda, userWallet, sideStr);

  const stakeTokens = rawToTokens(stakeRaw, currency);

  try {
    // Idempotent on depositTxHash.
    if (signature) {
      const dup = await prisma.predictionBet.findUnique({
        where: { depositTxHash: signature },
        select: { id: true },
      });
      if (dup) {
        return NextResponse.json({ ok: true, betId: dup.id, deduped: true });
      }
    }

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
