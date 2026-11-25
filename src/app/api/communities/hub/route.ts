// GET /api/communities/hub?demo=0|1 — the DEX Creators tab's communities hub
// (lib/communities/creatorsHub), on its own (2026-11-24).
//
// WHY A ROUTE. The tab used to get its directory only inside the /launchpad
// page payload, so a click on Creators waited for the whole force-dynamic page
// to re-run on the server (fair launches, thesis markets, the viewer block,
// then the hub) before anything but a skeleton could paint — the slowest tab
// by ~130 ms signed out, more signed in (docs/creators-tab-load-2026-11-24.md,
// cause 1). Served here, the client keeps the last answer in a module-level
// store (lib/communities/useCreatorsHub.ts), warms it on idle after /launchpad
// loads, and a click paints that copy at once while this route refreshes it.
// The page still reads the hub for a ?tab=creator request (a load, a reload,
// an arrival from another route), so those paint it with the first payload.
//
// THE SAME LOADER, nothing of its own: the directory and the Pre-launch
// campaigns come from loadCreatorsHub exactly as the page reads them.
//
// THE DEMO SWITCH. The client says which switch its page was rendered with
// (`demo`, pinned for the page — DemoModeContext); the server's own reading of
// the viewer (getDemoMode: the cookie, honoured only for a signed-in viewer)
// can only narrow it. So a page pinned OFF never receives the demo stand-in
// even if the cookie flipped meanwhile, and a page pinned ON gets real rows
// once the server no longer honours the cookie.
//
// SIGNED-IN ONLY, like the page it serves. /launchpad is an (app) page, and
// its data leaking to signed-out requests was a finding of the same
// investigation (its "security side finding"); this route must not be a
// second door to the same directory. API routes skip the middleware's
// session gate, so the check is here: no user (signed out, or a frozen
// account) → 401, before any directory read.
//
// Nothing is cached: every answer is a fresh read (no s-maxage, no
// unstable_cache — how fresh the directory must be is the founder's call).
// A failed directory read answers 503 with the same { ok: false } the page
// passes, so the tab says "couldn't load" rather than painting an empty
// directory.
import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { getDemoMode } from "@/lib/demoModeServer";
import { loadCreatorsHub } from "@/lib/communities/creatorsHub";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const user = await getCurrentUser().catch(() => null);
  if (!user) {
    return NextResponse.json({ hub: { ok: false }, error: "Sign in" }, { status: 401 });
  }
  const wantsDemo = new URL(req.url).searchParams.get("demo") === "1";
  const demo = wantsDemo ? await getDemoMode() : false;
  const hub = await loadCreatorsHub(demo);
  // The body's shape is the client store's (useCreatorsHub.ts): { hub }.
  return NextResponse.json({ hub }, { status: hub.ok ? 200 : 503 });
}
