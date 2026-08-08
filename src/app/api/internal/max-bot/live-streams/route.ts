// GET /api/internal/max-bot/live-streams
//
// Internal-key gated. Returns every stream currently in status =
// LIVE with `coPilotEnabled = true`, so the Node realtime worker
// can call this at boot and reconcile its bot registry against the
// canonical DB state.
//
// Why: the Node service is stateless across restarts — its
// `bot registry` is an in-process Map. After a deploy / redeploy /
// crash, that Map is empty even though there might be LIVE streams
// with Co-Pilot enabled whose Max-bots silently disappeared from
// the LiveKit room. This endpoint lets the worker walk the DB once
// at startup and re-spawn every bot that should exist.
//
// The worker calls /max-bot/spawn for each row in the response,
// which is idempotent (already-running bots return ok=true,
// alreadyRunning=true). So firing reconcile on every boot is safe.
//
// Auth: `x-internal-key` header must match the shared secret
// (INTERNAL_API_KEY env var, falls back to SUPABASE_SERVICE_ROLE_KEY
// to match the rest of the internal surface).

import { timingSafeEqual } from "node:crypto";
import { NextResponse } from "next/server";
import { listLiveCopilotStreams } from "@/lib/max/bot-lifecycle";

// Uses node:crypto (timingSafeEqual) + Prisma — Node runtime, never edge.
export const runtime = "nodejs";

/** Constant-time secret compare — the codebase standard (see
 *  diamonds/cron/reconcile-vault). `===` short-circuits at the first differing
 *  byte, leaking the secret prefix-by-prefix to a caller who can time this
 *  route, and that secret is often the Supabase service-role key via the
 *  fallback below. Length is compared first because timingSafeEqual throws on
 *  a length mismatch; the length itself is not the secret. */
function keyMatches(provided: string, expected: string): boolean {
  const a = Buffer.from(provided);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

function requireInternalKey(req: Request): boolean {
  const expected =
    process.env.INTERNAL_API_KEY ?? process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!expected) return false;
  const got = req.headers.get("x-internal-key");
  return !!got && keyMatches(got, expected);
}

export async function GET(req: Request) {
  if (!requireInternalKey(req)) {
    return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });
  }
  try {
    const streams = await listLiveCopilotStreams();
    return NextResponse.json({ streams });
  } catch (err) {
    console.error("[internal/max-bot/live-streams] query failed:", err);
    return NextResponse.json({ error: "QUERY_FAILED" }, { status: 500 });
  }
}
