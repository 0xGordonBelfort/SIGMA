// /api/marketing/cron/poll — the daily X engagement poll (spec §5.9, §11.5).
//
// SCHEDULE. The day's poll STARTS at 7 PM Eastern and CONTINUES hourly
// through 11 PM while any eligible account is still unread since that start —
// same route, same 300 s budget, ≈1,000 accounts a day with no worker.
// vercel.json fires this at six UTC slots, `0 23 * * *` and `0 0` through
// `0 4 * * *`, because Vercel cron is UTC-only and the Eastern hours move
// with DST (EDT 23,0,1,2,3 · EST 0,1,2,3,4). runMarketingPoll keeps the
// invocations that are actually 7–11 PM in New York and answers the rest with
// `200 { ok: true, skipped: "NOT_7PM_ET", easternHour }` — BEFORE its IO is
// even imported, so that skip touches no database. A continuation hour with
// nothing left answers `200 { ok: true, skipped: "POLL_COMPLETE", easternHour }`
// after one count. `?force=1` bypasses both gates for an authorized manual
// run (admin session or bearer token; the auth check is the same either way).
//
// HONESTY. A database that cannot be reached must be a 500, never a 200 with
// zero accounts (scripts/verify-cron-db-honesty.ts explains the two-day outage
// that rule comes from). The poll's first Prisma read throws out; it is caught
// here and answered 500. Inside the run, one account's or one campaign's
// failure is recorded in the summary and does not fail the response.
//
// Node runtime (Prisma, node:crypto, RPC); 300 s because 200 timelines plus a
// publish per campaign is minutes, not seconds. The account phase gets a
// deadline derived from maxDuration (ACCOUNT_PHASE_BUDGET_MS) so the run
// always reaches its recount and snapshot step before the platform kills the
// function: no new account or timeline page starts past it, and every X
// request is itself bounded (X_REQUEST_TIMEOUT_MS), so the phase can overrun
// the deadline by a request or two, never by a hung call — an unread or
// cut-short account goes first in the next hour's run. The
// snapshot step itself runs only when `accountsRemaining` is zero (a partial
// day never publishes a partial pie — poll.ts says why); `snapshotsDeferred`
// in the summary says it waited, and a non-zero `accountsRemaining` on the
// 11 PM run is the day's honest shortfall.

import { NextResponse } from "next/server";
import { isCronAuthorized } from "@/lib/cronAuth";
import { X_REQUEST_TIMEOUT_MS } from "@/lib/marketing/constants";
import { ACCOUNT_PHASE_BUDGET_MS, runMarketingPoll } from "@/lib/marketing/poll";

export const runtime = "nodejs";
export const maxDuration = 300;
export const dynamic = "force-dynamic";

// The budget must leave the snapshot phase real room under maxDuration. The
// account phase truly ends at its deadline PLUS the request in flight when
// the deadline passed (and, after a 401, the refresh behind it), so that
// overrun is counted here; a budget or timeout that grew past the line would
// silently reintroduce the killed-run case.
const ACCOUNT_PHASE_WORST_END_MS = ACCOUNT_PHASE_BUDGET_MS + 2 * X_REQUEST_TIMEOUT_MS;
if (ACCOUNT_PHASE_WORST_END_MS >= (maxDuration - 60) * 1000) {
  throw new Error("ACCOUNT_PHASE_BUDGET_MS + 2 × X_REQUEST_TIMEOUT_MS must leave ≥ 60 s of maxDuration for the snapshot phase");
}

async function run(req: Request) {
  if (!(await isCronAuthorized(req))) {
    return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });
  }
  const force = new URL(req.url).searchParams.get("force") === "1";
  try {
    const started = Date.now();
    const result = await runMarketingPoll({
      now: new Date(started),
      force,
      deadline: new Date(started + ACCOUNT_PHASE_BUDGET_MS),
    });
    return NextResponse.json(result);
  } catch (err) {
    console.error("[marketing/poll] run failed:", err);
    return NextResponse.json(
      {
        ok: false,
        error: "POLL_FAILED",
        detail: String((err as Error)?.message ?? err).slice(0, 300),
      },
      { status: 500 }
    );
  }
}

// Vercel Cron (GET) + external scheduler / manual admin (POST).
export async function GET(req: Request) {
  return run(req);
}

export async function POST(req: Request) {
  return run(req);
}
