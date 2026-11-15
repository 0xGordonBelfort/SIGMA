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
// (INTERNAL_API_KEY env var only — no SUPABASE_SERVICE_ROLE_KEY fallback;
// unset means every call is refused). Constant-time compare lives in
// src/lib/internalKey.ts.

import { NextResponse } from "next/server";
import { internalKeyMatches } from "@/lib/internalKey";
import { listLiveCopilotStreams } from "@/lib/max/bot-lifecycle";

// Uses node:crypto (timingSafeEqual, via internalKey) + Prisma — Node runtime, never edge.
export const runtime = "nodejs";

function requireInternalKey(req: Request): boolean {
  return internalKeyMatches(req.headers.get("x-internal-key"));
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
