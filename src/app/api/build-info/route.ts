// /api/build-info — "which build am I actually looking at?"
//
// Exists because verifying a deploy by EYE is unreliable: a long-open tab
// keeps its old SPA bundle, `vercel promote` rebuilds before the alias
// flips, dev servers go stale and serve nothing, and several domains (beta
// vs the main-built production project) run different branches. Chasing
// "the site still shows the old UI" cost a full session; this makes it a
// one-second check from anywhere:
//
//   curl -s https://<domain>/api/build-info
//   fetch('/api/build-info').then(r=>r.json()).then(console.log)   // in the tab
//
// Compare `commit` against what you expect to be live — the short SHA is
// the one PUBLIC field that identifies a build.
//
// `branch` and `message` are ADMIN-ONLY. The commit subject was public, and
// subjects here describe what was just fixed ("…SSRF, headers, ops"), so
// anyone could watch which vulnerabilities were patched and when on the
// public beta. Signed-in admins still get both for deploy forensics.

import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { isAdminUser } from "@/lib/admin";

export const dynamic = "force-dynamic";

/** Vercel sets its VERCEL_GIT_* vars to the EMPTY STRING (not undefined) on
 *  deployments with no git context — a CLI `vercel deploy` from an exported
 *  tree is exactly that case — so `??` alone silently reports "". */
function firstNonEmpty(...vals: (string | undefined)[]): string | null {
  for (const v of vals) if (v && v.trim() !== "") return v.trim();
  return null;
}

// Git-integration builds get VERCEL_GIT_COMMIT_SHA for free. CLI deploys
// carry no git context, so they pass SIGMA_BUILD_COMMIT explicitly:
//   vercel deploy --prod --build-env SIGMA_BUILD_COMMIT=$(git rev-parse HEAD)
const COMMIT = firstNonEmpty(
  process.env.SIGMA_BUILD_COMMIT,
  process.env.VERCEL_GIT_COMMIT_SHA
);

// Cold-start timestamp — NOT the build time (a dynamic route's module scope
// runs per lambda instance). Named for what it actually is: two different
// readings only prove the instance recycled, never that the build changed.
// `commit` is the field that identifies the build.
const BOOTED_AT = new Date().toISOString();

export async function GET() {
  let admin = false;
  try {
    admin = isAdminUser(await getCurrentUser());
  } catch {
    admin = false;
  }
  return NextResponse.json(
    {
      commit: COMMIT ? COMMIT.slice(0, 7) : "unknown (no git context)",
      ...(admin
        ? {
            branch:
              firstNonEmpty(process.env.VERCEL_GIT_COMMIT_REF) ?? "unknown",
            message:
              firstNonEmpty(process.env.VERCEL_GIT_COMMIT_MESSAGE)?.split(
                "\n"
              )[0] ?? null,
          }
        : {}),
      env: firstNonEmpty(process.env.VERCEL_ENV) ?? "development",
      deploymentId: firstNonEmpty(process.env.VERCEL_DEPLOYMENT_ID) ?? null,
      serverBootedAt: BOOTED_AT,
    },
    // Never let a CDN or browser answer this from cache: a stale reading here
    // would defeat the entire point of the endpoint.
    { headers: { "cache-control": "no-store, max-age=0" } }
  );
}
