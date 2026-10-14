// /api/grind/cron/pull — the 24-hour X pull.
// Spec: X_AUTHORIZATION_SPEC.md §5, §6, §8.
//
// ⚠️ POLLS PER HASHTAG, NOT PER AUTHORIZED USER (§5.1). This is the single
// decision that makes retroactive backfill work. Hashtags are known at
// creation, so every matching post is archived against an xAuthorId that may
// belong to nobody yet; a late authorization is then a local join, not an X
// archive call. A per-user pull cannot do this — a user who links on day 20
// would have no history to backfill.
//
// ⚠️ CURRENT STATE: every search returns 402 "credits depleted" (verified
// 2026-10-14 — the token authenticates, a malformed one returns 401). Nothing
// pulls until credits are purchased at console.x.com. The route reports that
// as 503, never 200: a scheduled job whose status code is someone's alerting
// signal must not answer "healthy" while it is doing nothing.

import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { isCronAuthorized } from "@/lib/cronAuth";
import { pgTableExistsStrict } from "@/lib/pgProbe";
import {
  searchHashtag,
  getUsage,
  XCreditsDepletedError,
  XRateLimitedError,
  XUnauthorizedError,
} from "@/lib/grind/xSearch";
import { aggregate, resolveTags } from "@/lib/grind/scoring";

export const dynamic = "force-dynamic";
// pgTableExistsStrict and cronAuth both need node:crypto / raw SQL. Never edge.
export const runtime = "nodejs";
export const maxDuration = 300;

/** Freeze horizon, spec §6.4 (Decision 4, recommended default).
 *
 *  Doubles as the RE-READ WINDOW, which is the whole cost argument: a pull
 *  that starts at `now - FREEZE_DAYS` refreshes every unfrozen post and picks
 *  up every new one in the same request. Without it a 21-day window re-reads
 *  its entire history daily — 210k reads/day instead of 10k. */
const FREEZE_DAYS = 3;

/** Pages per hashtag per run. Bounded like every other cron's `take: 500`:
 *  one runaway hashtag must not eat the month's credits or the 300s budget.
 *  The cursor is persisted, so the next run resumes rather than restarting. */
const MAX_PAGES_PER_TAG = 20;

/** Warn when the month's projected spend crosses this share of the cap. */
const BUDGET_WARN_RATIO = 0.8;

const DAY_MS = 86_400_000;

type TagResult = {
  tag: string;
  posts: number;
  reads: number;
  pages: number;
  truncated: boolean;
  firstPull: boolean;
  unreachableBackfill?: string;
};

