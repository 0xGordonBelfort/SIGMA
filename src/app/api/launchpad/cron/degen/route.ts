// /api/launchpad/cron/degen — advances the Degen Mode lifecycle for
// every launch that opted in. It walks each row through
//   PENDING_MINT → TRADING → BURNING → COMPLETE
// calling the integration seams in src/lib/launchpad/degen.ts at each
// step.
//
// IMPORTANT: the seams are NON-EXECUTING STUBS right now (extra-1B
// mint, agent trading, post-window burn). This cron drives the full
// state machine end-to-end, but no on-chain action, fund movement, or
// trade actually happens until those seams are implemented. See
// degen.ts for the prerequisites (Degen-aware on-chain program +
// funded custodial agent wallet).
//
// Scheduling: a `vercel.json` cron hits this on an interval. Vercel
// Cron issues GET with `Authorization: Bearer <CRON_SECRET>`. The
// house pattern (external scheduler / admin POSTing with
// SIGMA_INTERNAL_TOKEN) also works via POST. Both share the auth +
// orchestration below — same shape as /api/callouts/cron/resolve.

import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { getCurrentUser } from "@/lib/auth";
import { isAdminUser } from "@/lib/admin";
import { degenSeams, degenWindowMs, planDegenAction } from "@/lib/launchpad/degen";

async function isCronAuthorized(req: Request): Promise<boolean> {
  const authHeader = (req.headers.get("authorization") ?? "").toLowerCase();
  const tokens = [process.env.SIGMA_INTERNAL_TOKEN, process.env.CRON_SECRET]
    .filter((t): t is string => !!t)
    .map((t) => `bearer ${t.toLowerCase()}`);
  if (tokens.includes(authHeader)) return true;
  const me = await getCurrentUser();
  return !!me && isAdminUser(me);
}

async function runDegen() {
  const now = Date.now();

  // Only rows still mid-lifecycle. COMPLETE/FAILED/NONE are skipped by
  // the WHERE clause so the scan stays cheap (covered by the
  // (degenState, degenUntil) index).
  const rows = await prisma.tokenLaunch.findMany({
    where: {
      degenMode: true,
      degenState: { in: ["PENDING_MINT", "TRADING", "BURNING"] },
    },
    orderBy: { createdAt: "asc" },
    take: 500,
  });

  let minted = 0;
  let traded = 0;
  let burned = 0;
  let completed = 0;
  let failed = 0;
  let skipped = 0;

  for (const row of rows) {
    const action = planDegenAction(row, now);
    try {
      switch (action.type) {
        case "noop":
          skipped++;
          break;

        case "arm-and-mint": {
          const res = await degenSeams.mintExtraSupply(row);
          if (!res.ok) throw new Error(res.note);
          await prisma.tokenLaunch.update({
            where: { id: row.id },
            data: {
              degenState: "TRADING",
              // degenUntil is set at creation (creation + 24h). Preserve
              // it; only fall back to a liveAt-anchored window if a row
              // somehow reached here without one.
              degenUntil:
                row.degenUntil ??
                new Date((row.liveAt ?? row.createdAt).getTime() + degenWindowMs()),
              degenStateAt: new Date(now),
            },
          });
          minted++;
          break;
        }

        case "trade-tick": {
          const res = await degenSeams.runAgentTradeTick(row);
          if (!res.ok) throw new Error(res.note);
          // Stay in TRADING; just stamp the activity timestamp.
          await prisma.tokenLaunch.update({
            where: { id: row.id },
            data: { degenStateAt: new Date(now) },
          });
          traded++;
          break;
        }

        case "burn": {
          // Move into BURNING first so a mid-burn crash is observable
          // and the next tick retries the burn rather than re-trading.
          await prisma.tokenLaunch.update({
            where: { id: row.id },
            data: { degenState: "BURNING", degenStateAt: new Date(now) },
          });
          const res = await degenSeams.burnAgentRemainder(row);
          if (!res.ok) throw new Error(res.note);
          await prisma.tokenLaunch.update({
            where: { id: row.id },
            data: { degenState: "COMPLETE", degenStateAt: new Date(now) },
          });
          burned++;
          completed++;
          break;
        }

        case "finalize": {
          // Row was left in BURNING (e.g. a crash after the state flip
          // but before COMPLETE) — retry the burn, then finalize.
          const res = await degenSeams.burnAgentRemainder(row);
          if (!res.ok) throw new Error(res.note);
          await prisma.tokenLaunch.update({
            where: { id: row.id },
            data: { degenState: "COMPLETE", degenStateAt: new Date(now) },
          });
          completed++;
          break;
        }
      }
    } catch (e) {
      failed++;
      console.error(`[launchpad/degen] failed for ${row.mint}:`, e);
      await prisma.tokenLaunch
        .update({
          where: { id: row.id },
          data: { degenState: "FAILED", degenStateAt: new Date(now) },
        })
        .catch(() => {});
    }
  }

  return NextResponse.json({
    ok: true,
    processed: rows.length,
    minted,
    traded,
    burned,
    completed,
    failed,
    skipped,
  });
}

// Vercel Cron (GET) + external scheduler / manual admin (POST).
export async function GET(req: Request) {
  if (!(await isCronAuthorized(req))) {
    return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });
  }
  return runDegen();
}

export async function POST(req: Request) {
  if (!(await isCronAuthorized(req))) {
    return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });
  }
  return runDegen();
}
