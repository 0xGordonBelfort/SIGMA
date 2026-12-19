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
// `db` is the one field that touches the database, and a post-deploy check
// reads it too:
//
//   curl -s https://sigmadex.io/api/build-info | jq -e '.db == "ok"'
//
// "ok" means a SELECT 1 through the app's own Prisma client answered within
// 3 s; "error" means it failed; "timeout" means it didn't answer in time. It
// exists because from 2026-11-25 17:12Z production's DATABASE_URL was not a
// postgresql:// URL, every signed-in page and DB-backed route threw, and this
// endpoint kept answering healthy for ~48 h because nothing in it touched the
// database. The reading is cached per instance for 20 s, failures included,
// so it can lag an outage or a recovery by that much; it is only ever one of
// those three words, never error text, the URL or an env value. See
// src/lib/dbHealth.ts. The status stays 200 whatever `db` says: `commit` is
// still a true answer while the database is down, and readers of `commit`
// keep working.
//
// `branch` and `message` are ADMIN-ONLY. The commit subject was public, and
// subjects here describe what was just fixed ("…SSRF, headers, ops"), so
// anyone could watch which vulnerabilities were patched and when on the
// public beta. Signed-in admins still get both for deploy forensics.

import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { isAdminUser } from "@/lib/admin";
import { prisma } from "@/lib/prisma";
import { rateLimit, rateLimited } from "@/lib/rateLimit";
import {
  DB_PROBE_BOUND_MS,
  createDbHealthCheck,
  within,
} from "@/lib/dbHealth";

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

// One per instance, at module scope: the 20 s cache and the
// one-query-in-flight guard live in this closure (src/lib/dbHealth.ts).
const dbHealth = createDbHealthCheck(() => prisma.$queryRaw`SELECT 1`);

// Public and unauthenticated, so an IP bucket like /api/callouts/leaderboard.
// 60 a minute is far above any deploy poll (one a second). Buckets are
// per-process (src/lib/rateLimit.ts), so this bounds a scripted loop; the
// cache above is what keeps the route off the connection pool.
const BUILD_INFO_LIMIT = { max: 60, windowMs: 60_000 };

async function isAdminCaller(): Promise<boolean> {
  try {
    return isAdminUser(await getCurrentUser());
  } catch {
    return false;
  }
}

export async function GET(req: Request) {
  const gate = await rateLimit(
    `build-info:ip:${
      req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "unknown"
    }`,
    BUILD_INFO_LIMIT
  );
  if (!gate.ok) return rateLimited(gate.retryAfterMs);

  // Both bounded, side by side. getCurrentUser() reads the User row for a
  // signed-in caller, so a hung database would otherwise hold an admin's
  // response past the bound; past it, the caller is answered as a non-admin.
  const [admin, db] = await Promise.all([
    within(isAdminCaller(), DB_PROBE_BOUND_MS, false),
    dbHealth(),
  ]);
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
      db,
    },
    // Never let a CDN or browser answer this from cache: a stale reading here
    // would defeat the entire point of the endpoint.
    { headers: { "cache-control": "no-store, max-age=0" } }
  );
}
