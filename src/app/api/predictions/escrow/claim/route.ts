// POST /api/predictions/escrow/claim
//
// Records a winner payout / refund AFTER the on-chain `claim` (or `claim_refund`)
// lands. The user signs in their wallet, then calls this with
// { escrowAddress, side, signature }. The chain is the source of truth: the
// stored Position PDA (written by the bets mirror) must show `claimed = true`
// before we stamp the matching PredictionBet rows with the claim tx + payout.

import { NextResponse } from "next/server";
import { Connection, PublicKey } from "@solana/web3.js";
import { requireUser } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { decodePosition } from "@/lib/escrow/programs";

const RPC = process.env.SOLANA_RPC_URL ?? "https://api.devnet.solana.com";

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
  const side = body.side === "NO" ? "NO" : "YES";
  const signature = typeof body.signature === "string" ? body.signature : null;
  try {
    new PublicKey(escrowAddress);
  } catch {
    return NextResponse.json({ error: "BAD_ESCROW_ADDRESS" }, { status: 400 });
  }

  const market = await prisma.predictionMarket.findUnique({
    where: { escrowAddress },
    select: {
      id: true,
      status: true,
      voided: true,
      winningSide: true,
      poolYesRaw: true,
      poolNoRaw: true,
      platformFeeBps: true,
      creatorFeeBps: true,
    },
  });
  if (!market) {
    return NextResponse.json({ error: "MARKET_NOT_FOUND" }, { status: 404 });
  }

  // The DB row is mirrored from chain by the resolve route — a claim against a
  // market we haven't seen resolve is rejected (fail closed), never settled.
  if (!market.voided) {
    if (market.status !== "RESOLVED" || !market.winningSide) {
      return NextResponse.json(
        { error: "MARKET_NOT_RESOLVED" },
        { status: 409 }
      );
    }
    if (side !== market.winningSide) {
      return NextResponse.json({ error: "NOT_WINNING_SIDE" }, { status: 409 });
    }
  }

  const bets = await prisma.predictionBet.findMany({
    where: { marketId: market.id, userId: user.id, side },
    select: { id: true, betPda: true },
  });
  if (bets.length === 0) {
    return NextResponse.json({ error: "BET_NOT_FOUND" }, { status: 404 });
  }

  // The bettor's wallet/stake come from the stored Position PDA, never from
  // the request. Every row being settled must be `claimed` on chain.
  const connection = new Connection(RPC, "confirmed");
  const stakes = new Map<string, bigint>();
  for (const bet of bets) {
    if (!bet.betPda) {
      return NextResponse.json(
        { error: "NOT_CLAIMED_ONCHAIN" },
        { status: 402 }
      );
    }
    let pos: ReturnType<typeof decodePosition>;
    try {
      const acc = await connection.getAccountInfo(
        new PublicKey(bet.betPda),
        "confirmed"
      );
      pos = acc ? decodePosition(acc.data) : null;
    } catch {
      return NextResponse.json(
        { error: "VERIFICATION_UNAVAILABLE" },
        { status: 502 }
      );
    }
    if (!pos || !pos.claimed) {
      return NextResponse.json(
        { error: "NOT_CLAIMED_ONCHAIN" },
        { status: 402 }
      );
    }
    stakes.set(bet.id, pos.amount);
  }

  // Payout math mirrors the on-chain resolve/claim (programs/prediction-escrow
  // math.rs): two floored fee cuts off the pot, then pro-rata over the winning
  // pool. Pools + fee bps come from the market row mirrored at resolve time.
  const pot = market.poolYesRaw + market.poolNoRaw;
  const fee = market.voided
    ? 0n
    : (pot * BigInt(market.platformFeeBps)) / 10_000n +
      (pot * BigInt(market.creatorFeeBps)) / 10_000n;
  const distributable = pot - fee;
  const winningPool = side === "YES" ? market.poolYesRaw : market.poolNoRaw;

  const settledAt = new Date();
  try {
    await prisma.$transaction([
      ...bets.map((bet, i) => {
        const stake = stakes.get(bet.id) ?? 0n;
        const payout = market.voided
          ? stake // refund = full stake, no fee
          : winningPool > 0n
            ? (stake * distributable) / winningPool
            : 0n;
        return prisma.predictionBet.update({
          where: { id: bet.id },
          data: {
            // claimTxHash is @unique — stamp it on the first row only (the
            // single on-chain claim settles the whole accumulated position).
            claimTxHash: i === 0 ? (signature ?? undefined) : undefined,
            payoutRaw: payout,
            status: market.voided ? "REFUNDED" : "WON",
            settledAt,
          },
        });
      }),
      // Resolved markets: the caller's losing-side rows settle as LOST in the
      // same transaction (the resolve mirror bulk-marks them too; backstop for
      // markets resolved before it did).
      ...(market.voided
        ? []
        : [
            prisma.predictionBet.updateMany({
              where: {
                marketId: market.id,
                userId: user.id,
                side: side === "YES" ? "NO" : "YES",
                status: "OPEN",
              },
              data: { status: "LOST", payoutRaw: 0n, settledAt },
            }),
          ]),
    ]);
    return NextResponse.json({ ok: true, settled: bets.length });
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
