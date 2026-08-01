// GET /api/callouts/leaderboard — the CALLOUT RETURNS board: who has
// landed the biggest multiple on a 📣 call.
//
// Backed 100% by real rows (Callout + CalloutReward). There is NO fixture
// path here on purpose: the callout tables are nearly empty today, so this
// route legitimately answers `{ rows: [], total: 0 }` and the modal shows an
// honest empty state. Inventing demo callers would put fake handles on a
// board whose whole value is that the numbers are real.
//
// ── WHAT "MULTIPLE" MEANS HERE ──────────────────────────────────────────
// Exactly what the resolver means by it, and nothing else. Per
// src/app/api/callouts/cron/resolve/route.ts, a call's realized multiple is
// `floor(currentMarketCap / calledAtMarketCapUsd)` — today simulated by
// simulateCalloutMultiple, and gated on DEMO_MODE so a simulated climb can
// never mint real points. The resolver writes that FLOORED WHOLE number to
// Callout.lastMultipleAwarded (and mints the delta as a CalloutReward row)
// in one guarded transaction. So `bestMultiple` below is a whole number:
// 1 = "called it, no climb yet", 42 = "it 42x'd since the call".
//
// ── SOURCE OF MAX(multiple): Callout.lastMultipleAwarded, not
//    CalloutReward.multiple ───────────────────────────────────────────────
// The schema comments settle this:
//
//   • Callout.lastMultipleAwarded — "Highest whole multiple already
//     rewarded (1 = base only). The resolver awards the delta when the
//     realized multiple climbs past this." That IS the watermark, it is
//     Int NOT NULL @default(1), so every callout row carries a defined
//     value — including calls whose reward ledger is missing or lagging.
//   • CalloutReward.multiple — "the whole multiple it corresponds to",
//     one row per (callout, multiple) tier, @@unique([calloutId, multiple])
//     described in-schema as "the DB-level backstop for the resolver's
//     idempotency". It is a DELTA LEDGER of payouts, not a state field.
//
// The two are advanced in the SAME transaction, and the ledger can only
// ever be a subset of the watermark's history (the updateMany's optimistic
// `where` lets the reward write lose the race, never win it). So reading
// lastMultipleAwarded can never over-report a user, while reading
// MAX(CalloutReward.multiple) could under-report one. It also lives on the
// same Callout row as subjectName / subjectKind / createdAt, so the best
// call's identity comes back with the max instead of needing a join back.
//
// ── POINTS COLUMN ───────────────────────────────────────────────────────
// `pointsFromCallouts` is SUM(CalloutReward.amount) — literally the term
// src/lib/points.ts adds to a user's balance (`calloutPoints`, summed
// straight in, no per-metric multiplier, in both computePointsForUser and
// computePointsForUsers). So this column is a genuine slice of the PTS pill
// rather than a parallel invention. It deliberately does NOT apply the
// subscriber 2x: points.ts applies that multiplier exactly once to the
// FINAL total, never inside a category, so doubling it here would produce a
// per-category number that can't be reconciled against the ledger.
//
// Auth: public, same posture as /api/points/leaderboard — no session
// required, and nothing private is returned (handle, display name, avatar,
// badges and callout performance are all already public elsewhere).

//
// DEMO_MODE: the Callout table is empty on this database, so the board has
// nothing to rank and returns the honest `{ rows: [], total: 0 }`. Behind
// the flag the shared persona cohort is merged in under the SAME comparator
// the real rows use. demoCalloutLeaders() returns [] with the flag off.

import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { getBadgesForUsers } from "@/lib/badges";
import { DEMO_MODE } from "@/lib/demoMode";
import { demoCalloutLeaders } from "@/lib/mock-content";
import type { UserBadge } from "@/components/org/BadgeIcon";

export const dynamic = "force-dynamic";

const DEFAULT_LIMIT = 25;
const MAX_LIMIT = 100;

/** One row of the callout board. Mirrored (deliberately, no shared types
 *  file) by the local type in CalloutLeaderboardModal.tsx — keep in sync. */
export interface CalloutLeaderRow {
  userId: string;
  username: string;
  displayName: string | null;
  avatarUrl: string | null;
  /** Resolved through the single badge resolver (getBadgesForUsers), which
   *  now also emits PLATFORM_DELTA marks. */
  badges: UserBadge[];
  /** Highest whole multiple this user has landed on any single call. */
  bestMultiple: number;
  /** How many calls they've made (OPEN + RESOLVED). */
  calloutCount: number;
  /** SUM(CalloutReward.amount) — Diamond Points earned from calls. */
  pointsFromCallouts: number;
  /** The call that set bestMultiple. Null only for legacy rows with no
   *  denormalized label. */
  bestSubjectName: string | null;
  bestSubjectKind: "TOKEN" | "MARKET" | null;
  /** ISO timestamp of that best call. */
  bestCalloutAt: string | null;
}

