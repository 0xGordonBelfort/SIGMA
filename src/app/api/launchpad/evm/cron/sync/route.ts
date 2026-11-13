import { NextResponse } from "next/server";

import { isCronAuthorized } from "@/lib/cronAuth";
import { indexRobinhoodMarkets } from "@/lib/evm/indexMarkets";

/**
 * GET /api/launchpad/evm/cron/sync — the Robinhood price indexer.
 *
 * Vercel Cron injects `Authorization: Bearer $CRON_SECRET` for every path
 * listed in vercel.json, so no extra auth wiring is needed here — but the
 * header IS checked, because this route writes to TokenLaunch and an open
 * endpoint that writes prices is an open endpoint that writes wrong prices.
 */
export const dynamic = "force-dynamic";
// node:crypto (timingSafeEqual in cronAuth) and Prisma — never the edge runtime.
export const runtime = "nodejs";
export const maxDuration = 60;

export async function GET(req: Request) {
  // ⚠️ REFUSE WHEN UNSET, do not skip the check. `if (secret)` meant an
  // environment without CRON_SECRET ran this route WIDE OPEN — anyone could
  // drive the price writer at will. An unset secret is a misconfiguration, and
  // the safe response to a misconfiguration on a write path is to do nothing.
  const secret = process.env.CRON_SECRET;
  if (!secret) {
    return NextResponse.json({ error: "CRON_SECRET_NOT_CONFIGURED" }, { status: 503 });
  }
  // The shared guard: constant-time bearer match (CRON_SECRET or
  // SIGMA_INTERNAL_TOKEN) plus the signed-in-admin "run it now" fallback every
  // other cron offers. The `!==` that stood here leaked how much of a guess
  // matched and gave ops no manual trigger.
  if (!(await isCronAuthorized(req))) {
    return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });
  }
  const result = await indexRobinhoodMarkets();
  // 288/day = vercel.json's `*/5 * * * *` for this path. The two comments below
  // said 72, twice, as a stated fact used to size how bad a silent 200 is —
  // that is the figure for `*/20`, which this path has never been on. An
  // operator reading it budgeted for a quarter of the real stale-price windows.
  // ⚠️ A TOTAL FAILURE MUST NOT REPORT 200. This returned the result
  // unconditionally, so an Ethereum RPC outage that made every market return
  // RATE_UNAVAILABLE still produced 200 OK on all 288 daily invocations: the
  // cron dashboard stays green while every Robinhood price on the platform goes
  // stale, and nothing is watching `skipped`.
  //
  // Scanned-but-updated-nothing is the signal. Note this is NOT keyed on
  // `skipped.length`: VOLUME_NEEDS_TRADE_INDEX is pushed for every market by
  // design (see indexMarkets.ts), and paging a known gap must not read as an
  // outage — an alert that fires every run is one nobody looks at.
  const totalFailure = result.scanned > 0 && result.updated === 0;
  // ⚠️ A MISCONFIGURATION IS NOT A RUNTIME FAILURE, AND IT IS NOT A SUCCESS.
  // With no launchpad address configured, indexRobinhoodMarkets returns
  // `scanned: 0` and one LAUNCHPAD_NOT_CONFIGURED skip — so `scanned > 0` is
  // false and the route answered 200 OK. An environment where the indexer
  // cannot run at all reported healthy on all 288 daily invocations, which is
  // the same silence the totalFailure check was added to break.
  //
  // 503, distinct from the 500: one says "the run failed", the other says
  // "there is nothing here to run", and they need different fixes.
  const misconfigured = result.skipped.some(
    (s) => s.reason === "LAUNCHPAD_NOT_CONFIGURED"
  );
  return NextResponse.json(result, {
    status: misconfigured ? 503 : totalFailure ? 500 : 200,
    headers: { "cache-control": "no-store" },
  });
}
