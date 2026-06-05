// /api/launchpad/cron/graduate — force-graduates Whitelist-Only Bonding
// Curve launches that have hit their bonding deadline (the 30-day hard
// cap, or an earlier creator-set custom date), regardless of curve
// progress.
//
// IMPORTANT: the graduation seam is a NON-EXECUTING STUB (see
// graduationSeams in src/lib/launchpad/whitelist.ts). This cron decides
// *which* launches are due and stamps bondingGraduationFiredAt so each
// fires at most once — but no on-chain finalize happens until the seam
// is implemented (needs a finalize-with-authority instruction). The
// indexer is still the writer that flips status → GRADUATED once a real
// finalize tx confirms.
//
// Auth + shape mirror /api/launchpad/cron/degen: Vercel Cron GETs with a
// bearer secret; an admin/external scheduler can POST.

import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { getCurrentUser } from "@/lib/auth";
import { isAdminUser } from "@/lib/admin";
import {
  effectiveGraduationDeadline,
  graduationSeams,
  shouldForceGraduate,
} from "@/lib/launchpad/whitelist";

async function isCronAuthorized(req: Request): Promise<boolean> {
  const authHeader = (req.headers.get("authorization") ?? "").toLowerCase();
  const tokens = [process.env.SIGMA_INTERNAL_TOKEN, process.env.CRON_SECRET]
    .filter((t): t is string => !!t)
    .map((t) => `bearer ${t.toLowerCase()}`);
  if (tokens.includes(authHeader)) return true;
  const me = await getCurrentUser();
  return !!me && isAdminUser(me);
}

async function runGraduate() {
  const now = Date.now();

  // Only LIVE whitelist curves that haven't fired yet. Covered by the
  // (whitelistBondingCurve, status) index, so the scan stays cheap.
  const rows = await prisma.tokenLaunch.findMany({
    where: {
      whitelistBondingCurve: true,
      status: "LIVE",
      bondingGraduationFiredAt: null,
    },
    orderBy: { createdAt: "asc" },
    take: 500,
  });

  let graduated = 0;
  let skipped = 0;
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
      // Stamp regardless of skipped (stub) vs real — the decision fired
      // once; we don't want to re-evaluate this row every tick. When the
      // seam becomes real it should leave status to the indexer.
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
