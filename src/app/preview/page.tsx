// ─────────────────────────────────────────────────────────────────────
//  /preview — the ONE preview route. REACHABLE IN PRODUCTION.
// ─────────────────────────────────────────────────────────────────────
//
// Consolidates the four separate replicas that used to live at
// /rail-preview, /communities-preview, /userprofile-preview and
// /foryou-preview into a single route with a floating view switcher
// (/preview?view=rail | communities | profile | foryou).
//
// Each view mounts the REAL components — the real AppShell, the real
// ProfileHeader, the real FeedTabs, the real CommunitiesView — so what is
// reviewed here is what the auth-gated pages render.
//
// ⚠️ THE PRODUCTION GATE IS GONE (founder, 2026-10-09). This route used to
// open with `if (process.env.NODE_ENV !== "development") notFound();`, which
// 404'd it everywhere but `next dev`. The founder removed it deliberately:
// beta is their own review surface and their testers need to reach the
// marketplace, which lives here and nowhere else.
//
// WHAT THAT CHANGES, and it is not nothing. Earlier comments in this file
// (and in PreviewShell) argued that the fixtures here "can never reach a real
// surface" BECAUSE of that 404. That premise is void. Anyone who can load the
// beta URL can now load this page, and the beta URL is public — it serves
// /login to an unauthenticated request. So treat everything rendered here as
// publicly visible.
//
// MOCK DATA is still supplied DIRECTLY as props (rail columns, community
// rows, feed items, the profile stub) rather than by flipping
// NEXT_PUBLIC_DEMO_MODE — that reasoning survives and is now MORE important,
// not less: the flag is app-wide, and the fixtures must stay scoped to this
// route rather than leaking into the real surfaces that sit beside it.
//
// ⚠️ ONE CONTROL IS INERT HERE NOW. The shell's Auto / Dock / Modal buttons
// write `?goLive=`, but TopBarContext's readForcedGoLiveSurface() is itself
// guarded on NODE_ENV and folds to `return null` in a production build. That
// guard is deliberate and was LEFT IN PLACE — it is app-wide, and it exists
// so no query string can change the shipped dock-vs-modal rule for real
// users. The cost is that those three buttons do nothing on beta.
//
// ⚠️ THE FIXTURE VIEWER IS CHROME ONLY — THIS ROUTE IS NOT SESSIONLESS.
// Each view mounts AppShell with a hardcoded username="degen" /
// userId="preview-user" (inside the view's own client file, not here), which
// decides what the shell DRAWS and nothing else. Every write a view fires is a
// separate HTTP request that carries the dev browser's real Supabase cookies,
// so requireUser() on /api/* resolves the actually-signed-in developer: offers,
// hearts, follows and buy attempts are genuinely exercisable here, and a 401
// means nobody is signed in — not that /preview cannot write.
//
// The one thing the fiction does break is any read KEYED BY THE VIEWER'S
// HANDLE — /api/marketplace/holdings/<handle> asked for "degen" resolves that
// handle or 404s, rather than resolving you. Fixing that means threading a real
// viewer identity from this server component through PreviewShell into each
// view's AppShell call, which is a change across files the marketplace wiring
// pass does not own; it is recorded rather than half-done.

import { Suspense } from "react";
import { DEMO_MODE } from "@/lib/demoMode";
import { getCommunities } from "@/lib/communities/discovery";
import { PreviewShell } from "./PreviewShell";
import { PREVIEW_COMMUNITIES } from "./communitiesFixture";

export const dynamic = "force-dynamic";

export const metadata = {
  title: "Sigma — Dev Preview",
};

export default async function PreviewPage() {
  // No NODE_ENV gate — see the header. This route renders in production.

  // Prefer REAL rows; fall back to the fixture only when the query comes
  // back empty (the beta database has no Community rows) or unavailable.
  let communities = PREVIEW_COMMUNITIES;
  try {
    // Preview route outside (app): the build flag stands in for the viewer's
    // demo switch (same merge as before the switch existed).
    const real = await getCommunities(DEMO_MODE);
    if (real.length > 0) communities = real;
  } catch {
    /* DB unreachable in a sessionless dev preview — fixture stands in. */
  }

  return (
    // useSearchParams needs a Suspense boundary above it.
    <Suspense fallback={<div className="min-h-screen bg-ink-900" />}>
      <PreviewShell communities={communities} />
    </Suspense>
  );
}
