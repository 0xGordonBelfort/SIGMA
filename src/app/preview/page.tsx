// ─────────────────────────────────────────────────────────────────────
//  /preview — the ONE dev-only preview route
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
// MOCK DATA: this route hard-404s outside `next dev`, so the fixtures below
// can never reach a real surface. They are therefore supplied DIRECTLY as
// props (rail columns, community rows, feed items, the profile stub) rather
// than by flipping NEXT_PUBLIC_DEMO_MODE — that flag is app-wide and must
// stay at 0.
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
import { notFound } from "next/navigation";
import { getCommunities } from "@/lib/communities/discovery";
import { PreviewShell } from "./PreviewShell";
import { PREVIEW_COMMUNITIES } from "./communitiesFixture";

export const dynamic = "force-dynamic";

export const metadata = {
  title: "Sigma — Dev Preview",
};

export default async function PreviewPage() {
  if (process.env.NODE_ENV !== "development") notFound();

  // Prefer REAL rows; fall back to the fixture only when the query comes
  // back empty (the beta database has no Community rows) or unavailable.
  let communities = PREVIEW_COMMUNITIES;
  try {
    const real = await getCommunities();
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
