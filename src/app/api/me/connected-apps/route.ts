// GET /api/me/connected-apps — what the welcome tour's Connected Apps slide
// shows for the signed-in account (src/lib/connected-apps/state.ts):
// whether MAXX AI unlocks ChatGPT, Grok and Claude, whether X can be and is
// linked, whether keys can be stored, and each stored key's last four
// characters. Never a key.
//
//   401 { ok: false, error: "UNAUTHENTICATED" }   signed out (or frozen)
//   200 ConnectedAppsState                         everything else; a piece
//       the server cannot read falls back to FALLBACK_STATE's (locked)
//
// Per-account and live: never cached.

import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { getConnectedAppsState } from "@/lib/connected-apps/state";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const NO_STORE = { "Cache-Control": "no-store" };

export async function GET() {
  let user: Awaited<ReturnType<typeof getCurrentUser>>;
  try {
    user = await getCurrentUser();
  } catch (e) {
    console.error("[me/connected-apps] session unreadable:", e instanceof Error ? e.name : typeof e);
    return NextResponse.json({ ok: false, error: "SERVER_ERROR" }, { status: 500, headers: NO_STORE });
  }
  if (!user) {
    return NextResponse.json({ ok: false, error: "UNAUTHENTICATED" }, { status: 401, headers: NO_STORE });
  }
  const state = await getConnectedAppsState(user);
  return NextResponse.json(state, { headers: NO_STORE });
}
