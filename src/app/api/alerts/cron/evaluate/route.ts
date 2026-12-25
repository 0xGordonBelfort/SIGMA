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
import { timingSafeEqual } from "crypto";
import { getCurrentUser } from "@/lib/auth";
import { isAdminUser } from "@/lib/admin";
import { runAlertSweep } from "@/lib/alerts";
import { withFigures } from "@/lib/marketTokens/figures";

export const dynamic = "force-dynamic";
// Explicit cap (the other crons' 60 s) rather than the plan default, so a
// slow sweep is cut at a known bound and the next tick picks up the rest.
export const maxDuration = 60;

function bearerTokenMatches(authHeader: string, token: string): boolean {
  const provided = Buffer.from(authHeader);
  const expected = Buffer.from(`Bearer ${token}`);
  return provided.length === expected.length && timingSafeEqual(provided, expected);
}

async function isCronAuthorized(req: Request): Promise<boolean> {
  const authHeader = req.headers.get("authorization") ?? "";
  const tokens = [process.env.SIGMA_INTERNAL_TOKEN, process.env.CRON_SECRET].filter(
    (t): t is string => !!t
  );
  if (tokens.some((t) => bearerTokenMatches(authHeader, t))) return true;
  const me = await getCurrentUser();
  return !!me && isAdminUser(me);
}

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
