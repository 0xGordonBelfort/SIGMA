import { NextResponse } from "next/server";
import { isCronAuthorized } from "@/lib/cronAuth";
import { runPredictionResolver } from "@/lib/predictions/resolverCron";

export const dynamic = "force-dynamic";
// Prisma + node:crypto (timingSafeEqual in isCronAuthorized) — Node, never edge.
export const runtime = "nodejs";

// GET|POST /api/predictions/cron/resolve — the parimutuel market janitor AND
// the optimistic oracle's crank.
//
// Closes markets past closesAt, repairs mirrors for markets the chain has moved
// on without us (the stranded-market fix), FINALIZES proposals nobody
// challenged, voids markets abandoned past the on-chain grace so bettors can
// claim refunds, RESOLVES PRICE_PYTH markets by posting a fresh Hermes price
// update on-chain and letting the escrow program read the winner out of it, and
// — only when a registered outcome source supplies one — PROPOSES an outcome.
//
// It never guesses. Markets with no trustworthy signal are reported as
// `needsOutcome`; price markets whose feed was unreachable, stale or
// low-confidence are reported as `awaitingPyth` with the reason in `failures`
// and retried next tick — never settled from a substitute price source. It also
// cannot adjudicate a dispute (Config-authority only), so those are reported as
// `awaitingAdjudication`. Everything it leaves alone is refunded in full by the
// 72h void path. See src/lib/predictions/resolverCron.ts.
//
// Same GET+POST bearer-token shape as the other crons.
// vercel.json: { "path": "/api/predictions/cron/resolve", "schedule": "*/10 * * * *" }

async function run() {
  const summary = await runPredictionResolver();
  if (
    summary.closed > 0 ||
    summary.synced > 0 ||
    summary.voided > 0 ||
    summary.proposed > 0 ||
    summary.finalized > 0 ||
    summary.pythResolved > 0 ||
    summary.failures.length > 0
  ) {
    console.log(
      `[predictions/cron/resolve] scanned=${summary.scanned} closed=${summary.closed} ` +
        `synced=${summary.synced} proposed=${summary.proposed} ` +
        `finalized=${summary.finalized} pythResolved=${summary.pythResolved} ` +
        `voided=${summary.voided} needsOutcome=${summary.needsOutcome} ` +
        `awaitingChallenge=${summary.awaitingChallenge} ` +
        `awaitingAdjudication=${summary.awaitingAdjudication} ` +
        `awaitingPyth=${summary.awaitingPyth} failed=${summary.failures.length}`
    );
  }
  if (summary.chainWritesSkippedReason) {
    console.warn(`[predictions/cron/resolve] ${summary.chainWritesSkippedReason}`);
  }
  if (summary.proposeSkippedReason) {
    console.warn(`[predictions/cron/resolve] ${summary.proposeSkippedReason}`);
  }
  return NextResponse.json({ ok: true, ...summary });
}

export async function GET(req: Request) {
  if (!(await isCronAuthorized(req)))
    return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });
  return run();
}

export async function POST(req: Request) {
  if (!(await isCronAuthorized(req)))
    return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });
  return run();
}
