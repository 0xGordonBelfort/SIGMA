import { timingSafeEqual } from "node:crypto";
import { NextResponse } from "next/server";
import { runReconciliation } from "@/lib/ledger/reconcile";
import { readOnChainCustody } from "@/lib/ledger/custodyReader";

// GET /api/ledger/reconcile — the §5.7 health check.
//
// ══════════════════════════════════════════════════════════════════════════
//  THIS IS THE ALARM. NOTHING WAS WATCHING BEFORE IT.
// ══════════════════════════════════════════════════════════════════════════
// The ledger maintains its invariants carefully — balanced transfers, floor
// guards, single-key releases, an append-only journal — and until now nothing
// ever CHECKED them. 003-ledger.sql shipped the operator views a year of
// comments refer to as "the reconciler"; no code read them. The first real
// divergence sat undetected until someone compared the numbers by hand.
//
// Auth: server-to-server bearer matching SIGMA_INTERNAL_TOKEN or CRON_SECRET,
// the same pattern as the other internal routes. This is deliberately NOT a
// user-facing endpoint: it enumerates per-chain custody totals.
//
// ── STATUS CODES ARE THE POINT ──
// A monitor should not have to parse JSON to know something is wrong:
//   200  everything within tolerance
//   200  WARN — surpluses, stuck operations. Investigate, do not page.
//   503  CRITICAL — a broken trial balance, a drifted cache, or a real
//        shortfall. Value must not leave until it is explained.
// 503 is chosen so an uptime check alarms without any log parsing.

export const runtime = "nodejs";
// Solvency is not cacheable.
export const dynamic = "force-dynamic";

function authorized(req: Request): boolean {
  const header = req.headers.get("authorization") ?? "";
  const tokens = [process.env.SIGMA_INTERNAL_TOKEN, process.env.CRON_SECRET].filter(
    (t): t is string => !!t
  );
  if (tokens.length === 0) return false;
  return tokens.some((t) => {
    const provided = Buffer.from(header);
    const expected = Buffer.from(`Bearer ${t}`);
    return provided.length === expected.length && timingSafeEqual(provided, expected);
  });
}

export async function GET(req: Request) {
  if (!authorized(req)) {
    return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });
  }

  let report;
  try {
    report = await runReconciliation(readOnChainCustody);
  } catch (e) {
    // A reconciler that cannot run is itself a problem worth alarming on —
    // "no answer" must never read as "all clear".
    console.error("[reconcile] failed to run:", e);
    return NextResponse.json(
      { error: "RECONCILE_FAILED", detail: String(e).slice(0, 300) },
      { status: 503 }
    );
  }

  if (report.halt) {
    // ⚠️ report.halt is ANY CRITICAL, and only two of them actually close the
    // money paths. solvencyBlock() — the gate /api/withdrawals and
    // /api/intents/quote call — runs the trial balance and the cache drift and
    // nothing else; a custody shortfall is CRITICAL but deliberately outside
    // it, because an RPC outage must not stop payouts. This line said
    // "withdrawals halted" for all of them. The sidecar's twin was corrected;
    // this one is the copy that logs to the endpoint an operator pages on.
    const blocking = report.findings.some(
      (f) =>
        f.severity === "CRITICAL" &&
        (f.check === "trial_balance" || f.check === "balance_drift")
    );
    console.error(
      blocking
        ? "[reconcile] CRITICAL — withdrawals and quotes are HALTED by solvencyBlock:"
        : "[reconcile] CRITICAL — the money paths remain OPEN (nothing here is a check solvencyBlock runs); act on this yourself:",
      report.findings.filter((f) => f.severity === "CRITICAL").map((f) => f.detail)
    );
  }

  return NextResponse.json(report, { status: report.halt ? 503 : 200 });
}