export async function GET(req: Request) {
  const { searchParams } = new URL(req.url);
  const requested = Number(searchParams.get("limit") ?? DEFAULT_LIMIT);
  const limit = Math.max(
    1,
    Math.min(MAX_LIMIT, Number.isFinite(requested) ? requested : DEFAULT_LIMIT)
  );

  // Empty unless DEMO_MODE (the helper self-gates). Computed once and used
  // by both exits below.
  const demoRows = DEMO_MODE ? demoCalloutLeaders() : [];

  /** The route's documented rank: bestMultiple desc → pointsFromCallouts
   *  desc → username asc. Applied to real and demo rows alike so a merged
   *  board can't be ordered by two different rules. */
  const byRank = (a: CalloutLeaderRow, b: CalloutLeaderRow) =>
    b.bestMultiple - a.bestMultiple ||
    b.pointsFromCallouts - a.pointsFromCallouts ||
    a.username.localeCompare(b.username);

  try {
    // ── Two DB-side aggregates, never a per-user loop. groupBy collapses
    // both tables to one row per caller before anything reaches Node.
    const [calloutsByUser, pointsByUser] = await Promise.all([
      prisma.callout.groupBy({
        by: ["userId"],
        _count: { _all: true },
        _max: { lastMultipleAwarded: true },
      }),
      prisma.calloutReward.groupBy({
        by: ["userId"],
        _sum: { amount: true },
      }),
    ]);

    // Nearly-empty DB → honest zero rows. Short-circuit before spending
    // three more queries on nobody. (With DEMO_MODE off demoRows is [], so
    // this is byte-identical to the old `{ rows: [], total: 0 }`.)
    if (calloutsByUser.length === 0) {
      return NextResponse.json({
        rows: demoRows.slice(0, limit),
        total: demoRows.length,
      });
    }

    const pointsById = new Map<string, number>(
      pointsByUser.map((p) => [p.userId, p._sum.amount ?? 0])
    );

    // Identities for every candidate — one batched query. Needed BEFORE the
    // slice because the final tiebreak sorts on username.
    const candidateIds = calloutsByUser.map((g) => g.userId);
    const users = await prisma.user.findMany({
      where: { id: { in: candidateIds } },
      select: { id: true, username: true, displayName: true, avatarUrl: true },
    });
    const userById = new Map(users.map((u) => [u.id, u]));

    // Rank: bestMultiple DESC → pointsFromCallouts DESC → username ASC.
    // The username tiebreak makes the order total, so repeat requests can't
    // shuffle equal rows.
    const ranked = calloutsByUser
      .map((g) => {
        const u = userById.get(g.userId);
        if (!u) return null; // user row vanished mid-read; skip rather than fake one
        return {
          userId: g.userId,
          username: u.username,
          displayName: u.displayName,
          avatarUrl: u.avatarUrl,
          // Int @default(1) — a call with no climb yet is honestly 1x.
          bestMultiple: g._max.lastMultipleAwarded ?? 1,
          calloutCount: g._count._all,
          pointsFromCallouts: pointsById.get(g.userId) ?? 0,
        };
      })
      .filter((r): r is NonNullable<typeof r> => r !== null)
      .sort(
        (a, b) =>
          b.bestMultiple - a.bestMultiple ||
          b.pointsFromCallouts - a.pointsFromCallouts ||
          a.username.localeCompare(b.username)
      );

    const top = ranked.slice(0, limit);
    const topIds = top.map((r) => r.userId);

    // ── The best call's identity + badges, both batched over the sliced
    // page only. `distinct: ["userId"]` with userId leading the orderBy is
    // Postgres DISTINCT ON: one row per caller, and within a caller the
    // highest watermark wins, newest call breaking ties (the freshest
    // evidence of the same multiple).
    const [bestCallouts, badgesByUser] = await Promise.all([
      prisma.callout.findMany({
        where: { userId: { in: topIds } },
        orderBy: [
          { userId: "asc" },
          { lastMultipleAwarded: "desc" },
          { createdAt: "desc" },
        ],
        distinct: ["userId"],
        select: {
          userId: true,
          subjectName: true,
          subjectKind: true,
          createdAt: true,
        },
      }),
      // The single badge resolver — batched, and the only place badge
      // visibility rules (incl. PLATFORM_DELTA) are decided.
      getBadgesForUsers(topIds),
    ]);
    const bestById = new Map(bestCallouts.map((c) => [c.userId, c]));

    const rows: CalloutLeaderRow[] = top.map((r) => {
      const best = bestById.get(r.userId);
      return {
        ...r,
        badges: badgesByUser.get(r.userId) ?? [],
        bestSubjectName: best?.subjectName ?? null,
        bestSubjectKind: best?.subjectKind ?? null,
        bestCalloutAt: best?.createdAt.toISOString() ?? null,
      };
    });

    // Merge the demo cohort (empty unless DEMO_MODE) under the same
    // comparator, dropping any persona whose handle a real caller already
    // holds — a real row always wins. With the flag off `demoRows` is [], so
    // this re-sorts an already-sorted list and returns it unchanged.
    const realHandles = new Set(rows.map((r) => r.username.toLowerCase()));
    const keptDemo = demoRows.filter(
      (d) => !realHandles.has(d.username.toLowerCase())
    );
    const merged = [...rows, ...keptDemo].sort(byRank);

    return NextResponse.json({
      rows: merged.slice(0, limit),
      // Count what actually made it in — a persona dropped for colliding
      // with a real handle must not inflate the total.
      total: ranked.length + keptDemo.length,
    });
  } catch (e) {
    console.error("[callouts/leaderboard] failed:", e);
    return NextResponse.json(
      { error: "LEADERBOARD_UNAVAILABLE" },
      { status: 500 }
    );
  }
}
