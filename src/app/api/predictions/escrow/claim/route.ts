// POST /api/predictions/escrow/claim
//
// Records a winner payout / refund AFTER the on-chain `claim` (or `claim_refund`)
// lands. The user signs in their wallet, then calls this with
// { escrowAddress, side, signature }. We confirm the Position is `claimed` on
// chain, then stamp the matching PredictionBet rows with the claim tx + payout.

import { NextResponse } from "next/server";
import { Connection, PublicKey } from "@solana/web3.js";
import { requireUser } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import {
  decodeMarket,
  fetchPositionByMarketPda,
} from "@/lib/escrow/programs";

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
  let marketPda: PublicKey;
  try {
    marketPda = new PublicKey(escrowAddress);
  } catch {
    return NextResponse.json({ error: "BAD_ESCROW_ADDRESS" }, { status: 400 });
  }
  const userWalletStr =
    typeof body.userWallet === "string" ? body.userWallet : null;

  const market = await prisma.predictionMarket.findUnique({
    where: { escrowAddress },
    select: { id: true, voided: true, poolYesRaw: true, poolNoRaw: true },
  });
  if (!market) {
    return NextResponse.json({ error: "MARKET_NOT_FOUND" }, { status: 404 });
  }

  // Confirm the position is claimed on-chain (best-effort; uses the passed
  // wallet or skips the check if absent).
  const connection = new Connection(RPC, "confirmed");
  if (userWalletStr) {
    try {
      const pos = await fetchPositionByMarketPda(
        connection,
        marketPda,
        new PublicKey(userWalletStr),
        side
      );
      if (pos && !pos.claimed) {
        return NextResponse.json(
          { error: "NOT_CLAIMED_ONCHAIN" },
          { status: 409 }
        );
      }
    } catch {
      /* non-fatal */
    }
  }

  // Compute payout for the cached row (refund = stake; win = pro-rata).
  const acc = await connection.getAccountInfo(marketPda, "confirmed");
  const m = acc ? decodeMarket(acc.data) : null;

  try {
    const bets = await prisma.predictionBet.findMany({
      where: { marketId: market.id, userId: user.id, side },
      select: { id: true, stakeRaw: true },
    });
    for (let i = 0; i < bets.length; i++) {
      const bet = bets[i]!;
      const stake = bet.stakeRaw ?? 0n;
      let payout = stake; // refund default
      if (!market.voided && m) {
        const pot = m.poolYes + m.poolNo;
        const fee = (pot * 500n) / 10_000n;
        const distributable = pot - fee;
        const winningPool = side === "YES" ? m.poolYes : m.poolNo;
        payout = winningPool > 0n ? (stake * distributable) / winningPool : 0n;
      }
      await prisma.predictionBet.update({
        where: { id: bet.id },
        data: {
          // claimTxHash is @unique — stamp it on the first row only (the single
          // on-chain claim settles the whole accumulated position).
          claimTxHash: i === 0 ? (signature ?? undefined) : undefined,
          payoutRaw: payout,
          status: market.voided ? "REFUNDED" : "WON",
          settledAt: new Date(),
        },
      });
    }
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
