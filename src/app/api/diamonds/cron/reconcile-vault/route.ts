// Cron-style endpoint: reconciles Vault scans stranded in status PENDING. A win debits the
// scanner's TIERED scan-in price (500 gold check / 1,000 Δ-or-Matrix / 2,000 free) and writes a
// PENDING DiamondVaultScan row recording that exact `cost`, then delivers a cNFT (→ AWARDED) or
// refunds (→ REFUNDED) OUTSIDE that transaction. If the process dies in between, the row is stuck
// PENDING: the user was debited but neither got a diamond nor a refund. This sweeper reconciles
// such rows once they're old enough to be definitely-not-in-flight, so no scan stays stranded.
//
// REFUND AMOUNT: always the row's persisted `cost`, never a constant and never recomputed from
// the user's badges today. A user whose badge changed (or lapsed) between the charge and the
// sweep must get back exactly what they paid — recomputing would over- or under-credit them.
// refundPendingScan enforces this by reading the row itself; it takes no amount argument.
//
// RECOVER-or-REFUND (per-scan reservation breadcrumb): a win reserves its leaf and records each
// transfer signature before submit (reservedAssetId / reservedTxSigs). So for a stranded row the
// sweeper checks whether one of those signatures actually LANDED on-chain:
//   • landed   → the cNFT was delivered (only the AWARDED write was lost) → settle to AWARDED.
//   • not      → a clean RPC response proves it didn't land → refund + release the reservation.
//   • unknown  → the RPC was unreachable → leave the row PENDING and re-check next sweep, so a
//                transient blip never refunds a maybe-delivered win (a house-loss).
// This closes the former benign house-loss (deliver-then-crash → refunded anyway).
//
// USER-SAFE by construction: it only ever touches status=PENDING rows; it either credits the
// cost back or settles a genuinely-delivered diamond — never debits, never over-credits (both
// transitions are conditional on status=PENDING), and never touches SETTLED/AWARDED/REFUNDED.
//
// Intended schedule: every ~10 minutes (see vercel.json).
//
// Auth: bearer token matching SIGMA_INTERNAL_TOKEN or CRON_SECRET (Vercel Cron invokes GET
// with the latter), with an admin fallback so the founder can run it manually for testing.
import { timingSafeEqual } from "crypto";
import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { getCurrentUser } from "@/lib/auth";
import { isAdminUser } from "@/lib/admin";
import { refundPendingScan } from "@/lib/diamonds/server/vaultLedger";
import { checkSignatureLanding } from "@/lib/diamonds/server/txConfirm";

// Uses node:crypto (timingSafeEqual) + Prisma — Node runtime, never edge.
export const runtime = "nodejs";
// Explicit cap (the other crons' 60 s) rather than the plan default, so a
// slow sweep is cut at a known bound and the next tick picks up the rest.
export const maxDuration = 60;

// Only sweep rows comfortably older than the slowest possible live award (a few on-chain
// retries + confirmation, bounded by the serverless timeout) — so we never refund a scan whose
// award is still legitimately running.
const STALE_MINUTES = 15;
// Page size — a sweep handles at most this many per run; the next run picks up any remainder.
const BATCH = 200;

function bearerTokenMatches(authHeader: string, token: string): boolean {
  const provided = Buffer.from(authHeader);
  const expected = Buffer.from(`Bearer ${token}`);
  return provided.length === expected.length && timingSafeEqual(provided, expected);
}

async function isCronAuthorized(req: Request): Promise<boolean> {
  const authHeader = req.headers.get("authorization") ?? "";
  const tokens = [process.env.SIGMA_INTERNAL_TOKEN, process.env.CRON_SECRET].filter(
    (t): t is string => !!t
  );
  if (tokens.some((t) => bearerTokenMatches(authHeader, t))) return true;
  const me = await getCurrentUser();
  return !!me && isAdminUser(me);
}

async function runReconcile() {
  const cutoff = new Date(Date.now() - STALE_MINUTES * 60_000);
  const stale = await prisma.diamondVaultScan.findMany({
    where: { status: "PENDING", createdAt: { lt: cutoff } },
    select: { id: true, userId: true, cost: true, reservedAssetId: true, reservedTxSigs: true },
    take: BATCH,
  });

  // Process serially — predictable Prisma load, and both transitions below are conditional on
  // status=PENDING (idempotent), so a row the live route settles mid-sweep is simply skipped.
  let refunded = 0;
  let recovered = 0;
  let deferred = 0;
  // Green actually credited back this sweep, summed from each row's PERSISTED cost — now that
  // the price is tiered this is no longer `refunded * 500`, so ops needs the real total.
  let refundedDiamonds = 0;
  for (const row of stale) {
    try {
      // RECOVER before refund: if this win reserved a leaf and one of its recorded transfer
      // signatures actually landed on-chain, the cNFT was delivered (only the AWARDED write was
      // lost) — settle to AWARDED rather than refund a diamond the user already holds.
      if (row.reservedAssetId && row.reservedTxSigs.length > 0) {
        let landedSig: string | null = null;
        let anyUnknown = false;
        for (const sig of row.reservedTxSigs) {
          const landing = await checkSignatureLanding(sig);
          if (landing === "landed") {
            landedSig = sig;
            break;
          }
          if (landing === "unknown") anyUnknown = true;
        }
        if (landedSig) {
          const settled = await prisma.diamondVaultScan.updateMany({
            where: { id: row.id, status: "PENDING" },
            data: { status: "AWARDED", assetId: row.reservedAssetId, txSig: landedSig, settledAt: new Date() },
          });
          if (settled.count > 0) recovered++;
          continue; // delivered → never refund
        }
        if (anyUnknown) {
          // Couldn't reach the RPC to PROVE this win didn't deliver. Leave the row PENDING and
          // re-check next sweep rather than risk refunding a delivered cNFT (a house-loss); it
          // resolves on the first sweep where every recorded sig gets a definitive answer.
          deferred++;
          continue;
        }
      }
      // Every recorded sig is definitively not-landed (or there were none) → refund + release.
      // No amount is passed: refundPendingScan credits back this row's persisted `cost` (the
      // tiered amount the scan actually paid), read inside its own transaction.
      if (await refundPendingScan(row.id, row.userId)) {
        refunded++;
        refundedDiamonds += row.cost; // the persisted charge, for the ops summary
      }
    } catch (e) {
      console.error("[reconcile-vault] failed to reconcile scan", row.id, (e as Error).message);
    }
  }

  // A full page means there's likely more stranded backlog than one run drains. It still
  // clears over successive cron runs (refunded rows leave the PENDING set), but surface it so
  // a sustained backlog (e.g. an award-path outage) is visible to ops rather than silent.
  const capped = stale.length === BATCH;
  if (capped) {
    console.warn("[reconcile-vault] page full — stranded-PENDING backlog likely remains", { batch: BATCH, refunded });
  }
  return NextResponse.json({ ok: true, scanned: stale.length, recovered, refunded, refundedDiamonds, deferred, capped, staleMinutes: STALE_MINUTES });
}

// Vercel Cron (GET) + external scheduler / manual admin (POST).
export async function GET(req: Request) {
  if (!(await isCronAuthorized(req))) {
    return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });
  }
  return runReconcile();
}

export async function POST(req: Request) {
  if (!(await isCronAuthorized(req))) {
    return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });
  }
  return runReconcile();
}
