// Cron-style endpoint: reconciles Vault scans stranded in status PENDING. A win debits 500
// Green and writes a PENDING DiamondVaultScan row, then delivers a cNFT (→ AWARDED) or refunds
// (→ REFUNDED) OUTSIDE that transaction. If the process dies in between, the row is stuck
// PENDING: the user was debited but neither got a diamond nor a refund. This sweeper refunds
// such rows once they're old enough to be definitely-not-in-flight, so no scan stays stranded.
//
// USER-SAFE by construction: it only ever touches status=PENDING rows and only ever CREDITS
// the cost back (via the shared idempotent refundPendingScan). It never debits and never
// touches SETTLED/AWARDED/REFUNDED rows, so a user is always made whole.
//
// Residual (benign, house-side): if a row was stranded AFTER its cNFT actually delivered
// on-chain but before the AWARDED write, this refunds anyway → the user keeps the diamond AND
// is refunded. Eliminating that needs a per-scan asset/signature reservation breadcrumb (the
// tracked asset-reservation follow-up); it's a rare house-loss, never user harm.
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

// Uses node:crypto (timingSafeEqual) + Prisma — Node runtime, never edge.
export const runtime = "nodejs";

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
    select: { id: true, userId: true, cost: true },
    take: BATCH,
  });

  // Process serially — predictable Prisma load, and refundPendingScan is idempotent (WHERE
  // status=PENDING) so a row the live route settles mid-sweep is simply skipped (count 0).
  let refunded = 0;
  for (const row of stale) {
    try {
      if (await refundPendingScan(row.id, row.userId, row.cost)) refunded++;
    } catch (e) {
      console.error("[reconcile-vault] failed to refund scan", row.id, (e as Error).message);
    }
  }

  // A full page means there's likely more stranded backlog than one run drains. It still
  // clears over successive cron runs (refunded rows leave the PENDING set), but surface it so
  // a sustained backlog (e.g. an award-path outage) is visible to ops rather than silent.
  const capped = stale.length === BATCH;
  if (capped) {
    console.warn("[reconcile-vault] page full — stranded-PENDING backlog likely remains", { batch: BATCH, refunded });
  }
  return NextResponse.json({ ok: true, scanned: stale.length, refunded, capped, staleMinutes: STALE_MINUTES });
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
