// /api/alerts/cron/evaluate — the alert sweep.
//
// Auth: server-to-server bearer matching SIGMA_INTERNAL_TOKEN or
// CRON_SECRET (the pattern every other cron route in this repo uses), or
// an admin session so the sweep can be run by hand while iterating.
//
// The sweep itself refuses to fire on missing or stale indexer data — see
// the honesty rules at the top of src/lib/alerts.ts. This route only
// authenticates and reports; it does not decide anything.

import { NextResponse } from "next/server";
import { isCronAuthorized } from "@/lib/cronAuth";
import { runAlertSweep } from "@/lib/alerts";
import { withFigures } from "@/lib/marketTokens/figures";

// isCronAuthorized uses node:crypto (timingSafeEqual) — Node runtime, never edge.
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
// Explicit cap (the other crons' 60 s) rather than the plan default, so a
// slow sweep is cut at a known bound and the next tick picks up the rest.
export const maxDuration = 60;

async function handle(req: Request) {
  if (!(await isCronAuthorized(req))) {
    return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });
  }
  try {
    const result = await runAlertSweep(withFigures);
    return NextResponse.json({ ok: true, ...result });
  } catch (e) {
    console.error("[alerts/cron] sweep failed:", (e as Error).message);
    return NextResponse.json({ error: "SWEEP_FAILED" }, { status: 500 });
  }
}

// Vercel Cron invokes GET; POST is kept for manual/server-to-server runs.
export async function GET(req: Request) {
  return handle(req);
}
export async function POST(req: Request) {
  return handle(req);
}
