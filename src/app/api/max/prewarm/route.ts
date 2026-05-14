// GET /api/max/prewarm
//
// Cheap warmup endpoint for the Max chat path. Called by clients
// (the MaxCoPilotDrawer) the instant the surface opens, BEFORE
// the user has typed anything, so by the time they hit send the
// downstream chat route is already hot in memory and the lore
// cache is hydrated.
//
// What this actually warms:
//
//   1. The Next.js route-handler module graph for /api/max/* — the
//      first request to a serverless route pays the cold-start
//      cost (module load, type erasure, V8 prep). Hitting prewarm
//      first means /api/max/chat is a warm route by the time the
//      user's real message lands.
//
//   2. `getActiveLore()` — the lore module has an in-process cache
//      (see src/lib/max/lore.ts). The first call hits the DB; every
//      subsequent call inside that process is an in-memory read.
//      Calling getActiveLore here populates the cache so the user's
//      first chat message doesn't pay the DB round-trip.
//
//   3. The Prisma client connection — first DB query in a process
//      establishes the connection pool. Doing it now means the
//      chat route's lore lookup doesn't pay it later.
//
// No auth required: this returns no user-scoped data and the
// underlying lore is the same set every viewer sees. Skipping auth
// keeps the warmup latency to a single DB roundtrip + the route
// boot — typically <100 ms in steady state.
//
// Response shape: `{ ok: true, loreCount }`. The loreCount is
// purely diagnostic (handy in the Network tab to confirm the
// warmup landed and the lore cache has content) — clients should
// ignore it.

import { NextResponse } from "next/server";
import { getActiveLore } from "@/lib/max/lore";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const lore = await getActiveLore();
    return NextResponse.json({ ok: true, loreCount: lore.length });
  } catch (err) {
    // Failure here is non-fatal — if the warmup can't reach the
    // DB, the real /api/max/chat call will retry and either
    // succeed or fall back to the keyword router. We still want
    // to return JSON so the client's fetch doesn't throw on parse.
    console.warn("[/api/max/prewarm] warmup failed:", err);
    return NextResponse.json(
      { ok: false, error: "warmup_failed" },
      { status: 200 }
    );
  }
}
