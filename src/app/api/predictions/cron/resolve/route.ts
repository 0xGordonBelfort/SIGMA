// /api/predictions/cron/resolve — the automated half of the oracle layer.
//
// Two passes, in this order:
//
//   1. RESOLVE — for every AUTOMATED market past its resolution time with no
//      proposal yet, run the resolver. A source that answers proposes; a
//      source that cannot answer leaves the market alone, and it falls
//      through to the human path with a dispute window. Nothing here guesses.
//
//   2. FINALIZE — for every PROPOSED market whose challenge window has
//      elapsed with no open challenge, move it to FINAL, which is what
//      unlocks settlement.
//
// ⚠️ THE CRON NEVER NAMES AN OUTCOME ITSELF. It only relays what a source
// returned. If every source is down, markets stay unresolved — visibly stuck
// is a state a human can fix; silently settled on a guess is not.
//
// Scheduling: vercel.json. Vercel Cron issues GET with a bearer token; POST is
// kept for the manual/admin path, same as the other crons.

import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { isCronAuthorized } from "@/lib/cronAuth";
import {
  RESOLUTION_SELECT,
  finalizeIfClean,
  runAutomatedResolver,
} from "@/lib/predictions/oracle/service";

export const dynamic = "force-dynamic";
// isCronAuthorized uses node:crypto (timingSafeEqual) — Node runtime, never edge.
export const runtime = "nodejs";
// Matches every other cron in this repo.
export const maxDuration = 60;

/** Bounded so one run cannot hold a serverless invocation open indefinitely.
 *  Anything not reached is picked up on the next tick — the markets are not
 *  going anywhere, and a half-finished run that timed out mid-write is worse
 *  than a smaller one that completed. */
const MAX_PER_RUN = 100;

/** ⚠️ WALL-CLOCK BUDGET, AND IT IS NOT DECORATIVE.
 *
 *  Each market's resolver may make a NETWORK call — the Pyth historical source
 *  carries an 8s timeout — so 100 markets against a slow or half-dead upstream
 *  is up to 800 seconds. Without a budget the invocation is simply killed
 *  partway through, which loses nothing (each market commits independently)
 *  but silently stops the sweep at an arbitrary point with no record of where.
 *  Stopping deliberately, and SAYING how many were skipped, is the difference
 *  between "the run was short" and "the run was truncated". */
const RUN_BUDGET_MS = 45_000;

async function run() {
  const now = Date.now();
  const nowDate = new Date(now);

  // ── Pass 1: automated resolution ──
  const pending = await prisma.predictionMarket.findMany({
    where: {
      resolutionState: "UNRESOLVED",
      resolvesAt: { lte: nowDate },
      // Thesis markets are never settled (founder 2026-10-24).
      tokenMint: null,
      // Only markets a resolver can actually read. Selecting on the spec
      // rather than on oracleSource means rows written before this layer
      // existed are still picked up.
      pythFeedId: { not: null },
      comparator: { not: null },
      thresholdUsd: { not: null },
      status: { in: ["OPEN", "CLOSED"] },
    },
    select: RESOLUTION_SELECT,
    orderBy: { resolvesAt: "asc" },
    take: MAX_PER_RUN,
  });

  const started = Date.now();
  const resolved: { slug: string; code: string; detail?: string }[] = [];
  let skippedForBudget = 0;
  for (const m of pending) {
    if (Date.now() - started > RUN_BUDGET_MS) {
      skippedForBudget++;
      continue;
    }
    try {
      const r = await runAutomatedResolver(m, now);
      resolved.push({ slug: m.slug, code: r.proposed ? `PROPOSED:${r.code}` : r.code, detail: r.detail });
    } catch (e) {
      // One market's source failing must not abort the sweep for the rest.
      resolved.push({
        slug: m.slug,
        code: "RESOLVER_THREW",
        detail: e instanceof Error ? e.message : "unknown",
      });
    }
  }

  // ── Pass 2: finalize elapsed windows ──
  const elapsed = await prisma.predictionMarket.findMany({
    where: {
      resolutionState: "PROPOSED",
      disputeWindowEndsAt: { lte: nowDate },
      tokenMint: null,
    },
    select: { id: true, slug: true },
    orderBy: { disputeWindowEndsAt: "asc" },
    take: MAX_PER_RUN,
  });

  const finalized: { slug: string; finalized: boolean; reason?: string }[] = [];
  for (const m of elapsed) {
    // Finalizing is pure database work and cheap, but it runs AFTER the
    // resolver pass has possibly eaten the budget — so it gets its own small
    // allowance rather than being skipped entirely on a slow run.
    if (Date.now() - started > RUN_BUDGET_MS + 8_000) {
      skippedForBudget++;
      continue;
    }
    try {
      const r = await finalizeIfClean(m.id, now);
      finalized.push({ slug: m.slug, ...r });
    } catch (e) {
      finalized.push({
        slug: m.slug,
        finalized: false,
        reason: e instanceof Error ? e.message : "unknown",
      });
    }
  }

  return {
    ok: true,
    scannedForResolution: pending.length,
    proposed: resolved.filter((r) => r.code.startsWith("PROPOSED")).length,
    scannedForFinalize: elapsed.length,
    finalized: finalized.filter((f) => f.finalized).length,
    // NO SILENT TRUNCATION. A run that ran out of time says so and says how
    // much it left; the next tick picks those up.
    skippedForBudget,
    elapsedMs: Date.now() - started,
    // Full detail returned so a run that proposed nothing says WHY per market
    // — "the source was out of window" and "there was nothing to do" are very
    // different, and a bare count cannot tell them apart.
    resolutionDetail: resolved,
    finalizeDetail: finalized,
  };
}

export async function GET(req: Request) {
  if (!(await isCronAuthorized(req))) {
    return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });
  }
  return NextResponse.json(await run());
}

export async function POST(req: Request) {
  if (!(await isCronAuthorized(req))) {
    return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });
  }
  return NextResponse.json(await run());
}
