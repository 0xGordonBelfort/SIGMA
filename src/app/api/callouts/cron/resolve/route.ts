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
import { isCronAuthorized } from "@/lib/cronAuth";
import { supabaseAdmin } from "@/lib/supabase/server";
import { DEMO_MODE } from "@/lib/demoMode";
import { ROBINHOOD_NETWORK_FILTER } from "@/lib/launchpad/evmNetwork";
import {
  CALLOUT_MAX_MULTIPLE,
  CALLOUT_RESOLVE_WINDOW_MS,
  calloutRewardDelta,
  simulateCalloutMultiple,
} from "@/lib/launchpad/callouts";

export const dynamic = "force-dynamic";
// isCronAuthorized uses node:crypto (timingSafeEqual) — Node runtime, never edge.
export const runtime = "nodejs";

async function runResolve() {
  // REAL PRICES (founder 2026-08-30). This used to no-op entirely off
  // DEMO_MODE, so on beta every callout stayed OPEN forever while the cards
  // still rendered an "Earned ◆ N" chip computed from the LIVE cap ratio — the
  // display promised a climb the ledger never paid.
  //
  // The baseline was already being stored correctly: Callout.calledAtMarketCapUsd
  // is written from the real TokenLaunch row at create time
  // (callouts/route.ts:171-182). Nothing read it. The multiple now comes from
  // that stored baseline against the indexer's current marketCapUsd, which is
  // what `simulateCalloutMultiple`'s own docstring said to do
  // ("Swap this out for currentMarketCap / calledAtMarketCap once real indexed
  // prices are flowing").
  //
  // The seeded time curve is now reachable ONLY under DEMO_MODE. It is a
  // deterministic xorshift of elapsed minutes — every call climbs regardless of
  // price — and it was minting real CalloutReward rows into the points balance.
  const now = Date.now();
  const open = await prisma.callout.findMany({
    where: { status: "OPEN" },
    orderBy: { createdAt: "asc" },
    take: 500,
    select: {
      id: true,
      userId: true,
      subjectKind: true,
      subjectId: true,
      subjectName: true,
      createdAt: true,
      lastMultipleAwarded: true,
      calledAtMarketCapUsd: true,
    },
  });

  // One batched read of the current market caps for every TOKEN subject in
  // this page — not a per-callout query inside the loop.
  const tokenMints = Array.from(
    new Set(open.filter((c) => c.subjectKind === "TOKEN").map((c) => c.subjectId))
  );
  const capByMint = new Map<string, number>();
  if (tokenMints.length > 0) {
    const launches = await prisma.tokenLaunch.findMany({
      where: {
        mint: { in: tokenMints },
        // A callout can name a Robinhood launch, so this read mixes chains:
        // every Solana row plus the Robinhood rows of the ACTIVE network only
        // (beta and production share the table). A Robinhood address recorded
        // on the other network gets no cap here, so its callout stays unpriced
        // (skippedNoPrice) and retires at the window — never priced off a row
        // that is not ours. The `OR` is spread into a fresh array because the
        // fragment is `as const` (a readonly tuple) and Prisma's `OR` takes a
        // mutable TokenLaunchWhereInput[].
        AND: [{ OR: [...ROBINHOOD_NETWORK_FILTER.OR] }],
      },
      select: { mint: true, marketCapUsd: true },
    });
    for (const l of launches) {
      const cap = l.marketCapUsd == null ? null : Number(l.marketCapUsd);
      // A null or non-finite cap is a REFUSAL to price, never a zero — the
      // same rule the alerts engine states at lib/alerts.ts:102.
      if (cap != null && Number.isFinite(cap) && cap > 0) capByMint.set(l.mint, cap);
    }
  }

  let skippedNoPrice = 0;
  let expired = 0;

  // Retire a callout we cannot price once its resolve window has elapsed.
  //
  // Without this, an unpriceable row (a MARKET call, a zero baseline, a token
  // the indexer has no cap for) is skipped forever while staying status OPEN.
  // The query is `where status OPEN, orderBy createdAt asc, take 500`, so those
  // permanent skips accumulate at the FRONT of the queue and eventually fill
  // the whole page — starving every newer callout of a resolve pass. Marking
  // them RESOLVED at the same deadline a priced callout would hit keeps the
  // window bounded. No reward is written: they never earned one.
  async function retireIfExpired(
    c: { id: string; lastMultipleAwarded: number },
    calledAtMs: number
  ): Promise<boolean> {
    if (Date.now() - calledAtMs < CALLOUT_RESOLVE_WINDOW_MS) return false;
    const done = await prisma.callout.updateMany({
      where: {
        id: c.id,
        status: "OPEN",
        lastMultipleAwarded: c.lastMultipleAwarded,
      },
      data: { status: "RESOLVED", resolvedAt: new Date() },
    });
    return done.count > 0;
  }

  let awardedRows = 0;
  let pointsAwarded = 0;
  let resolved = 0;

  for (const c of open) {
    try {
      const calledAtMs = c.createdAt.getTime();

      // DEMO_MODE keeps the seeded curve so the demo board still animates.
      // Everything else is priced from real indexed data or is not priced.
      let multiple: number;
      if (DEMO_MODE) {
        multiple = simulateCalloutMultiple(c.id, calledAtMs, now);
      } else {
        // MARKET calls measure from marketPriceCents, not a market cap, and
        // there is no current-price feed for them here — they are left OPEN
        // rather than resolved on a number that does not apply.
        if (c.subjectKind !== "TOKEN") {
          skippedNoPrice++;
          if (await retireIfExpired(c, calledAtMs)) expired++;
          continue;
        }
        const baseline = c.calledAtMarketCapUsd;
        const current = capByMint.get(c.subjectId);
        // Baseline 0 means the call was recorded with no cap on file (the
        // column's default). A ratio against 0 is infinite, not a 1×, so the
        // row is skipped rather than awarded.
        if (!baseline || baseline <= 0 || current == null) {
          skippedNoPrice++;
          if (await retireIfExpired(c, calledAtMs)) expired++;
          continue;
        }
        multiple = current / baseline;
      }

      // Floor to the whole multiple, never below 1, and NEVER ABOVE
      // CALLOUT_MAX_MULTIPLE. The cap matters more on real prices than it did
      // on the simulated curve: simulateCalloutMultiple was itself capped at
      // 50× (callouts.ts:80-81), so the old path could not exceed it, whereas
      // current/baseline is unbounded — a token that genuinely 1000×'d, or one
      // whose recorded baseline was a near-zero cap, would mint
      // calloutRewardDelta all the way up with nothing to stop it.
      // CALLOUT_MAX_MULTIPLE was already the resolve trigger below; it is now
      // also the award ceiling, which is what "max multiple" always implied.
      const m = Math.min(
        CALLOUT_MAX_MULTIPLE,
        Math.max(1, Math.floor(multiple))
      );

      const updates: {
        lastMultipleAwarded?: number;
        status?: "RESOLVED";
        resolvedAt?: Date;
      } = {};

      let delta = 0;
      if (m > c.lastMultipleAwarded) {
        delta = calloutRewardDelta(c.lastMultipleAwarded, m);
        updates.lastMultipleAwarded = m;
      }

      // Stop tracking once the window closes or the multiple caps out.
      if (
        now - calledAtMs >= CALLOUT_RESOLVE_WINDOW_MS ||
        m >= CALLOUT_MAX_MULTIPLE
      ) {
        updates.status = "RESOLVED";
        updates.resolvedAt = new Date(now);
      }

      if (Object.keys(updates).length === 0) continue;

      // ONE transaction, guarded — the reward row and the
      // lastMultipleAwarded advance commit together (a crash between
      // them used to leave a stale watermark the next run re-awarded
      // from). The updateMany's optimistic where (status still OPEN,
      // watermark unmoved) makes overlapping runs idempotent: only
      // the first to advance the row creates the reward; the loser
      // matches 0 rows and skips.
      const applied = await prisma.$transaction(async (tx) => {
        const advanced = await tx.callout.updateMany({
          where: {
            id: c.id,
            status: "OPEN",
            lastMultipleAwarded: c.lastMultipleAwarded,
          },
          data: updates,
        });
        if (advanced.count === 0) return false;
        if (delta > 0) {
          await tx.calloutReward.create({
            data: {
              calloutId: c.id,
              userId: c.userId,
              amount: delta,
              multiple: m,
            },
          });
        }
        return true;
      });
      if (!applied) continue;

      if (updates.status === "RESOLVED") resolved++;
      if (delta > 0) {
        awardedRows++;
        pointsAwarded += delta;
        // Realtime nudge → the caller gets an exciting climb toast
        // (CalloutRewardToaster subscribes to callouts:<userId>).
        // Best-effort, AFTER commit; never blocks the resolve loop.
        // Hold + remove the channel so the singleton admin client
        // doesn't leak a RealtimeChannel per award (the auction bid
        // pattern — auctions/[id]/bid/route.ts).
        const ch = supabaseAdmin.channel(`callouts:${c.userId}`);
        try {
          await ch.send({
            type: "broadcast",
            event: "climb",
            payload: {
              subjectName: c.subjectName,
              multiple: m,
              amount: delta,
            },
          });
        } catch {
          /* best-effort — never blocks the resolve loop */
        } finally {
          void supabaseAdmin.removeChannel(ch);
        }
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
    // Reported, not swallowed: rows we declined to price (a MARKET call, a
    // missing baseline, or a token the indexer has no current cap for). A
    // silent skip reads as "everything was covered".
    skippedNoPrice,
    // Unpriceable rows retired at their window deadline so they stop
    // occupying the OPEN queue. Reported, not silent.
    expired,
    priceSource: DEMO_MODE ? "SIMULATED_DEMO_CURVE" : "INDEXED_MARKET_CAP",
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
