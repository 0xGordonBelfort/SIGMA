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
import {
  decodeMarket,
  decodePosition,
  MarketStatus,
  WinningSide,
} from "@/lib/escrow/programs";
import { verifyEscrowTxTouches } from "@/lib/escrow/verifyTx";
import { rateLimit, rateLimited } from "@/lib/rateLimit";
import { SOLANA_RPC_URL } from "@/lib/solanaConfig";

// Server-only override first, else the centralized network-aware endpoint.
// NOT a hardcoded cluster: a deployment that sets only the NEXT_PUBLIC_* vars
// would otherwise have users claiming on the configured cluster while this
// route read their Position PDAs (and verified the tx) on public devnet.
const RPC = process.env.SOLANA_RPC_URL || SOLANA_RPC_URL;

export async function POST(req: Request) {
  let user;
  try {
    user = await requireUser();
  } catch {
    return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });
  }

  // Each accepted POST fans out one RPC read per Position PDA plus a tx
  // fetch, and settles every bet row of the caller's on this market. A real
  // user claims a handful of markets at a time — requireUser alone is NOT a
  // rate limit against a client looping the mirror.
  const gate = rateLimit(`escrow:claim:${user.id}`, {
    max: 60,
    windowMs: 10 * 60 * 1000,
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
  const side = body.side === "NO" ? "NO" : "YES";
  const signature = typeof body.signature === "string" ? body.signature : null;
  let marketPda: PublicKey;
  try {
    marketPda = new PublicKey(escrowAddress);
  } catch {
    return NextResponse.json({ error: "BAD_ESCROW_ADDRESS" }, { status: 400 });
  }
  // Required, not optional: an omitted signature used to skip the tx
  // verification below entirely, so claimTxHash could be left blank on a
  // settled position. Mirrors the bets route.
  if (!signature) {
    return NextResponse.json({ error: "SIGNATURE_REQUIRED" }, { status: 400 });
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
      feePlatformRaw: true,
      feeCreatorRaw: true,
      platformFeeBps: true,
      creatorFeeBps: true,
    },
  });
  if (!market) {
    return NextResponse.json({ error: "MARKET_NOT_FOUND" }, { status: 404 });
  }

  // First gate: the DB row, mirrored from chain by the resolve route — a claim
  // against a market we haven't seen settle is rejected (fail closed), never
  // settled. PROPOSED/DISPUTED rows fall through this branch and 409: an
  // asserted outcome inside its challenge window is not a resolution and pays
  // nobody. The authoritative re-check against the Market PDA is below.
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

  // Deterministic order matters twice below: pdaList[0] feeds the tx
  // verification, and the claimTxHash stamp targets a single stable row
  // — an unordered findMany can enumerate differently on a retry.
  const bets = await prisma.predictionBet.findMany({
    where: { marketId: market.id, userId: user.id, side },
    select: { id: true, betPda: true, claimTxHash: true },
    orderBy: { createdAt: "asc" },
  });
  if (bets.length === 0) {
    return NextResponse.json({ error: "BET_NOT_FOUND" }, { status: 404 });
  }

  // The bettor's wallet/stake come from the stored Position PDA, never from
  // the request. Every position being settled must be `claimed` on chain.
  // Multiple bet rows can share one Position PDA (repeat same-side bets), so
  // fetch/verify per unique PDA, not per row.
  const connection = new Connection(RPC, "confirmed");
  const pdaList = [...new Set(bets.map((b) => b.betPda ?? ""))];
  if (pdaList.some((p) => p === "")) {
    return NextResponse.json({ error: "NOT_CLAIMED_ONCHAIN" }, { status: 402 });
  }
  const positionAmounts = new Map<string, bigint>();
  for (const pda of pdaList) {
    let pos: ReturnType<typeof decodePosition>;
    try {
      const acc = await connection.getAccountInfo(
        new PublicKey(pda),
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
    positionAmounts.set(pda, pos.amount);
  }

  // The claim tx hash is display-only (Solscan link) but must not be
  // forgeable: it has to reference a successful claim/claim_refund on THIS
  // market touching one of the caller's positions.
  const check = await verifyEscrowTxTouches(
    connection,
    signature,
    ["claim", "claim_refund"],
    [marketPda, new PublicKey(pdaList[0]!)]
  );
  if (!check.ok) {
    return NextResponse.json(
      { error: check.error, message: check.message },
      { status: check.status }
    );
  }

  // Pools + fee for the payout come from the Market PDA where it is still
  // readable. Best-effort, NOT fail-closed: close_market reclaims the Market
  // account's rent after settlement, and a late/retried mirror of a genuine
  // claim must not 502 forever because of it.
  let onchain: ReturnType<typeof decodeMarket> = null;
  try {
    const marketAcc = await connection.getAccountInfo(marketPda, "confirmed");
    onchain = marketAcc ? decodeMarket(marketAcc.data) : null;
  } catch {
    onchain = null;
  }

  // Chain-first settlement facts. The optimistic oracle RENUMBERED
  // MarketStatus — 1/2 are now Proposed/Disputed and Resolved/Voided moved to
  // 3/4 — so any row mirrored by the pre-oracle resolve route can be wrong in
  // two ways this route would otherwise act on: a market merely PROPOSED
  // (1, then Resolved's value) recorded as RESOLVED, and a genuinely resolved
  // market (3, then Voided's value) recorded as voided=true, which pays a
  // "refund" of the full stake with no fee and marks the row REFUNDED.
  // Where the Market PDA is still readable it decides both questions.
  if (onchain) {
    if (
      onchain.status !== MarketStatus.RESOLVED &&
      onchain.status !== MarketStatus.VOIDED
    ) {
      return NextResponse.json(
        {
          error: "MARKET_NOT_RESOLVED",
          message: "Market is not settled on-chain yet.",
        },
        { status: 409 }
      );
    }
  }
  // Falls back to the mirror only when the account is gone (close_market
  // reclaimed its rent), which by definition means it settled long ago.
  const voided = onchain
    ? onchain.status === MarketStatus.VOIDED
    : market.voided;
  if (!voided) {
    const chainWinner = onchain
      ? onchain.winningSide === WinningSide.YES
        ? "YES"
        : onchain.winningSide === WinningSide.NO
          ? "NO"
          : null
      : market.winningSide;
    if (!chainWinner || side !== chainWinner) {
      return NextResponse.json({ error: "NOT_WINNING_SIDE" }, { status: 409 });
    }
  }

  // Payout math mirrors the on-chain resolve/claim (programs/prediction-escrow
  // math.rs): pot − fee_total, then pro-rata over the winning pool. The fee is
  // whatever the program BANKED at resolve (market.fee_total, charged at the
  // config bps live at that moment) — recomputing it from the row's
  // snapshotted platformFeeBps/creatorFeeBps drifts as soon as update_config
  // moved them mid-market. Order of preference: the Market account, then the
  // columns the resolve mirror wrote from that same fee_total, then (rows
  // resolved before the mirror recorded fees) the legacy bps recompute.
  const poolYes = onchain ? onchain.poolYes : market.poolYesRaw;
  const poolNo = onchain ? onchain.poolNo : market.poolNoRaw;
  const pot = poolYes + poolNo;
  const mirroredFee =
    market.feePlatformRaw != null && market.feeCreatorRaw != null
      ? market.feePlatformRaw + market.feeCreatorRaw
      : (pot * BigInt(market.platformFeeBps)) / 10_000n +
        (pot * BigInt(market.creatorFeeBps)) / 10_000n;
  const fee = voided ? 0n : onchain ? onchain.feeTotal : mirroredFee;
  const distributable = pot - fee;
  const winningPool = side === "YES" ? poolYes : poolNo;

  const settledAt = new Date();
  // claimTxHash is @unique. On an idempotent retry of an already-settled
  // claim the signature may already be stamped on one of the caller's rows
  // — stamp THAT row again (a no-op) instead of whichever row enumerates
  // first, otherwise the unique constraint fires (P2002), the transaction
  // rolls back, and a legitimate retry 500s instead of settling cleanly.
  const sigTargetId =
    bets.find((b) => b.claimTxHash === signature)?.id ?? bets[0]!.id;
  // One on-chain claim pays the whole accumulated Position once — stamp the
  // position-level payout on the FIRST row of each PDA and 0 on the rest so
  // summing rows never inflates the recorded payout.
  const paidPdas = new Set<string>();
  try {
    await prisma.$transaction([
      ...bets.map((bet) => {
        const pda = bet.betPda!;
        const first = !paidPdas.has(pda);
        paidPdas.add(pda);
        const stake = positionAmounts.get(pda) ?? 0n;
        const positionPayout = voided
          ? stake // refund = full stake, no fee
          : winningPool > 0n
            ? (stake * distributable) / winningPool
            : 0n;
        return prisma.predictionBet.update({
          where: { id: bet.id },
          data: {
            // claimTxHash is @unique — stamp it on exactly one row (the
            // single on-chain claim settles the whole accumulated position):
            // the row already holding this signature on a retry, else the
            // oldest row.
            claimTxHash: bet.id === sigTargetId ? signature : undefined,
            payoutRaw: first ? positionPayout : 0n,
            status: voided ? "REFUNDED" : "WON",
            settledAt,
          },
        });
      }),
      // Resolved markets: the caller's losing-side rows settle as LOST in the
      // same transaction (the resolve mirror bulk-marks them too; backstop for
      // markets resolved before it did).
      ...(voided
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
