// POST /api/predictions/escrow/bets
//
// Records a parimutuel bet AFTER its on-chain `place_bet` lands, and refreshes
// the market's cached pools from chain. The client signs the deposit in the
// user's wallet, then calls this with { signature, escrowAddress } (+ optional
// side/userWallet/stakeRaw HINTS). Nothing financial is trusted from the
// request body:
//   - bettor / market / position / side / per-bet amount are decoded from the
//     confirmed place_bet transaction itself (verifyPlaceBetTx),
//   - the bettor must have SIGNED that tx AND be a wallet on the
//     authenticated user's account (no mirroring someone else's bet),
//   - hints, when present, must match chain truth or the mirror rejects,
//   - pools are re-read from the Market PDA,
//   - depositTxHash is unique, so a signature can only ever be mirrored once.

import { NextResponse } from "next/server";
import { Connection, PublicKey } from "@solana/web3.js";
import { Prisma } from "@prisma/client";
import { requireUser } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import {
  derivePosition,
  decodeMarket,
  decodePosition,
  Side,
} from "@/lib/escrow/programs";
import { verifyPlaceBetTx } from "@/lib/escrow/verifyTx";
import { rateLimit, rateLimited } from "@/lib/rateLimit";
import { SOLANA_RPC_URL } from "@/lib/solanaConfig";

