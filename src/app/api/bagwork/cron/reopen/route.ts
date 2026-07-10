import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { isAdminUser } from "@/lib/admin";
import { prisma } from "@/lib/prisma";

export const dynamic = "force-dynamic";

// GET|POST /api/bagwork/cron/reopen — expire stale claims (multi-winner).
//
// Every claimer runs their OWN work window; when it elapses without a
// submission, the claim flips ACTIVE → EXPIRED and their slot on the board
// simply frees up (the bounty never left OPEN — claims don't hold slots).
// SUBMITTED claims do NOT expire: the worker delivered; review has no
// deadline. Idempotent, capped at 500/run. Same GET+POST + bearer-token auth
// pattern as /api/callouts/cron/resolve.
// vercel.json: { "path": "/api/bagwork/cron/reopen", "schedule": "*/15 * * * *" }

async function isCronAuthorized(req: Request): Promise<boolean> {
  const authHeader = (req.headers.get("authorization") ?? "").toLowerCase();
  const tokens = [process.env.SIGMA_INTERNAL_TOKEN, process.env.CRON_SECRET]
    .filter((t): t is string => !!t)
    .map((t) => `bearer ${t.toLowerCase()}`);
  if (tokens.includes(authHeader)) return true;
  const me = await getCurrentUser();
  return !!me && isAdminUser(me);
}

async function runExpire() {
  const now = new Date();
  const rows = await prisma.bountyClaim.findMany({
    where: { status: "ACTIVE", expiresAt: { lte: now } },
    orderBy: { expiresAt: "asc" },
    take: 500,
    select: { id: true, bountyId: true },
  });

  let expired = 0;
  let failed = 0;
  for (const row of rows) {
    try {
      // Guarded flip — a submit/abandon that landed since the scan wins.
      const flipped = await prisma.bountyClaim.updateMany({
        where: { id: row.id, status: "ACTIVE", expiresAt: { lte: now } },
        data: { status: "EXPIRED" },
      });
      if (flipped.count > 0) {
        expired += 1;
        // Engagement stat only.
        await prisma.bounty
          .update({ where: { id: row.bountyId }, data: { reopenCount: { increment: 1 } } })
          .catch(() => {});
      }
    } catch (e) {
      failed += 1;
      console.error(`[bagwork/cron/reopen] failed for claim ${row.id}:`, e instanceof Error ? e.message : e);
    }
  }
  return NextResponse.json({ ok: true, scanned: rows.length, expired, failed });
}

export async function GET(req: Request) {
  if (!(await isCronAuthorized(req))) return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });
  return runExpire();
}

export async function POST(req: Request) {
  if (!(await isCronAuthorized(req))) return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });
  return runExpire();
}
