// /api/feed/cron/score — recomputes the materialized For You base
// score (Post.feedScore / Post.feedScoredAt) for every top-level post
// from the last 7 days, in bounded batches of raw SQL so the whole run
// stays a handful of statements. The SQL is the database mirror of
// computeFeedScore in src/lib/feed/scoring.ts:
//
//   score = LN(1 + likes + 2·reposts + 1.5·replies + bookmarks)
//           · EXP(-ageHours / 24)
//
// No promoted boost: `promotionalLabel` is a free author toggle, not a paid
// placement (see the header of src/lib/feed/scoring.ts).
//
// Replies (parentPostId != null) are excluded from scoring entirely.
//
// Scheduling: a `vercel.json` cron hits GET every 5 minutes with
// `Authorization: Bearer <CRON_SECRET>`. The house POST pattern
// (external scheduler / manual admin run with SIGMA_INTERNAL_TOKEN)
// works too — same auth check as the other cron routes.

import { timingSafeEqual } from "crypto";
import { NextResponse } from "next/server";
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { getCurrentUser } from "@/lib/auth";
import { isAdminUser } from "@/lib/admin";
import {
  FEED_SCORE_TAU_HOURS,
  FEED_SCORE_WINDOW_DAYS,
  FEED_WEIGHTS,
} from "@/lib/feed/scoring";

// Uses node:crypto (timingSafeEqual) + Prisma — Node runtime, never edge.
export const runtime = "nodejs";
// Explicit cap (the other crons' 60 s) rather than the plan default, so a
// slow sweep is cut at a known bound and the next tick picks up the rest.
export const maxDuration = 60;

// Exact-case, constant-time compare — case-folding the secret before the
// check would throw away the case bit of every alphabetic character, and a
// short-circuiting `===` leaks how many bytes matched.
function bearerTokenMatches(authHeader: string, token: string): boolean {
  const provided = Buffer.from(authHeader);
  const expected = Buffer.from(`Bearer ${token}`);
  return provided.length === expected.length && timingSafeEqual(provided, expected);
}

/**
 * Authorize a cron invocation. Accepts a bearer token matching either
 * SIGMA_INTERNAL_TOKEN (the subscription-cron pattern) or CRON_SECRET
 * (injected by Vercel Cron), and falls back to an admin session for
 * manual runs.
 */
async function isCronAuthorized(req: Request): Promise<boolean> {
  const authHeader = req.headers.get("authorization") ?? "";
  const tokens = [process.env.SIGMA_INTERNAL_TOKEN, process.env.CRON_SECRET].filter(
    (t): t is string => !!t
  );
  if (tokens.some((t) => bearerTokenMatches(authHeader, t))) return true;
  const me = await getCurrentUser();
  return !!me && isAdminUser(me);
}

const BATCH_SIZE = 500;
const MAX_POSTS_PER_RUN = 5_000;

async function runScore() {
  const since = new Date(Date.now() - FEED_SCORE_WINDOW_DAYS * 86_400_000);
  const rows = await prisma.post.findMany({
    where: { parentPostId: null, createdAt: { gte: since } },
    select: { id: true },
    orderBy: { createdAt: "desc" },
    take: MAX_POSTS_PER_RUN,
  });

  let updated = 0;
  let batches = 0;
  for (let i = 0; i < rows.length; i += BATCH_SIZE) {
    const ids = rows.slice(i, i + BATCH_SIZE).map((r) => r.id);
    try {
      updated += await prisma.$executeRaw`
        UPDATE "Post" AS p
        SET "feedScore" =
              LN(1
                + (SELECT COUNT(*) FROM "Like" l WHERE l."postId" = p."id") * ${FEED_WEIGHTS.like}
                + (SELECT COUNT(*) FROM "Repost" r WHERE r."postId" = p."id") * ${FEED_WEIGHTS.repost}
                + (SELECT COUNT(*) FROM "Post" c WHERE c."parentPostId" = p."id") * ${FEED_WEIGHTS.reply}
                + (SELECT COUNT(*) FROM "Bookmark" b WHERE b."postId" = p."id") * ${FEED_WEIGHTS.bookmark})
              * EXP(-GREATEST(0, EXTRACT(EPOCH FROM (NOW() - p."createdAt"))) / (3600.0 * ${FEED_SCORE_TAU_HOURS})),
            "feedScoredAt" = NOW()
        WHERE p."id" IN (${Prisma.join(ids)})
      `;
      batches++;
    } catch (e) {
      console.error(`[feed/score] batch ${batches} failed:`, e);
    }
  }

  return NextResponse.json({
    ok: true,
    scanned: rows.length,
    updated,
    batches,
  });
}

// Vercel Cron (GET) + external scheduler / manual admin (POST).
export async function GET(req: Request) {
  if (!(await isCronAuthorized(req))) {
    return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });
  }
  return runScore();
}

export async function POST(req: Request) {
  if (!(await isCronAuthorized(req))) {
    return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });
  }
  return runScore();
}