// Server-only override first, else the centralized network-aware endpoint.
// NOT a hardcoded cluster: a deployment that sets only the NEXT_PUBLIC_* vars
// would otherwise have clients transacting on the configured cluster while
// this route verified their signatures against public devnet.
const RPC = process.env.SOLANA_RPC_URL || SOLANA_RPC_URL;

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

  // Every attempt costs a tx fetch plus two account reads BEFORE the dedupe
  // can reject it, so replaying signatures is a cheap way to burn the app's
  // RPC quota. A real bettor signs a wallet tx per bet — this is far above
  // that rate and only bounds a looping client.
  const gate = rateLimit(`escrow:bet:${user.id}`, {
    max: 60,
    windowMs: 60 * 1000,
  });
  if (!gate.ok) return rateLimited(gate.retryAfterMs);

  let body: Record<string, unknown>;
  try {
    body = ((await req.json()) ?? {}) as Record<string, unknown>;
  } catch {
    return NextResponse.json({ error: "INVALID_JSON" }, { status: 400 });
  }

  const escrowAddress =
    typeof body.escrowAddress === "string" ? body.escrowAddress : "";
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

  const market = await prisma.predictionMarket.findUnique({
    where: { escrowAddress },
    include: { outcomes: { orderBy: { order: "asc" } } },
  });
  if (!market) {
    return NextResponse.json({ error: "MARKET_NOT_FOUND" }, { status: 404 });
  }
  const currency = market.currency ?? "SOL";

  // Idempotent on depositTxHash — a signature mirrors at most one bet row.
  const dup = await prisma.predictionBet.findUnique({
    where: { depositTxHash: signature },
    select: { id: true },
  });
  if (dup) {
    return NextResponse.json({ ok: true, betId: dup.id, deduped: true });
  }

  // ── Chain truth: decode the place_bet tx itself. Bettor, market, position,
  // side, and the PER-BET amount all come from the confirmed instruction —
  // never from the request. Fail closed on RPC errors.
  const connection = new Connection(RPC, "confirmed");
  const verified = await verifyPlaceBetTx(connection, signature);
  if (!verified.ok) {
    return NextResponse.json(
      { error: verified.error, message: verified.message },
      { status: verified.status }
    );
  }
  const { bettor, side: sideStr, amountRaw } = verified;

  if (!verified.market.equals(marketPda)) {
    return NextResponse.json(
      {
        error: "MARKET_MISMATCH",
        message: "Transaction bet on a different market than escrowAddress.",
      },
      { status: 400 }
    );
  }
  // The bettor wallet must belong to the authenticated user — otherwise any
  // account could mirror someone else's on-chain bet as its own.
  const myWallets = [user.embeddedWalletAddress, user.walletAddress].filter(
    (w): w is string => typeof w === "string" && w.length > 0
  );
  if (!myWallets.includes(bettor.toBase58())) {
    return NextResponse.json(
      {
        error: "WALLET_NOT_LINKED",
        message:
          "The transaction's bettor wallet is not linked to your account.",
      },
      { status: 403 }
    );
  }
  // Position PDA consistency: the tx's position account must be the canonical
  // PDA for (market, bettor, side).
  const [positionPda] = derivePosition(marketPda, bettor, sideStr);
  if (!verified.position.equals(positionPda)) {
    return NextResponse.json(
      { error: "POSITION_MISMATCH", message: "Position PDA does not match." },
      { status: 400 }
    );
  }
  // Optional client hints — allowed, but they must agree with chain truth.
  if ((body.side === "YES" || body.side === "NO") && body.side !== sideStr) {
    return NextResponse.json(
      { error: "SIDE_MISMATCH", message: "Hinted side differs from the tx." },
      { status: 400 }
    );
  }
  if (typeof body.userWallet === "string" && body.userWallet.length > 0) {
    if (body.userWallet !== bettor.toBase58()) {
      return NextResponse.json(
        {
          error: "USER_WALLET_MISMATCH",
          message: "Hinted wallet differs from the tx signer.",
        },
        { status: 400 }
      );
    }
  }
  if (body.stakeRaw != null) {
    let hinted: bigint | null = null;
    try {
      hinted = BigInt(String(body.stakeRaw));
    } catch {
      hinted = null;
    }
    if (hinted != null && hinted !== amountRaw) {
      return NextResponse.json(
        {
          error: "STAKE_MISMATCH",
          message: "Hinted stake differs from the on-chain amount.",
        },
        { status: 400 }
      );
    }
  }

  const outcome =
    market.outcomes.find((o) =>
      sideStr === "YES"
        ? o.label.toLowerCase() === "yes"
        : o.label.toLowerCase() === "no"
    ) ?? market.outcomes[0];
  if (!outcome) {
    return NextResponse.json({ error: "OUTCOME_NOT_FOUND" }, { status: 500 });
  }

  // Re-read on-chain pools + the bettor's Position for cross-checks and the
  // cached-pool refresh. Fail closed: an RPC error rejects the mirror rather
  // than recording an unverified stake.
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
  // Pools are chain truth (see the route header) — never a local estimate.
  // Deriving them from the cached row + this stake would silently persist a
  // wrong pot whenever the Market read came back empty, and nothing later
  // repairs it. Fail closed instead; the caller can retry the mirror.
  if (!onchain) {
    return NextResponse.json(
      { error: "VERIFICATION_UNAVAILABLE", message: "Market account unreadable." },
      { status: 502 }
    );
  }
  if (position.side !== (sideStr === "YES" ? Side.YES : Side.NO)) {
    return NextResponse.json({ error: "SIDE_MISMATCH" }, { status: 409 });
  }
  if (!position.user.equals(bettor) || position.amount < amountRaw) {
    return NextResponse.json(
      { error: "POSITION_MISMATCH", message: "Position does not cover the tx." },
      { status: 409 }
    );
  }

  // The persisted stake is THIS transaction's amount (per-bet delta from the
  // instruction). Position.amount is cumulative per side, so using it here
  // would double-count repeat bets and let re-mirrors inflate volume.
  const stakeRaw = amountRaw;
  const stakeTokens = rawToTokens(stakeRaw, currency);
  const poolYes = onchain.poolYes;
  const poolNo = onchain.poolNo;

  try {
    // One statement. The row and the market aggregates it feeds have to land
    // together: the depositTxHash dedupe above short-circuits every retry of
    // this signature, so a bet written without its pool/volume/betCount
    // refresh would never be repaired.
    const bet = await prisma.$transaction(async (tx) => {
      const created = await tx.predictionBet.create({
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
      await tx.predictionMarket.update({
        where: { id: market.id },
        data: {
          poolYesRaw: poolYes,
          poolNoRaw: poolNo,
          totalPotRaw: poolYes + poolNo,
          volumeUsdc: { increment: stakeTokens },
          betCount: { increment: 1 },
        },
      });

      return created;
    });

    return NextResponse.json({
      ok: true,
      betId: bet.id,
      poolYesRaw: poolYes.toString(),
      poolNoRaw: poolNo.toString(),
    });
  } catch (err) {
    if (
      err instanceof Prisma.PrismaClientKnownRequestError &&
      err.code === "P2002"
    ) {
      const target = Array.isArray(err.meta?.target)
        ? (err.meta.target as string[]).join(",")
        : String(err.meta?.target ?? "");
      if (target.includes("depositTxHash")) {
        // Lost a race with a concurrent mirror of the same signature — the
        // winner already recorded it, so this is a dedupe, not a failure.
        const winner = await prisma.predictionBet.findUnique({
          where: { depositTxHash: signature },
          select: { id: true },
        });
        return NextResponse.json({
          ok: true,
          betId: winner?.id ?? null,
          deduped: true,
        });
      }
      if (target.includes("betPda")) {
        // Second bet on the same side hits the (legacy) unique betPda index.
        // The pending migration drops that constraint — until it's applied,
        // report honestly instead of a generic 500.
        return NextResponse.json(
          {
            error: "POSITION_ALREADY_MIRRORED",
            message:
              "A bet row already exists for this position PDA; repeat same-side bets need the betPda-unique-drop migration.",
          },
          { status: 409 }
        );
      }
    }
    return NextResponse.json(
      {
        error: "PERSIST_FAILED",
        message: err instanceof Error ? err.message : "unknown",
      },
      { status: 500 }
    );
  }
}
