// /api/launchpad/cron/graduate — force-graduates Whitelist-Only Bonding
// Curve launches that have hit their bonding deadline (the 30-day hard
// cap, or an earlier creator-set custom date), regardless of curve
// progress.
//
// IMPORTANT: the graduation seam is a NON-EXECUTING STUB (see
// graduationSeams in src/lib/launchpad/whitelist.ts). This cron decides
// *which* launches are due and stamps bondingGraduationFiredAt so each
// fires at most once — but ONLY once the seam actually did on-chain work
// (result.skipped === false). While it is a stub, due rows are reported
// as `deferred` and left unstamped so the real finalize picks them up
// when it ships. The indexer is still the writer that flips status →
// GRADUATED once a real finalize tx confirms.
//
// Auth + shape mirror /api/launchpad/cron/degen: Vercel Cron GETs with a
// bearer secret; an admin/external scheduler can POST.

import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { isCronAuthorized } from "@/lib/cronAuth";
import {
  effectiveGraduationDeadline,
  graduationSeams,
  shouldForceGraduate,
} from "@/lib/launchpad/whitelist";

export const dynamic = "force-dynamic";
// isCronAuthorized uses node:crypto (timingSafeEqual) — Node runtime, never edge.
export const runtime = "nodejs";
// Explicit cap (the other crons' 60 s) rather than the plan default, so a
// slow sweep is cut at a known bound and the next tick picks up the rest.
export const maxDuration = 60;

async function runGraduate() {
  const now = Date.now();

  // Only LIVE whitelist curves that haven't fired yet. Covered by the
  // (whitelistBondingCurve, status) index, so the scan stays cheap.
  const rows = await prisma.tokenLaunch.findMany({
    where: {
      // Solana rows only. whitelistBondingCurve is written by the Solana
      // metadata route and launchPipeline alone — the Robinhood record route
      // has no whitelist curve and the column defaults false — and the
      // graduation seam is the sigma-launchpad program's finalize
      // (src/lib/launchpad/whitelist.ts). Stated so the one-table two-network
      // gate (scripts/verify-robinhood-network.ts §4) reads this scan as the
      // Solana partition it already was.
      chain: "solana",
      whitelistBondingCurve: true,
      status: "LIVE",
      bondingGraduationFiredAt: null,
    },
    orderBy: { createdAt: "asc" },
    take: 500,
  });

  let graduated = 0;
  let skipped = 0;
  let deferred = 0;
  let failed = 0;

  for (const row of rows) {
    if (!shouldForceGraduate(row, now)) {
      skipped++;
      continue;
    }
    // Which trigger fired — the custom date (if it's the binding one) or
    // the 30-day cap — for the seam's observability note.
    const reason =
      row.customGraduationAt &&
      row.customGraduationAt.getTime() <= effectiveGraduationDeadline(row).getTime()
        ? ("custom-date" as const)
        : ("max-bonding-period" as const);
    try {
      const res = await graduationSeams.forceGraduate(row, reason);
      if (!res.ok) throw new Error(res.note);
      // res.skipped means the seam is still the non-executing stub — nothing
      // happened on-chain. The stamp is a ONE-SHOT trigger (the query above
      // filters bondingGraduationFiredAt: null), so stamping a no-op would
      // permanently exclude the row: once the real finalize seam ships, every
      // launch that came due during the stub era would need manual state
      // surgery to ever graduate. Re-deciding a due row each tick is the cheap
      // side of that trade. Only real on-chain work consumes the trigger.
      if (res.skipped) {
        deferred++;
        continue;
      }
      // The seam did the on-chain work; status → GRADUATED stays the indexer's
      // job once the finalize tx confirms.
      await prisma.tokenLaunch.update({
        where: { id: row.id },
        data: { bondingGraduationFiredAt: new Date(now) },
      });
      graduated++;
    } catch (e) {
      failed++;
      console.error(`[launchpad/graduate] failed for ${row.mint}:`, e);
    }
  }

  return NextResponse.json({
    ok: true,
    processed: rows.length,
    graduated,
    skipped,
    deferred,
    failed,
  });
}

export async function GET(req: Request) {
  if (!(await isCronAuthorized(req))) {
    return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });
  }
  return runGraduate();
}

export async function POST(req: Request) {
  if (!(await isCronAuthorized(req))) {
    return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });
  }
  return runGraduate();
}
