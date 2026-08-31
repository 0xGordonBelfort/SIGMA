// /api/collections/cron/render — advances image-render jobs.
//
// One tick renders up to MAX_PAGES_PER_RUN pages of the oldest unfinished job,
// stopping early on a wall-clock budget. A 10,000-piece collection at 100 per
// page is 100 pages; the cron simply keeps calling until the job reports
// COMPLETE.
//
// ⚠️ WHY NOT LOOP UNTIL DONE: a serverless invocation has a time limit, and a
// worker that ignores it is killed mid-page with its cursor unadvanced —
// which is survivable but wasteful. The budget below leaves room to persist
// progress and answer, so every tick makes durable progress.

import { NextResponse } from "next/server";
import { isCronAuthorized } from "@/lib/cronAuth";
import { renderNextJob } from "@/lib/mint/traits/renderWorker";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
// 60s, matching every other cron in this repo (subscriptions/renewals,
// market-tokens/sync). It was briefly 300 — which the build accepts, but the
// platform caps by plan, so a run that ASSUMED 300 would simply be killed at
// 60 mid-page. Survivable (the worker writes per piece and the next tick skips
// what already has art) but wasteful, and a budget that lies about its own
// ceiling is how a job appears to stall for no visible reason.
export const maxDuration = 60;

// Four pages of 100 is ~400 pieces per tick; at a one-minute schedule a
// 10,000-piece collection finishes in roughly 25 minutes.
const MAX_PAGES_PER_RUN = 4;
// Comfortably inside maxDuration, leaving room to persist and respond.
const RUN_BUDGET_MS = 50_000;

async function run() {
  const started = Date.now();
  const pages: unknown[] = [];

  for (let i = 0; i < MAX_PAGES_PER_RUN; i++) {
    if (Date.now() - started > RUN_BUDGET_MS) break;
    const result = await renderNextJob();
    // Idle — no job waiting. Stop rather than spinning.
    if (!result) break;
    pages.push(result);
    // A finished or wedged job frees the tick for the next one, but a job
    // that claimed nothing (another worker holds it) means stop.
    if (result.status === "CLAIMED_ELSEWHERE") break;
  }

  return {
    ok: true,
    pages: pages.length,
    elapsedMs: Date.now() - started,
    // Per-page detail: "rendered 0" and "nothing to do" are very different
    // and a bare count cannot tell them apart.
    detail: pages,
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
