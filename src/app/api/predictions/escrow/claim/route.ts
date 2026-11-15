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
import { decodeMarket, decodePosition } from "@/lib/escrow/programs";
import { verifyEscrowTxTouches } from "@/lib/escrow/verifyTx";
import { SOLANA_RPC_URL as SOLANA_RPC_URL_CONFIG } from "@/lib/solanaConfig";
import { gateFor } from "@/lib/predictions/oracle/service";

// Network-aware endpoint, NOT a hardcoded devnet URL.
//
// This completes a remediation that was recorded as done and was not. The
// 2026-08 audit flagged all FOUR money-mirroring escrow routes (bets, claim,
// resolve, markets) for defaulting to a pinned devnet endpoint, and its
// dispositionNote states the fix was applied — but only bets/route.ts was
// actually changed. resolve, markets and claim still read the literal below,
// so a finding everybody believed was closed stayed open in three of the four
// places it named.
//
// Why it matters, in the original finding's words: a deployment that sets only
// the NEXT_PUBLIC vars would have clients transacting on the configured
// cluster while the server verified signatures against public devnet — legit
// mirrors fail with TX_NOT_FOUND, and on a mainnet cutover free devnet-faucet
// bets placed against the devnet program could be mirrored into the production
// ledger. claim/ pays out; resolve/ decides outcomes.
//
// SOLANA_RPC_URL from @/lib/solanaConfig is the single network-aware endpoint
// (it defaults to DEVNET, deliberately — see its header on why mainnet
// defaults were removed), and an explicit process.env override still wins.
const RPC = process.env.SOLANA_RPC_URL || SOLANA_RPC_URL_CONFIG;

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
      // The fee the chain actually took, as the resolve mirror recorded it.
      feePlatformRaw: true,
      feeCreatorRaw: true,
    },
  });
  if (!market) {
    return NextResponse.json({ error: "MARKET_NOT_FOUND" }, { status: 404 });
  }

  // ── DISPUTE GATE ──
  //
  // No payout is recorded while a challenge window is running or a challenge
  // is open. settlementGate is the single authority on that (see
  // lib/predictions/oracle/policy) and no route re-derives it.
  //
  // ⚠️ HOW MUCH THIS ACTUALLY STOPS, STATED PLAINLY BECAUSE IT MATTERS:
  // this route is a MIRROR. It runs AFTER the on-chain `claim` has already
  // paid, so refusing here prevents the payout being RECORDED, not the payout
  // itself. The freeze that actually holds money is upstream — the program
  // requires MarketStatus::Resolved to pay, only `resolve` sets that, and the
  // platform withholds `resolve` while this gate is shut. That is why on-chain
  // markets whose resolver is the creator are refused at CREATE time
  // (escrow/markets route): for those the creator can call `resolve`
  // themselves and this gate would be the only thing left, which is not
  // enough. Both layers are wired; only the upstream one stops funds.
  const gate = await gateFor(market.id);
  if (!gate.ok) {
    return NextResponse.json(
      {
        error: gate.code,
        message: gate.message,
        ...(gate.retryAtMs ? { retryAt: new Date(gate.retryAtMs).toISOString() } : {}),
      },
      { status: 409 }
    );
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
  // forgeable: if the client sent one, it has to reference a successful
  // claim/claim_refund on THIS market touching one of the caller's positions.
  if (signature) {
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
  }

  // Payout math mirrors the on-chain claim (programs/prediction-escrow
  // lib.rs `claim`): distributable = pot − market.fee_total, then pro-rata
  // over the winning pool. The FEE IS READ, NEVER RECOMPUTED: the program
  // charges the Config's bps at RESOLVE time, and update_config can move them
  // after the market row snapshotted its own bps at create — recomputing from
  // the row recorded payouts the chain never paid. Source order: the live
  // Market account (fee_total + pools), then the resolve mirror's recorded
  // fee, and only for a row older than both the create-time bps.
  let poolYes = market.poolYesRaw;
  let poolNo = market.poolNoRaw;
  let feeTotal: bigint | null = null;
  try {
    const acc = await connection.getAccountInfo(marketPda, "confirmed");
    const onchain = acc ? decodeMarket(acc.data) : null;
    if (onchain) {
      poolYes = onchain.poolYes;
      poolNo = onchain.poolNo;
      feeTotal = onchain.feeTotal;
    }
  } catch {
    // An unreadable account (closed after the claim grace, or an RPC blip)
    // falls through to the recorded figures below.
  }
  if (feeTotal === null && market.feePlatformRaw !== null && market.feeCreatorRaw !== null) {
    feeTotal = market.feePlatformRaw + market.feeCreatorRaw;
  }
  const pot = poolYes + poolNo;
  const fee = market.voided
    ? 0n
    : feeTotal ??
      (pot * BigInt(market.platformFeeBps)) / 10_000n +
        (pot * BigInt(market.creatorFeeBps)) / 10_000n;
  const distributable = pot - fee;
  const winningPool = side === "YES" ? poolYes : poolNo;

  const settledAt = new Date();
  // claimTxHash is @unique. On an idempotent retry of an already-settled
  // claim the signature may already be stamped on one of the caller's rows
  // — stamp THAT row again (a no-op) instead of whichever row enumerates
  // first, otherwise the unique constraint fires (P2002), the transaction
  // rolls back, and a legitimate retry 500s instead of settling cleanly.
  const sigTargetId = signature
    ? bets.find((b) => b.claimTxHash === signature)?.id ?? bets[0]!.id
    : null;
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
        const positionPayout = market.voided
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
            claimTxHash: bet.id === sigTargetId ? signature! : undefined,
            payoutRaw: first ? positionPayout : 0n,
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
