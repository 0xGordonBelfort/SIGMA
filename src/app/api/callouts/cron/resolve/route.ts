// /api/callouts/cron/resolve — advances every OPEN callout's realized
// multiple and awards the incremental Diamond Points as it crosses new
// whole multiples (2×, 3×, … +100 each up to 10×, +200 each beyond).
//
// Scheduling: a `vercel.json` cron hits this on an interval. Vercel
// Cron issues GET requests with an `Authorization: Bearer <CRON_SECRET>`
// header, so we expose GET. The existing house pattern (an external
// scheduler / manual admin run POSTing with SIGMA_INTERNAL_TOKEN, same
// as the subscription crons) still works via POST. Both paths share
// the auth check + resolve logic below.
//
// The multiple is SIMULATED (deterministic seeded climb) since the
// mock tokens never move — see simulateCalloutMultiple. That curve only
// runs under DEMO_MODE; without it the cron no-ops (callouts stay OPEN)
// so simulated climbs can't mint real Diamond Points. Swap it for
// `currentMarketCap / calledAtMarketCapUsd` once real indexed prices
// flow.

import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { getCurrentUser } from "@/lib/auth";
import { isAdminUser } from "@/lib/admin";
import { supabaseAdmin } from "@/lib/supabase/server";
import { DEMO_MODE } from "@/lib/demoMode";
import {
  CALLOUT_MAX_MULTIPLE,
  CALLOUT_RESOLVE_WINDOW_MS,
  calloutRewardDelta,
  simulateCalloutMultiple,
} from "@/lib/launchpad/callouts";

/**
 * Authorize a cron invocation. Accepts a bearer token matching either
 * SIGMA_INTERNAL_TOKEN (the subscription-cron pattern) or CRON_SECRET
 * (injected by Vercel Cron), and falls back to an admin session for
 * manual runs.
 */
async function isCronAuthorized(req: Request): Promise<boolean> {
  const authHeader = (req.headers.get("authorization") ?? "").toLowerCase();
  const tokens = [process.env.SIGMA_INTERNAL_TOKEN, process.env.CRON_SECRET]
    .filter((t): t is string => !!t)
    .map((t) => `bearer ${t.toLowerCase()}`);
  if (tokens.includes(authHeader)) return true;
  const me = await getCurrentUser();
  return !!me && isAdminUser(me);
}

async function runResolve() {
  // Fail closed: the only price source today is the simulated demo
  // curve. Off DEMO_MODE it must not award points, so leave every
  // callout OPEN until a real price feed is wired in.
  if (!DEMO_MODE) {
    console.log(
      "[callouts/resolve] skipped: real price feed not wired, demo mode off"
    );
    return NextResponse.json({
      ok: true,
      skipped: "REAL_PRICE_FEED_NOT_WIRED",
      processed: 0,
      awardedRows: 0,
      pointsAwarded: 0,
      resolved: 0,
    });
  }

  const now = Date.now();
  const open = await prisma.callout.findMany({
    where: { status: "OPEN" },
    orderBy: { createdAt: "asc" },
    take: 500,
    select: {
      id: true,
      userId: true,
      subjectName: true,
      createdAt: true,
      lastMultipleAwarded: true,
    },
  });

  let awardedRows = 0;
  let pointsAwarded = 0;
  let resolved = 0;

  for (const c of open) {
    try {
      const calledAtMs = c.createdAt.getTime();
      const multiple = simulateCalloutMultiple(c.id, calledAtMs, now);
      const m = Math.floor(multiple);

      const updates: {
        lastMultipleAwarded?: number;
        status?: "RESOLVED";
        resolvedAt?: Date;
      } = {};

      if (m > c.lastMultipleAwarded) {
        const delta = calloutRewardDelta(c.lastMultipleAwarded, m);
        if (delta > 0) {
          await prisma.calloutReward.create({
            data: {
              calloutId: c.id,
              userId: c.userId,
              amount: delta,
              multiple: m,
            },
          });
          awardedRows++;
          pointsAwarded += delta;
          // Realtime nudge → the caller gets an exciting climb toast
          // (CalloutRewardToaster subscribes to callouts:<userId>).
          // Best-effort; never blocks the resolve loop.
          await supabaseAdmin
            .channel(`callouts:${c.userId}`)
            .send({
              type: "broadcast",
              event: "climb",
              payload: {
                subjectName: c.subjectName,
                multiple: m,
                amount: delta,
              },
            })
            .catch(() => {});
        }
        updates.lastMultipleAwarded = m;
      }

      // Stop tracking once the window closes or the multiple caps out.
      if (
        now - calledAtMs >= CALLOUT_RESOLVE_WINDOW_MS ||
        m >= CALLOUT_MAX_MULTIPLE
      ) {
        updates.status = "RESOLVED";
        updates.resolvedAt = new Date(now);
        resolved++;
      }

      if (Object.keys(updates).length > 0) {
        await prisma.callout.update({ where: { id: c.id }, data: updates });
      }
    } catch (e) {
      console.error(`[callouts/resolve] failed for ${c.id}:`, e);
    }
  }

  return NextResponse.json({
    ok: true,
    processed: open.length,
    awardedRows,
    pointsAwarded,
    resolved,
  });
}

// Vercel Cron (GET) + external scheduler / manual admin (POST).
export async function GET(req: Request) {
  if (!(await isCronAuthorized(req))) {
    return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });
  }
  return runResolve();
}

export async function POST(req: Request) {
  if (!(await isCronAuthorized(req))) {
    return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });
  }
  return runResolve();
}
