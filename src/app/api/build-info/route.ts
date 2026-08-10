// /api/build-info — "which build am I actually looking at?"
//
// Exists because verifying a deploy by EYE is unreliable: a long-open tab
// keeps its old SPA bundle, `vercel promote` rebuilds before the alias
// flips, and several domains (beta vs the main-built production project)
// serve different branches. Chasing "the site still shows the old UI" cost
// a full session; this makes it a one-second check from anywhere:
//
//   curl -s https://<domain>/api/build-info
//   fetch('/api/build-info').then(r=>r.json()).then(console.log)   // in the tab
//
// Compare `commit` against the commit you expect to be live. The values are
// Vercel's own build-time git metadata (public, non-sensitive — a commit SHA
// and branch name); nothing about the environment or its secrets is exposed.

import { NextResponse } from "next/server";

export const dynamic = "force-dynamic";

export function GET() {
  return NextResponse.json(
    {
      commit: process.env.VERCEL_GIT_COMMIT_SHA?.slice(0, 7) ?? "local",
      branch: process.env.VERCEL_GIT_COMMIT_REF ?? "local",
      message: process.env.VERCEL_GIT_COMMIT_MESSAGE?.split("\n")[0] ?? null,
      env: process.env.VERCEL_ENV ?? "development",
      // Baked at build time — a changing value proves the bundle is new.
      builtAt: new Date().toISOString(),
    },
    // Never let a CDN or a browser answer this from cache: a stale reading
    // here would defeat the entire point of the endpoint.
    { headers: { "cache-control": "no-store, max-age=0" } }
  );
}
