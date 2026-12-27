// POST /api/diamonds/vault/scan — server-authoritative Vault scan.
//
// The win must be tamper-proof: the client cannot decide the outcome or fake a balance.
// So the server debits the Green cost, rolls the outcome, and (on a win) delivers a REAL
// diamond cNFT from the dispenser to the user's wallet. Flow:
//   1. auth + a client idempotency `nonce` (a repeat returns the first result).
//   2. atomic DB tx: resolve THIS user's tiered price from the server's own badge view,
//      check balance >= that price, debit it, roll the outcome, write the DiamondVaultScan
//      ledger row with the amount charged.
//   3. loss → done. win → transfer a cNFT of the won tier (outside the tx; it's slow).
//      out-of-stock / transfer-failure → refund WHAT THE ROW SAYS WAS CHARGED and report it.
//
// PRICING: tiered — 1,000 with MAXX AI / 1,500 with Matrix or a Δ / 2,000 for everyone else
// (cheapest qualifying tier wins; the table is VAULT_COST_BY_TIER). Resolved SERVER-SIDE via
// resolveVaultCharge; the request body carries no price and no entitlement claim, so a client
// asserting "I have MAXX AI" is simply ignored. The resolved amount is used for the balance gate, the decrement and
// the persisted `cost` — one variable, three uses, so the charge and the record can never
// disagree, and every later refund reads that record.
//
// Body: { nonce: string }
// Returns: { ok, outcome, cost, tier, assetId?, txSig?, refunded?, reason?, newBalance, scanId }
//
// Crash-safety + concurrency (closed by the per-scan asset/signature reservation breadcrumb):
//  - If the process dies AFTER the debit commits but BEFORE the award/refund, the row is left
//    PENDING (user debited, undelivered). On a win this route reserves the candidate leaf and
//    records each transfer signature BEFORE submit (reservedAssetId / reservedTxSigs). The
//    reconciliation sweeper (GET/POST /api/diamonds/cron/reconcile-vault) then RECOVERS such a
//    row: if one of its recorded sigs actually landed on-chain (cNFT delivered, AWARDED write
//    never committed) it settles the row to AWARDED; otherwise it refunds and releases the
//    reservation. This closes the former benign house-loss (deliver-then-crash → refund anyway).
//  - Two concurrent same-tier wins can no longer pick the same on-chain leaf: reservedAssetId is
//    UNIQUE, so the first scan to reserve a leaf claims it and awardDiamond hands the other the
//    next candidate (no wasted transfer). awardDiamond also still confirms its own transaction
//    SIGNATURE — not current ownership — so a sibling transfer is never mistaken for ours.
import { NextResponse, after } from "next/server";
import { z } from "zod";
import { requireUser } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { scanResult, type VaultCostTier, type VaultOutcome } from "@/lib/diamonds/vault";
import { isDiamondsReadConfigured } from "@/lib/diamonds/onchain/config";
import { getDispenserKeypair } from "@/lib/diamonds/server/dispenser";
import { awardDiamond } from "@/lib/diamonds/server/award";
import { refundPendingScan } from "@/lib/diamonds/server/vaultLedger";
import { resolveVaultCharge } from "@/lib/diamonds/server/vaultCost";
import type { DiamondTier } from "@/lib/diamonds/tiers";

// Needs the Solana/umi server libs + the dispenser secret — Node runtime, never edge.
export const runtime = "nodejs";

const Schema = z.object({ nonce: z.string().min(8).max(128) });

// Abuse-control: cap scans per user per window (mirrors the clips-route DB-count pattern).
// Each scan burns Green + can trigger a real on-chain transfer, so a hammering client (or a
// scripted wallet) gets bounded before it can grind the dispenser / RNG. The count reads the
// existing DiamondVaultScan ledger — no new table, and a rolled-back debit never writes a row,
// so only real scans consume budget.
const SCAN_LIMIT = 10;
const SCAN_WINDOW_MINUTES = 10;

// How far back the AWARDED half of the award-time exclusion snapshot reaches (see the query
// at the win path). An awarded leaf is dispenser-owned no longer, so awardDiamond's own
// `ownership.owner !== dispenser` filter drops it for free — the DB exclusion only has to
// cover the window where the DAS indexer still reports the OLD owner. Without a bound the
// query grew with every win ever recorded, on the latency-sensitive interactive path. A day is
// orders of magnitude beyond any observed indexer lag; do not shrink it to minutes, because a
// missed exclusion here costs a wasted transfer attempt on a leaf that is already gone.
const AWARDED_EXCLUDE_HOURS = 24;

async function balanceOf(userId: string): Promise<number> {
  const u = await prisma.user.findUnique({ where: { id: userId }, select: { greenDiamonds: true } });
  // Number()-wrapped: BigInt post-migration; the balance is JSON-serialized.
  return Number(u?.greenDiamonds ?? 0);
}

