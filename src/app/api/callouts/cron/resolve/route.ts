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
// The multiple is `currentMarketCap / calledAtMarketCapUsd` from the
// indexer. The ONE exception is a FIXTURE subject on a DEMO_MODE build (a
// mock token never moves): that call climbs on the deterministic seeded
// curve — see simulateCalloutMultiple. A real call is never simulated, and a
// simulated climb mints no Diamond Points at all (it only moves the watermark
// the demo board reads).

import { NextResponse } from "next/server";
import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { isCronAuthorized } from "@/lib/cronAuth";
import { supabaseAdmin } from "@/lib/supabase/server";
import { DEMO_MODE } from "@/lib/demoMode";
import { ROBINHOOD_NETWORK_FILTER } from "@/lib/launchpad/evmNetwork";
import {
  fixtureCatalogMints,
  isFixtureCalloutSubject,
} from "@/lib/callouts/fixtureSubject";
import {
  CALLOUT_MAX_MULTIPLE,
  CALLOUT_RESOLVE_WINDOW_MS,
  calloutRewardDelta,
  simulateCalloutMultiple,
} from "@/lib/launchpad/callouts";

export const dynamic = "force-dynamic";
// isCronAuthorized uses node:crypto (timingSafeEqual) — Node runtime, never edge.
export const runtime = "nodejs";
// Explicit cap (the other crons' 60 s) rather than the plan default, so a
// slow sweep is cut at a known bound and the next tick picks up the rest.
export const maxDuration = 60;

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
  // The seeded time curve is now reachable ONLY under DEMO_MODE, and ONLY for
  // fixture subjects (founder 2026-10-19 — see isFixtureSubject below). It is
  // a deterministic xorshift of elapsed minutes — every call climbs regardless
  // of price — and it was minting real CalloutReward rows into the points
  // balance, real users' calls on real tokens included.
  const now = Date.now();
  // EVERY OPEN ROW, NOT THE 500 OLDEST. This read was `take: 500` with no
  // cursor, and a callout only leaves OPEN at 50× or after its 7-day window —
  // so once more than 500 were open at once, every newer call sat behind rows
  // that were not due and was never priced (missed climb rewards, missed
  // broadcasts, then priced late at whatever the cap was by then). Paged by a
  // stable (createdAt, id) cursor, narrow select, with a hard ceiling so a
  // runaway table cannot blow the function's memory; the processing loop
  // below has its own time budget and reports what it deferred.
  const PAGE = 500;
  const MAX_ROWS = 20_000;
  const calloutSelect = {
    id: true,
    userId: true,
    subjectKind: true,
    subjectId: true,
    subjectName: true,
    createdAt: true,
    lastMultipleAwarded: true,
    calledAtMarketCapUsd: true,
  } as const;
  type OpenCallout = Prisma.CalloutGetPayload<{ select: typeof calloutSelect }>;
  const open: OpenCallout[] = [];
  for (;;) {
    const last = open.length > 0 ? open[open.length - 1] : null;
    const page = await prisma.callout.findMany({
      where: { status: "OPEN" },
      orderBy: [{ createdAt: "asc" }, { id: "asc" }],
      take: PAGE,
      ...(last ? { cursor: { id: last.id }, skip: 1 } : {}),
      select: calloutSelect,
    });
    open.push(...page);
    if (page.length < PAGE || open.length >= MAX_ROWS) break;
  }

  // One batched read of the current market caps for every TOKEN subject in
  // this page — not a per-callout query inside the loop.
  const tokenMints = Array.from(
    new Set(open.filter((c) => c.subjectKind === "TOKEN").map((c) => c.subjectId))
  );
  const capByMint = new Map<string, number>();
  // Every mint that HAS a TokenLaunch row, priced or not — a real row always
  // wins over the fixture catalog, exactly as it does for the POST baseline.
  const launchedMints = new Set<string>();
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
      launchedMints.add(l.mint);
      const cap = l.marketCapUsd == null ? null : Number(l.marketCapUsd);
      // A null or non-finite cap is a REFUSAL to price, never a zero — the
      // same rule the alerts engine states at lib/alerts.ts:102.
      if (cap != null && Number.isFinite(cap) && cap > 0) capByMint.set(l.mint, cap);
    }
  }

  // FIXTURE SUBJECTS — the only calls the seeded curve may price (founder
  // 2026-10-19), by the one rule the callout board and feed also use
  // (src/lib/callouts/fixtureSubject.ts): a TOKEN call on a fixture-catalog
  // mint (FAKE_SIGMA_LAUNCHES, which POST /api/callouts backfills its baseline
  // from) or an over-length …sigma terminal fixture, with no TokenLaunch row;
  // or a MARKET call on a demo prediction market (`demo-market-…`) or a demo
  // room — MarketEngagementRow posts both with the switch on. A MARKET id is
  // never a mint, so the launch check passes it through. Built per run and
  // only on a DEMO_MODE build; off it nothing is simulated.
  const fixtureLaunchMints = DEMO_MODE ? fixtureCatalogMints() : null;
  const isFixtureSubject = (c: { subjectKind: string; subjectId: string }) =>
    fixtureLaunchMints !== null &&
    !launchedMints.has(c.subjectId) &&
    isFixtureCalloutSubject(c, fixtureLaunchMints);

  let skippedNoPrice = 0;
  let expired = 0;
  // Per-row price source, reported below: how many rows each source priced.
  let pricedIndexed = 0;
  let pricedSimulated = 0;

  // Retire a callout we cannot price once its resolve window has elapsed.
  //
  // Without this, an unpriceable row (a MARKET call, a zero baseline, a token
  // the indexer has no cap for) is skipped forever while staying status OPEN.
  // The read is oldest-first (and was once capped at 500 with no cursor), so
  // those permanent skips accumulate at the FRONT of the queue — starving
  // newer callouts of the run's time budget. Marking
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
  // Rows not reached before the time budget ran out — the next tick takes
  // them. Reported so a backlog is visible rather than silent.
  let deferredForBudget = 0;
  // maxDuration is 60 s; stop starting new rows with headroom to respond.
  const RUN_BUDGET_MS = 45_000;

  for (const c of open) {
    if (Date.now() - now > RUN_BUDGET_MS) {
      deferredForBudget++;
      continue;
    }
    try {
      const calledAtMs = c.createdAt.getTime();

      // A fixture subject on a DEMO_MODE build keeps the seeded curve so the
      // demo board still animates. Every real call — whatever the flag — is
      // priced from real indexed data or is not priced.
      let multiple: number;
      // A SIMULATED CLIMB EARNS NOTHING. The seeded curve rises regardless of
      // price, and its CalloutReward rows were summed into the caller's real
      // balance — a beta user calling a fixture token collected up to ~9,100
      // fabricated Diamond Points. The watermark still advances; no reward
      // row is written and no "climb" toast is sent, because there is nothing
      // real to celebrate. The demo callout board animates BOTH columns off
      // the watermark: bestMultiple reads it directly, and with fixture
      // subjects included /api/callouts/leaderboard derives a fixture call's
      // points as calculateCalloutReward(lastMultipleAwarded) — the 1x base
      // plus the full climb, exactly what a real call's ledger sums to —
      // instead of summing reward rows, so points and multiple stay in step.
      let simulated = false;
      if (isFixtureSubject(c)) {
        multiple = simulateCalloutMultiple(c.id, calledAtMs, now);
        pricedSimulated++;
        simulated = true;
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
        pricedIndexed++;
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
        delta = simulated ? 0 : calloutRewardDelta(c.lastMultipleAwarded, m);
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
    processed: open.length - deferredForBudget,
    // Open rows left for the next tick because this run hit its time budget.
    deferredForBudget,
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
    // Per row now, not per build: real calls are always INDEXED_MARKET_CAP;
    // only fixture subjects on a DEMO_MODE build are SIMULATED_DEMO_CURVE.
    priceSource: {
      INDEXED_MARKET_CAP: pricedIndexed,
      SIMULATED_DEMO_CURVE: pricedSimulated,
    },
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
