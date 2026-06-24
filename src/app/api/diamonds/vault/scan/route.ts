// POST /api/diamonds/vault/scan — server-authoritative Vault scan.
//
// The win must be tamper-proof: the client cannot decide the outcome or fake a balance.
// So the server debits the Green cost, rolls the outcome, and (on a win) delivers a REAL
// diamond cNFT from the dispenser to the user's wallet. Flow:
//   1. auth + a client idempotency `nonce` (a repeat returns the first result).
//   2. atomic DB tx: check balance >= cost, debit 500 Green, roll the outcome, write the
//      DiamondVaultScan ledger row.
//   3. loss → done. win → transfer a cNFT of the won tier (outside the tx; it's slow).
//      out-of-stock / transfer-failure → refund the 500 and report it.
//
// Body: { nonce: string }
// Returns: { ok, outcome, assetId?, txSig?, refunded?, reason?, newBalance, scanId }
//
// Known v1 limitations (tracked follow-ups, not silently handled):
//  - If the process dies AFTER the debit commits but BEFORE the award/refund, the row is left
//    PENDING (user debited, undelivered). The reconciliation sweeper
//    (GET/POST /api/diamonds/cron/reconcile-vault) refunds stale PENDING rows so no scan stays
//    stranded. Residual: if the crash happened AFTER the cNFT was delivered on-chain but before
//    the AWARDED write, the sweeper refunds anyway → the user keeps the diamond AND is refunded
//    (a benign house-loss, never user harm). Closing that needs a per-scan asset/signature
//    reservation breadcrumb (the documented asset-reservation follow-up).
//  - Under high concurrency, two same-tier wins can pick the same on-chain asset (the
//    candidate pool excludes only AWARDED rows, not in-flight PENDING ones). The chain
//    enforces single ownership, so exactly one transfer lands; the other is refunded — a
//    wasted win, never a double-award and never a phantom-award. This holds EVEN when both
//    scans belong to the same user (identical winner wallet): awardDiamond confirms its own
//    transaction SIGNATURE, not current asset ownership, so a leaf moved by the sibling scan
//    is never mistaken for a successful delivery. A DB-level asset reservation (to avoid the
//    wasted attempt entirely) is a follow-up.
//  - awardDiamond scans one DAS page (limit 1000) — fine for the devnet supply; the prod
//    20k mint needs pagination (else spurious OUT_OF_STOCK).
import { NextResponse } from "next/server";
import { z } from "zod";
import { requireUser } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { scanResult, VAULT_COST, type VaultOutcome } from "@/lib/diamonds/vault";
import { isDiamondsReadConfigured } from "@/lib/diamonds/onchain/config";
import { getDispenserKeypair } from "@/lib/diamonds/server/dispenser";
import { awardDiamond } from "@/lib/diamonds/server/award";
import { refundPendingScan } from "@/lib/diamonds/server/vaultLedger";
import type { DiamondTier } from "@/lib/diamonds/tiers";

// Needs the Solana/umi server libs + the dispenser secret — Node runtime, never edge.
export const runtime = "nodejs";

const Schema = z.object({ nonce: z.string().min(8).max(128) });

async function balanceOf(userId: string): Promise<number> {
  const u = await prisma.user.findUnique({ where: { id: userId }, select: { greenDiamonds: true } });
  return u?.greenDiamonds ?? 0;
}

// Credit the cost back and mark the scan refunded (a win we couldn't fulfil). The shared
// helper is idempotent (only credits when the row is still PENDING), so a double-refund — or
// the reconciliation sweeper racing this path — can never over-credit. Returns the balance
// for the response.
async function refund(userId: string, scanId: string): Promise<number> {
  await refundPendingScan(scanId, userId, VAULT_COST);
  return balanceOf(userId);
}