async function runPull() {
  // ── Migration probe ────────────────────────────────────────────────
  // STRICT, not the swallowing variant: `false` from the cached probe means
  // EITHER "table absent" OR "database unreachable", and that ambiguity once
  // let a two-day outage read as healthy for every status-code monitor. This
  // throws on an unreachable DB, which the catch below turns into a 500.
  const migrated = await pgTableExistsStrict("GrindHashtag");
  if (!migrated) {
    return NextResponse.json({
      ok: true,
      skipped: "NOT_MIGRATED",
      detail:
        "apply prisma/sql/2026-10-14-grind.sql, then npx prisma generate",
    });
  }

  const now = new Date();

  // ── Budget, read from X rather than counted locally (§8) ───────────
  // /2/usage/tweets is free (verified: 200 while every search 402s), so this
  // is the number X will bill against — not a local counter that drifts the
  // moment a retry or a manual backfill spends reads it never saw.
  const usage = await getUsage();
  const dayOfCycle = Math.max(1, Math.ceil((now.getTime() - cycleStart(now, usage.resetDay)) / DAY_MS));
  const projected = Math.round((usage.used / dayOfCycle) * 30);
  const budget = {
    cap: usage.cap,
    used: usage.used,
    remaining: usage.remaining,
    projectedMonthEnd: projected,
    // ⚠️ THE STANDING CONSTRAINT (founder, 2026-10-14). The ceiling is ~25k
    // new tagged posts/day, and §5.2 makes an overrun gap UNRECOVERABLE on
    // recent search rather than merely expensive — the posts in the gap are
    // simply gone. So this flags early and loudly instead of at the cap.
    approachingCeiling: projected > usage.cap * BUDGET_WARN_RATIO,
  };

  if (usage.remaining <= 0) {
    return NextResponse.json(
      { ok: false, error: "BUDGET_EXHAUSTED", budget },
      { status: 503 }
    );
  }
  if (budget.approachingCeiling) {
    console.warn(
      `[grind/pull] ⚠️ projected ${projected.toLocaleString()} reads vs cap ` +
        `${usage.cap.toLocaleString()} — approaching the §8 ceiling. An overrun ` +
        `gap is UNRECOVERABLE on recent search (spec §5.2).`
    );
  }

  // ── Due hashtags ───────────────────────────────────────────────────
  const due = await prisma.grindHashtag.findMany({
    where: { activeUntil: { gt: now } },
    orderBy: [{ lastPulledAt: { sort: "asc", nulls: "first" } }],
    take: 500,
  });

  const results: TagResult[] = [];
  const touchedTags = new Set<string>();

  for (const h of due) {
    const firstPull = h.lastPulledAt === null;

    // First pull reaches back to activeFrom so the hashtag's whole history
    // lands; later pulls only need the freeze window, because anything older
    // is frozen and will never be re-read.
    const startTime = firstPull
      ? h.activeFrom
      : new Date(Math.max(h.activeFrom.getTime(), now.getTime() - FREEZE_DAYS * DAY_MS));

    // ⚠️ Recent search only reaches back 7 days. A first pull for a hashtag
    // that has been live longer cannot see its early history and needs
    // full-archive search, which pay-per-use grants (§1). Reported rather
    // than silently truncated — a short backfill looks identical to a quiet
    // hashtag otherwise.
    const needsArchive =
      firstPull && now.getTime() - h.activeFrom.getTime() > 7 * DAY_MS;

    let cursor = h.lastCursor;
    let pages = 0;
    let posts = 0;
    let reads = 0;

    try {
      do {
        const page = await searchHashtag({
          tag: h.tag,
          startTime,
          cursor,
          archive: needsArchive,
        });
        reads += page.readCount;
        pages += 1;

        for (const p of page.posts) {
          // Tags resolve against the WHOLE registry, not just this hashtag —
          // §6.3. Scoring inside the per-hashtag loop would compute every
          // divisor as 1 and quietly delete the even-split defence.
          const tags = resolveTags(p.hashtags, registryOf(due));
          if (tags.length === 0) continue;
          tags.forEach((t) => touchedTags.add(t));

          await prisma.xPostObservation.upsert({
            where: { xPostId: p.id },
            create: {
              xPostId: p.id,
              xAuthorId: p.authorId,
              postedAt: p.postedAt,
              tags,
              sigmaTagCount: tags.length,
              replyCount: p.replyCount,
              impressionCount: p.impressionCount,
              likeCount: p.likeCount,
              metricsAt: now,
            },
            // Refresh metrics on re-read; never touch postedAt or author.
            update: {
              tags,
              sigmaTagCount: tags.length,
              replyCount: p.replyCount,
              impressionCount: p.impressionCount,
              likeCount: p.likeCount,
              metricsAt: now,
            },
          });
          posts += 1;
        }

        cursor = page.nextCursor;
      } while (cursor && pages < MAX_PAGES_PER_TAG);
    } catch (e) {
      // Credits and auth are global failures — every remaining tag would fail
      // the same way, so stop rather than burn the run proving it.
      if (e instanceof XCreditsDepletedError || e instanceof XUnauthorizedError) {
        return NextResponse.json(
          {
            ok: false,
            error: e.kind,
            detail: e.message,
            budget,
            completed: results,
          },
          { status: 503 }
        );
      }
      if (e instanceof XRateLimitedError) {
        // Per-tag and transient. Leave the cursor so the next run resumes.
        results.push({ tag: h.tag, posts, reads, pages, truncated: true, firstPull });
        break;
      }
      throw e;
    }

    await prisma.grindHashtag.update({
      where: { id: h.id },
      data: {
        lastPulledAt: now,
        lastCursor: cursor ?? null,
        firstSeenAt: h.firstSeenAt ?? (posts > 0 ? startTime : null),
      },
    });

    results.push({
      tag: h.tag,
      posts,
      reads,
      pages,
      truncated: !!cursor,
      firstPull,
      ...(needsArchive
        ? { unreachableBackfill: "used full-archive: hashtag older than recent search's 7-day window" }
        : {}),
    });
  }

  // ── Freeze matured posts (§6.4) ────────────────────────────────────
  const frozen = await prisma.xPostObservation.updateMany({
    where: {
      frozenAt: null,
      postedAt: { lt: new Date(now.getTime() - FREEZE_DAYS * DAY_MS) },
    },
    data: { frozenAt: now },
  });

  // ── Recompute every touched leaderboard (§6.5) ─────────────────────
  // RECOMPUTE, never increment: a deleted post must stop scoring, tuning the
  // weights must re-price history, and the 1h overlap would double-count.
  let boards = 0;
  for (const tag of touchedTags) {
    const rows = await prisma.xPostObservation.findMany({
      where: { tags: { has: tag } },
      select: {
        xAuthorId: true,
        sigmaTagCount: true,
        replyCount: true,
        impressionCount: true,
        likeCount: true,
      },
    });

    const ranked = aggregate(
      rows.map((r) => ({
        xAuthorId: r.xAuthorId,
        sigmaTagCount: r.sigmaTagCount,
        metrics: {
          replyCount: r.replyCount,
          impressionCount: r.impressionCount,
          likeCount: r.likeCount,
        },
      }))
    );

    // Attribution is a join on the binding — the nullable userId IS the
    // retroactive mechanism (§6.6).
    const links = await prisma.xAccountLink.findMany({
      where: { xUserId: { in: ranked.map((r) => r.xAuthorId) }, unlinkedAt: null },
      select: { xUserId: true, userId: true },
    });
    const owner = new Map(links.map((l) => [l.xUserId, l.userId]));

    for (const r of ranked) {
      await prisma.grindScore.upsert({
        where: { tag_xAuthorId: { tag, xAuthorId: r.xAuthorId } },
        create: {
          tag,
          xAuthorId: r.xAuthorId,
          userId: owner.get(r.xAuthorId) ?? null,
          score: r.score,
          postCount: r.postCount,
          computedAt: now,
        },
        update: {
          userId: owner.get(r.xAuthorId) ?? null,
          score: r.score,
          postCount: r.postCount,
          computedAt: now,
        },
      });
    }
    boards += 1;
  }

  return NextResponse.json({
    ok: true,
    pulledAt: now.toISOString(),
    tags: results,
    totals: {
      tags: results.length,
      posts: results.reduce((n, r) => n + r.posts, 0),
      reads: results.reduce((n, r) => n + r.reads, 0),
      frozen: frozen.count,
      boardsRecomputed: boards,
    },
    budget,
  });
}