// Credit the cost back and mark the scan refunded (a win we couldn't fulfil). The amount is
// NOT passed and NOT recomputed: refundPendingScan reads DiamondVaultScan.cost — the tiered
// amount this scan actually paid — from the persisted row. Recomputing it here would be wrong
// the moment a user's badge changed between the charge and the refund, and refunding a flat
// constant would credit most scanners more or less than they paid. The shared helper is idempotent
// (only credits while the row is still PENDING), so a double-refund — or the reconciliation
// sweeper racing this path — can never over-credit. Returns the balance for the response.
async function refund(userId: string, scanId: string): Promise<number> {
  await refundPendingScan(scanId, userId);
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
      // What that scan was actually charged (persisted), not today's tier — a replay must
      // report the original price even if the user's badge changed since.
      cost: prior.cost,
      assetId: prior.assetId,
      txSig: prior.txSig,
      status: prior.status,
      newBalance: await balanceOf(user.id),
      scanId: prior.id,
    });
  }

  // Fast-path rate limit BEFORE the debit: a cheap read that rejects most over-limit callers
  // without ever opening a transaction. This is NOT authoritative — N parallel requests with
  // distinct nonces can all read a stale count here and slip past — so the real guard is the
  // in-transaction count below (serialized by the debit's row lock). Sits after the nonce dedupe
  // on purpose: replaying an already-recorded scan returns the stored result and shouldn't be
  // blocked (it isn't a new scan). Counts ledger rows in the window, so rejected/rolled-back
  // attempts (insufficient balance, nonce race) don't eat the budget.
  const recentScans = await prisma.diamondVaultScan.count({
    where: { userId: user.id, createdAt: { gt: new Date(Date.now() - SCAN_WINDOW_MINUTES * 60 * 1000) } },
  });
  if (recentScans >= SCAN_LIMIT) {
    return NextResponse.json(
      { error: "RATE_LIMITED", retryAfterMinutes: SCAN_WINDOW_MINUTES },
      { status: 429 }
    );
  }

  const winner = user.embeddedWalletAddress ?? user.walletAddress;
  if (!winner) return NextResponse.json({ error: "NO_WALLET" }, { status: 400 });

  // 1) Atomic: resolve the tiered price, debit it, roll the outcome, write the ledger row.
  // The resolved charge is mirrored out here so the INSUFFICIENT response can tell the client
  // what it actually needed (a holder object, not a `let`, so the assignment inside the tx
  // callback survives TypeScript's control-flow narrowing).
  const charge: { cost: number; tier: VaultCostTier } = { cost: 0, tier: "FREE" };
  let outcome: VaultOutcome;
  let scanId: string;
  try {
    const out = await prisma.$transaction(async (tx) => {
      // ── THE LINE THAT DECIDES THE TIER ──
      // Server-side, from the server's OWN badge view (getBadgesForUser), keyed only by the
      // session user id — the request body has no say. Resolved here, at the top of the
      // debiting transaction, so the value the balance gate uses, the value decremented and
      // the value persisted are one and the same. (Prisma runs these badge reads on the pooled
      // client rather than `tx`'s connection — badges.ts owns its own queries and duplicating
      // them to thread `tx` through would recreate exactly the entitlement drift we are
      // avoiding. They are reads taken at the top of the tx, before any lock is held, and the
      // single resolved `cost` below is what the debit and the ledger row both use.)
      const resolved = await resolveVaultCharge(user!);
      const cost = resolved.cost;
      charge.cost = cost;
      charge.tier = resolved.tier;

      // Race-proof debit: a CONDITIONAL decrement (not read-then-write) so two concurrent
      // scans can't both pass a stale balance check and drive it negative. `updateMany`
      // returns count=0 when the WHERE doesn't match — i.e. insufficient or frozen.
      const debit = await tx.user.updateMany({
        where: { id: user!.id, greenDiamonds: { gte: cost }, frozenAt: null },
        data: { greenDiamonds: { decrement: cost } },
      });
      if (debit.count === 0) throw new Error("INSUFFICIENT");

      // Authoritative rate limit: counting AFTER the debit's conditional updateMany is what makes
      // it correct. That updateMany takes a write lock on the user row, so concurrent scans for the
      // same user serialize here — each later tx blocks until the earlier one commits, then sees its
      // committed ledger row in this count. (The pre-tx fast-path can't guarantee this: parallel
      // requests read the same stale count before any of them writes.) If we're at/over the window
      // limit, throw a sentinel so the whole tx ROLLS BACK — the debit is reverted and no ledger row
      // is written, so a rate-limited attempt costs no Green and doesn't consume budget.
      const recentInTx = await tx.diamondVaultScan.count({
        where: { userId: user!.id, createdAt: { gt: new Date(Date.now() - SCAN_WINDOW_MINUTES * 60 * 1000) } },
      });
      if (recentInTx >= SCAN_LIMIT) throw new Error("RATE_LIMITED");

      const rolled = scanResult();
      const row = await tx.diamondVaultScan.create({
        data: {
          userId: user!.id,
          nonce: body.nonce,
          // The SAME resolved amount that was just decremented — this is the number every
          // future refund/reconcile reads back.
          cost,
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
      // Report the price the server resolved, so a client showing a stale (cheaper) tier can
      // correct itself instead of re-quoting a discount it no longer qualifies for.
      return NextResponse.json(
        { error: "INSUFFICIENT_DIAMONDS", required: charge.cost, tier: charge.tier },
        { status: 400 }
      );
    }
    // The authoritative in-tx rate guard tripped: the debit rolled back, so this attempt cost no
    // Green and wrote no row. Same shape as the fast-path 429.
    if (e instanceof Error && e.message === "RATE_LIMITED") {
      return NextResponse.json(
        { error: "RATE_LIMITED", retryAfterMinutes: SCAN_WINDOW_MINUTES },
        { status: 429 }
      );
    }
    // Unique-constraint race on `nonce` (a concurrent duplicate) rolls back the whole tx
    // (the debit is reverted) — surface a retry.
    return NextResponse.json({ error: "SCAN_FAILED", retry: true }, { status: 409 });
  }

  const balanceAfterDebit = await balanceOf(user.id);

  // 2) Loss — nothing to deliver.
  if (outcome === "nothing") {
    return NextResponse.json({ ok: true, outcome, cost: charge.cost, tier: charge.tier, newBalance: balanceAfterDebit, scanId });
  }

  // 3) Win — deliver a real cNFT. Refund on out-of-stock / transfer failure.
  try {
    // Pre-filter leaves already AWARDED or reserved by another in-flight PENDING scan, so we
    // don't even attempt a leaf a concurrent win is mid-claiming. (The reservation's unique
    // index below is the hard guarantee; this snapshot is the cheap optimization.)
    // The AWARDED half is time-bounded — every AWARDED writer stamps settledAt, and older wins
    // are already excluded by dispenser ownership. PENDING reservations need no bound: a refund
    // releases reservedAssetId, so only in-flight (and briefly stranded) rows ever match.
    const awardedSince = new Date(Date.now() - AWARDED_EXCLUDE_HOURS * 3_600_000);
    const heldRows = await prisma.diamondVaultScan.findMany({
      where: {
        OR: [
          { status: "AWARDED", assetId: { not: null }, settledAt: { gte: awardedSince } },
          { status: "PENDING", reservedAssetId: { not: null } },
        ],
      },
      select: { assetId: true, reservedAssetId: true },
    });
    const exclude = new Set<string>();
    for (const r of heldRows) {
      if (r.assetId) exclude.add(r.assetId);
      if (r.reservedAssetId) exclude.add(r.reservedAssetId);
    }

    const result = await awardDiamond(dispenser, outcome as DiamondTier, winner, exclude, {
      // Claim a candidate leaf for THIS scan before its transfer is built. The unique index on
      // reservedAssetId is the atomic gate: a concurrent scan that already reserved the same
      // leaf makes this write throw (P2002) → false → awardDiamond tries the next candidate.
      reserve: async (assetId) => {
        try {
          await prisma.diamondVaultScan.update({
            where: { id: scanId },
            data: { reservedAssetId: assetId },
          });
          return true;
        } catch (e) {
          if ((e as { code?: string }).code === "P2002") return false; // leaf already reserved
          throw e; // a real DB error → bubble up → TRANSFER_FAILED refund
        }
      },
      // Record every attempted transfer signature before submit. If this process dies after a
      // cNFT delivers but before the AWARDED write, the reconciliation sweeper finds the landed
      // tx by these sigs and recovers the row to AWARDED instead of refunding (closes the
      // residual house-loss).
      recordSig: async (sig) => {
        await prisma.diamondVaultScan.update({
          where: { id: scanId },
          data: { reservedTxSigs: { push: sig } },
        });
      },
      // The landed-fee gas ledger write (F256) runs after the response is sent.
      // after() keeps the serverless function alive for it; a bare `void`
      // promise would be frozen with the response and the row never written.
      schedule: (task) => after(task),
    });
    if (!result) {
      return NextResponse.json({
        ok: true,
        outcome,
        cost: charge.cost,
        tier: charge.tier,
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
      // The row left PENDING before our settle: either the reconciliation sweeper recovered it to
      // AWARDED (the cNFT's sig landed → no loss) or refunded it (the rare deliver-then-stranded
      // house-loss). Either way the cNFT is delivered and the row is terminal — don't fight it;
      // log for ops to disambiguate.
      console.error(
        "[vault/scan] delivered, but row was already settled by the sweeper (recovered or refunded)",
        scanId,
        result.assetId,
        result.signature
      );
    }
    return NextResponse.json({
      ok: true,
      outcome,
      cost: charge.cost,
      tier: charge.tier,
      assetId: result.assetId,
      txSig: result.signature,
      newBalance: await balanceOf(user.id),
      scanId,
    });
  } catch {
    return NextResponse.json({
      ok: true,
      outcome,
      cost: charge.cost,
      tier: charge.tier,
      refunded: true,
      reason: "TRANSFER_FAILED",
      newBalance: await refund(user.id, scanId),
      scanId,
    });
  }
}
