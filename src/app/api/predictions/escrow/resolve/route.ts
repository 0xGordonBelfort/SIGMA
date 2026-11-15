// POST /api/predictions/escrow/resolve
//
// Records an on-chain resolve. The host signs `resolve` in their wallet, then
// calls this with { escrowAddress, winningSide, signature }. We re-read the
// Market PDA (source of truth) and mirror status/winner/fees into the DB so the
// card reflects the resolved (or voided) state.

import { NextResponse } from "next/server";
import { Connection, PublicKey } from "@solana/web3.js";
import { requireUser } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { decodeMarket, fetchConfig, MarketStatus, WinningSide } from "@/lib/escrow/programs";
import { verifyEscrowTxTouches } from "@/lib/escrow/verifyTx";
import { SOLANA_RPC_URL as SOLANA_RPC_URL_CONFIG } from "@/lib/solanaConfig";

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
  try {
    await requireUser();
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
      platformFeeBps: true,
      creatorFeeBps: true,
      // Only used to word the recorded resolution source honestly — a legacy
      // host-resolved market must not be labelled as Pyth-decided.
      resolutionKind: true,
    },
  });
  if (!market) {
    return NextResponse.json({ error: "MARKET_NOT_FOUND" }, { status: 404 });
  }

  // Re-read on-chain (authoritative) — only mirror once the program says so.
  const connection = new Connection(RPC, "confirmed");
  const acc = await connection.getAccountInfo(marketPda, "confirmed");
  const m = acc ? decodeMarket(acc.data) : null;
  if (!m) {
    return NextResponse.json({ error: "MARKET_DECODE_FAILED" }, { status: 502 });
  }
  if (m.status === MarketStatus.OPEN) {
    return NextResponse.json(
      { error: "NOT_RESOLVED_ONCHAIN", message: "Market still open on-chain." },
      { status: 409 }
    );
  }

  // resolveTxHash is display-only (Solscan link) but must not be forgeable:
  // when the client sent one, it has to reference a successful `resolve` on
  // THIS market. State itself is already mirrored from the Market PDA above.
  if (signature) {
    const check = await verifyEscrowTxTouches(connection, signature, ["resolve"], [
      marketPda,
    ]);
    if (!check.ok) {
      return NextResponse.json(
        { error: check.error, message: check.message },
        { status: check.status }
      );
    }
  }

  const isPriceMarket = market.resolutionKind === "PRICE_PYTH";
  const voided = m.status === MarketStatus.VOIDED;
  const winningSide =
    m.winningSide === WinningSide.YES
      ? "YES"
      : m.winningSide === WinningSide.NO
        ? "NO"
        : null;

  const pot = m.poolYes + m.poolNo;
  // On-chain stores the combined fee_total — the AUTHORITATIVE figure, taken
  // at resolve with the Config's bps of that moment (update_config can move
  // them after this row snapshotted its own at create). The two cached
  // columns always sum to it: the creator leg is the Config's floored cut
  // (read now — the closest reading of what resolve used; the row's
  // create-time bps only if Config is unreadable), the platform leg the rest.
  // Voided → no fee.
  let creatorBps = BigInt(market.creatorFeeBps);
  if (!voided) {
    const cfg = await fetchConfig(connection).catch(() => null);
    if (cfg) creatorBps = BigInt(cfg.creatorFeeBps);
  }
  const feeTotal = voided ? 0n : m.feeTotal;
  const creatorCut = (pot * creatorBps) / 10_000n;
  const feeCreatorRaw = voided ? 0n : creatorCut > feeTotal ? feeTotal : creatorCut;
  const feePlatformRaw = voided ? 0n : feeTotal - feeCreatorRaw;

  try {
    await prisma.$transaction([
      prisma.predictionMarket.update({
        where: { id: market.id },
        data: {
          // No VOIDED status enum — voided markets use CANCELLED (refunds) +
          // the `voided` boolean column.
          status: voided ? "CANCELLED" : "RESOLVED",
          voided,
          winningSide: winningSide ?? undefined,
          poolYesRaw: m.poolYes,
          poolNoRaw: m.poolNo,
          totalPotRaw: pot,
          feePlatformRaw,
          feeCreatorRaw,
          resolveTxHash: signature ?? undefined,

          // ── RECORD THAT THE CHAIN DECIDED. NOT OPTIONAL. ──
          //
          // Without these four columns the claim mirror's dispute gate sees
          // resolutionState = UNRESOLVED (the default) and refuses EVERY claim
          // on this market with NOT_PROPOSED — permanently. The winner can
          // still take their funds from the program, so nothing is stolen, but
          // the payout is never recorded and the row says OPEN forever while
          // the chain says paid.
          //
          // This was reproduced, not theorised: a PRICE_PYTH market resolved
          // through this route and its gate verdict came back
          // {ok:false, code:"NOT_PROPOSED"}. It is the third time in this
          // codebase that a safety check has broken the feature it guards,
          // which is why the fix is HERE, at the single writer, rather than as
          // an exemption inside the gate — two mechanisms deciding the same
          // thing is how they drift apart.
          //
          // FINAL with no window is the correct state, not a bypass. On-chain
          // markets are PRICE_PYTH-only now (the mirror refuses HOST/COMMUNITY
          // at create), so the program read Pyth itself: that IS the automated
          // trustless oracle, and there is no human call to dispute.
          oracleSource: "AUTOMATED",
          resolutionState: "FINAL",
          resolvedAt: new Date(),
          proposedSide: voided ? null : winningSide ?? undefined,
          proposedVoid: voided,
          proposedAt: new Date(),
          // null — a program decided this, and naming a user as its proposer
          // would misattribute a machine's call.
          proposedById: null,
          proposedSource: isPriceMarket
            ? "Solana prediction-escrow — Pyth price read on chain at resolve"
            : "Solana prediction-escrow — resolved on chain",
          proposedEvidence: signature ? `resolve tx ${signature}` : "on-chain Market account",
          disputeWindowSec: 0,
          disputeWindowEndsAt: null,
        },
      }),
      // Losing-side bets settle as LOST now; winners stay OPEN until the claim
      // mirror verifies their on-chain claim. Voided markets leave bets OPEN
      // for per-side refund claims.
      ...(!voided && winningSide
        ? [
            prisma.predictionBet.updateMany({
              where: {
                marketId: market.id,
                side: winningSide === "YES" ? "NO" : "YES",
                status: "OPEN",
              },
              data: { status: "LOST", payoutRaw: 0n, settledAt: new Date() },
            }),
          ]
        : []),
    ]);
  } catch (err) {
    return NextResponse.json(
      {
        error: "PERSIST_FAILED",
        message: err instanceof Error ? err.message : "unknown",
      },
      { status: 500 }
    );
  }

  return NextResponse.json({ ok: true, voided, winningSide });
}