/** The registry every post's tags are intersected against (§6.3). */
function registryOf(rows: { tag: string }[]): Set<string> {
  return new Set(rows.map((r) => r.tag.toLowerCase()));
}

/** Start of the current billing cycle, from X's own cap_reset_day. */
function cycleStart(now: Date, resetDay: number): number {
  const d = new Date(now);
  d.setUTCHours(0, 0, 0, 0);
  if (d.getUTCDate() >= resetDay) d.setUTCDate(resetDay);
  else {
    d.setUTCMonth(d.getUTCMonth() - 1);
    d.setUTCDate(resetDay);
  }
  return d.getTime();
}

async function handle(req: Request) {
  // ⚠️ isCronAuthorized is ASYNC. Without the await this tests a Promise,
  // which is always truthy, and the route is open to the public internet.
  if (!(await isCronAuthorized(req))) {
    return NextResponse.json({ ok: false, error: "UNAUTHORIZED" }, { status: 401 });
  }
  try {
    return await runPull();
  } catch (e) {
    // ⚠️ NON-2xx ON EVERY FAILURE PATH. A scheduled job that answers 200 while
    // failing is invisible to every status-code monitor watching it.
    console.error("[grind/pull] failed", e);
    return NextResponse.json(
      { ok: false, error: "PULL_FAILED", detail: e instanceof Error ? e.message : String(e) },
      { status: 500 }
    );
  }
}

export const GET = handle;
export const POST = handle;