export async function POST(req: Request) {
  let user;
  try {
    user = await requireUser();
  } catch {
    return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });
  }

  let body: z.infer<typeof Schema>;
  try {
    body = Schema.parse(await req.json());
  } catch (e) {
    return NextResponse.json(
      { error: e instanceof z.ZodError ? e.issues[0]?.message ?? "Invalid request" : "Invalid request" },
      { status: 400 }
    );
  }

  // Feature gate: needs the on-chain read config + the dispenser (the server signer).
  const dispenser = getDispenserKeypair();
  if (!dispenser || !isDiamondsReadConfigured()) {
    return NextResponse.json({ error: "VAULT_NOT_CONFIGURED" }, { status: 503 });
  }

  // Idempotency: a repeat with the same nonce returns the original result. `nonce` is
  // globally unique, so a nonce belonging to ANOTHER user is rejected (never leak/replay
  // someone else's scan).
  const prior = await prisma.diamondVaultScan.findUnique({ where: { nonce: body.nonce } });
  if (prior) {
    if (prior.userId !== user.id) {
      return NextResponse.json({ error: "NONCE_CONFLICT" }, { status: 409 });
    }
    return NextResponse.json({
      ok: true,
      deduped: true,
      outcome: prior.outcome,
      assetId: prior.assetId,
      txSig: prior.txSig,
      status: prior.status,
      newBalance: await balanceOf(user.id),
      scanId: prior.id,
    });
  }

  const winner = user.embeddedWalletAddress ?? user.walletAddress;
  if (!winner) return NextResponse.json({ error: "NO_WALLET" }, { status: 400 });

  // 1) Atomic: debit, roll the outcome, write the ledger row.
  let outcome: VaultOutcome;
  let scanId: string;
  try {
    const out = await prisma.$transaction(async (tx) => {
      // Race-proof debit: a CONDITIONAL decrement (not read-then-write) so two concurrent
      // scans can't both pass a stale balance check and drive it negative. `updateMany`
      // returns count=0 when the WHERE doesn't match — i.e. insufficient or frozen.
      const debit = await tx.user.updateMany({
        where: { id: user!.id, greenDiamonds: { gte: VAULT_COST }, frozenAt: null },
        data: { greenDiamonds: { decrement: VAULT_COST } },
      });
      if (debit.count === 0) throw new Error("INSUFFICIENT");

      const rolled = scanResult();
      const row = await tx.diamondVaultScan.create({
        data: {
          userId: user!.id,
          nonce: body.nonce,
          cost: VAULT_COST,
          outcome: rolled,
          status: rolled === "nothing" ? "SETTLED" : "PENDING",
          settledAt: rolled === "nothing" ? new Date() : null,
        },
        select: { id: true },
      });
      return { outcome: rolled, scanId: row.id };
    });
    outcome = out.outcome;
    scanId = out.scanId;
  } catch (e) {
    if (e instanceof Error && e.message === "INSUFFICIENT") {
      return NextResponse.json({ error: "INSUFFICIENT_DIAMONDS" }, { status: 400 });
    }
    // Unique-constraint race on `nonce` (a concurrent duplicate) rolls back the whole tx
    // (the debit is reverted) — surface a retry.
    return NextResponse.json({ error: "SCAN_FAILED", retry: true }, { status: 409 });
  }

  const balanceAfterDebit = await balanceOf(user.id);

  // 2) Loss — nothing to deliver.
  if (outcome === "nothing") {
    return NextResponse.json({ ok: true, outcome, newBalance: balanceAfterDebit, scanId });
  }

  // 3) Win — deliver a real cNFT. Refund on out-of-stock / transfer failure.
  try {
    const awardedRows = await prisma.diamondVaultScan.findMany({
      where: { status: "AWARDED", assetId: { not: null } },
      select: { assetId: true },
    });
    const exclude = new Set(awardedRows.map((r) => r.assetId!).filter(Boolean));

    const result = await awardDiamond(dispenser, outcome as DiamondTier, winner, exclude);
    if (!result) {
      return NextResponse.json({
        ok: true,
        outcome,
        refunded: true,
        reason: "OUT_OF_STOCK",
        newBalance: await refund(user.id, scanId),
        scanId,
      });
    }

    // CONDITIONAL settle (WHERE status=PENDING) so the row transitions exactly once: if the
    // reconciliation sweeper already refunded a stale PENDING row, this matches zero rows
    // instead of overwriting REFUNDED→AWARDED (which would leave the user credited AND holding
    // the cNFT with an inconsistent ledger). With the sweeper's staleness threshold >> a live
    // award, this is effectively unreachable — it's a belt-and-suspenders ledger invariant.
    const settled = await prisma.diamondVaultScan.updateMany({
      where: { id: scanId, status: "PENDING" },
      data: { status: "AWARDED", assetId: result.assetId, txSig: result.signature, settledAt: new Date() },
    });
    if (settled.count === 0) {
      // Delivered on-chain but the row was already settled (refunded) out from under us — the
      // user has the diamond AND was refunded (a benign house-loss). Log for ops; don't fight
      // the settled row.
      console.error(
        "[vault/scan] delivered but row already settled — possible double-payout",
        scanId,
        result.assetId,
        result.signature
      );
    }
    return NextResponse.json({
      ok: true,
      outcome,
      assetId: result.assetId,
      txSig: result.signature,
      newBalance: await balanceOf(user.id),
      scanId,
    });
  } catch {
    return NextResponse.json({
      ok: true,
      outcome,
      refunded: true,
      reason: "TRANSFER_FAILED",
      newBalance: await refund(user.id, scanId),
      scanId,
    });
  }
}
