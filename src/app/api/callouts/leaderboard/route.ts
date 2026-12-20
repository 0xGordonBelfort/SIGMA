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
// `floor(currentMarketCap / calledAtMarketCapUsd)` — simulated by
// simulateCalloutMultiple ONLY for fixture subjects on a DEMO_MODE build;
// a real token's call is always measured against its indexed market cap, so
// a simulated climb never mints a real call's points. The resolver writes
// that FLOORED WHOLE number to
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
// badges and callout performance are all already public elsewhere). Public
// and unauthenticated is also why it now carries an IP-bucketed rateLimit()
// and a short in-process cache of the whole board — see BOARD_TTL_MS.

//
// THE DEMO SWITCH: the Callout table is empty on this database, so the board
// has nothing to rank and returns the honest `{ rows: [], total: 0 }`. With
// the viewer's demo switch on, the shared persona cohort is merged in under
// the SAME comparator the real rows use — per request, AFTER the cached
// calloutBoard() read, which holds real rows only. demoCalloutLeaders()
// returns [] with the switch off.
//
// "Real rows only" also means no calls on FIXTURE subjects (a fixture-catalog
// mint, a demo market, a demo room — src/lib/callouts/fixtureSubject.ts, the
// rule the cron prices them by). On a DEMO_MODE build the cron climbs those on
// the seeded curve, so their multiples and points are made up: the cached
// board leaves them out entirely. A viewer with the switch on gets them back,
// as before, from an uncached build of the whole table (admins only).

import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { getBadgesForUsers } from "@/lib/badges";
import { getDemoMode } from "@/lib/demoModeServer";
import { demoCalloutLeaders } from "@/lib/mock-content";
import { fixtureCalloutIds } from "@/lib/callouts/fixtureSubject";
import { CALLS_NOT_THESES, calculateCalloutReward } from "@/lib/launchpad/callouts";
import { rateLimit, rateLimited } from "@/lib/rateLimit";
import type { UserBadge } from "@/components/org/BadgeIcon";

export const dynamic = "force-dynamic";

const DEFAULT_LIMIT = 25;
const MAX_LIMIT = 100;
/** IP bucket for this public board. Deliberately far above any human rate
 *  — the only consumer fetches once per modal mount. See GET for the
 *  failure direction and for why this is not a hard ceiling. */
const BOARD_LIMIT = { max: 120, windowMs: 60_000 };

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

/** The route's documented rank: bestMultiple desc → pointsFromCallouts
 *  desc → username asc. ONE comparator, applied to the real scan, to the
 *  demo cohort and to the merged board, so a merged board can't be ordered
 *  by two different rules. Typed structurally so it serves both the
 *  undecorated scan rows and finished CalloutLeaderRows. */
const byRank = (
  a: { bestMultiple: number; pointsFromCallouts: number; username: string },
  b: { bestMultiple: number; pointsFromCallouts: number; username: string }
) =>
  b.bestMultiple - a.bestMultiple ||
  b.pointsFromCallouts - a.pointsFromCallouts ||
  a.username.localeCompare(b.username);

type CalloutBoard = {
  /** False when the Callout table has no rows at all — the caller answers
   *  the honest empty board without touching the DB again. */
  hasCallouts: boolean;
  /** The top MAX_LIMIT callers, already decorated with badges + best-call
   *  identity. MAX_LIMIT is also the clamp `limit` obeys, so every
   *  reachable page is a prefix of this array. */
  rows: CalloutLeaderRow[];
  /** Length of the FULL ranked list, not of `rows` — this is what the
   *  response's `total` reports. */
  totalRanked: number;
};

// ── CACHED BOARD ────────────────────────────────────────────────────────
// None of the work below depends on the request: no session is read, and
// `limit` only slices the result. Before this cache every open of
// CalloutLeaderboardModal paid two WHOLE-TABLE groupBys plus a fetch of
// every caller's user row, uncached, on a public route.
//
// Same remedy the points board took (getRankedLeaderboard's 60s cache in
// src/lib/points-leaderboard.ts), in the in-process form
// /api/points/search uses: the IN-FLIGHT PROMISE is stored, so a burst of
// concurrent opens collapses into one sweep, and a rejection drops the
// entry instead of being replayed for a whole TTL. Per-process, like every
// in-memory cache in this repo — on Vercel that is one sweep per instance
// per window, not one globally.
//
// FAILURE DIRECTION: a brand-new call can take up to BOARD_TTL_MS to show
// up on the board. That costs a wait on a public read-only board. It
// cannot mis-pay anyone — the resolver writes Callout.lastMultipleAwarded
// and CalloutReward rows in its own transaction and never reads this — and
// it cannot expose anything, since every column here is already public.
const BOARD_TTL_MS = 30_000;
let boardCache: { at: number; promise: Promise<CalloutBoard> } | null = null;

async function buildCalloutBoard(
  includeFixtureSubjects: boolean
): Promise<CalloutBoard> {
  // Calls on fixture subjects, and the reward rows their seeded climb minted,
  // are left out of every read below unless the caller asks for them. No
  // fixture calls → no filter at all, so the reads are exactly as before.
  //
  // The ids are read either way: even when fixture calls are shown, their
  // POINTS do not come from reward rows. The resolver no longer mints
  // CalloutReward rows for a simulated climb (audit F201), so summing the
  // ledger would freeze a fixture call's points at whatever legacy rows exist
  // while its multiple kept climbing — points and multiple disagreeing on the
  // demo board. A fixture call's points are instead derived from its
  // watermark below, with the same formula the resolver pays real calls by.
  const fixtureIds = await fixtureCalloutIds();
  // …and theses are never calls: a holder's thesis is a Callout row with no
  // reward (CALLS_NOT_THESES), so it does not count toward anyone's calls.
  const notFixture = {
    ...CALLS_NOT_THESES,
    ...(!includeFixtureSubjects && fixtureIds.length > 0 ? { id: { notIn: fixtureIds } } : {}),
  };

  // ── DB-side aggregates, never a per-user loop. groupBy collapses
  // both tables to one row per caller before anything reaches Node.
  const [calloutsByUser, pointsByUser, fixtureCalls] = await Promise.all([
    prisma.callout.groupBy({
      by: ["userId"],
      where: notFixture,
      _count: { _all: true },
      _max: { lastMultipleAwarded: true },
    }),
    // Fixture-call reward rows are never summed (legacy rows from before
    // F201 included) — see above.
    prisma.calloutReward.groupBy({
      by: ["userId"],
      where: fixtureIds.length > 0 ? { calloutId: { notIn: fixtureIds } } : {},
      _sum: { amount: true },
    }),
    includeFixtureSubjects && fixtureIds.length > 0
      ? prisma.callout.findMany({
          where: { ...CALLS_NOT_THESES, id: { in: fixtureIds } },
          select: { userId: true, lastMultipleAwarded: true },
        })
      : Promise.resolve([] as { userId: string; lastMultipleAwarded: number }[]),
  ]);

  // Nearly-empty DB → honest zero rows. Short-circuit before spending
  // three more queries on nobody; the caller turns this into the same
  // `{ rows: [], total: 0 }` (plus the demo cohort) it always answered.
  if (calloutsByUser.length === 0) {
    return { hasCallouts: false, rows: [], totalRanked: 0 };
  }

  const pointsById = new Map<string, number>(
    pointsByUser.map((p) => [p.userId, p._sum.amount ?? 0])
  );
  // A fixture call's points = what the ledger would sum for a REAL call at
  // the same watermark: the 100-point base row POST /api/callouts mints at
  // 1x (it exists for fixture calls too, but every fixture-call row is
  // excluded above) plus every climb delta the resolver would have paid —
  // i.e. calculateCalloutReward(lastMultipleAwarded), base included.
  for (const c of fixtureCalls) {
    pointsById.set(
      c.userId,
      (pointsById.get(c.userId) ?? 0) + calculateCalloutReward(c.lastMultipleAwarded)
    );
  }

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
    .sort(byRank);

  // Decorate down to MAX_LIMIT rather than to one request's `limit`. Both
  // decorations are strictly per-row — badges are resolved per user, and
  // the best call is one DISTINCT ON row per user — so the first N of this
  // list is byte-identical to decorating the first N directly. `limit` is
  // already clamped to MAX_LIMIT above, so no reachable page needs more.
  const top = ranked.slice(0, MAX_LIMIT);
  const topIds = top.map((r) => r.userId);

  // ── The best call's identity + badges, both batched over the decorated
  // prefix only. `distinct: ["userId"]` with userId leading the orderBy is
  // Postgres DISTINCT ON: one row per caller, and within a caller the
  // highest watermark wins, newest call breaking ties (the freshest
  // evidence of the same multiple).
  const [bestCallouts, badgesByUser] = await Promise.all([
    prisma.callout.findMany({
      where: { userId: { in: topIds }, ...notFixture },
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

  return { hasCallouts: true, rows, totalRanked: ranked.length };
}

function calloutBoard(): Promise<CalloutBoard> {
  const hit = boardCache;
  if (hit && Date.now() - hit.at < BOARD_TTL_MS) return hit.promise;
  // Real rows only — never the fixture subjects (see THE DEMO SWITCH above).
  const promise = buildCalloutBoard(false).catch((err) => {
    // Don't pin a failed sweep for a full TTL — drop it so the next request
    // retries instead of replaying the rejection.
    boardCache = null;
    throw err;
  });
  boardCache = { at: Date.now(), promise };
  return promise;
}

export async function GET(req: Request) {
  const { searchParams } = new URL(req.url);
  const requested = Number(searchParams.get("limit") ?? DEFAULT_LIMIT);
  const limit = Math.max(
    1,
    Math.min(MAX_LIMIT, Number.isFinite(requested) ? requested : DEFAULT_LIMIT)
  );

  // Public and unauthenticated, so bucket by client IP — reading a session
  // here would add a per-request cost this route otherwise does not pay.
  //
  // FAILURE DIRECTION: if this fires wrongly the modal renders
  // "Leaderboard unavailable." — a lost read of a public board, recovered by
  // reopening it. That is why the cap is 120/min rather than tight.
  // NOTE (src/lib/rateLimit.ts): buckets are per-process, so on Vercel the
  // effective cap is max x instance_count. This bounds a scripted loop; it
  // is NOT a hard ceiling. A shared store (Redis/Upstash behind the same
  // rateLimit() signature) is an infra item, not something to half-build
  // here.
  const gate = await rateLimit(
    `callouts-leaderboard:ip:${
      req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "unknown"
    }`,
    BOARD_LIMIT
  );
  if (!gate.ok) return rateLimited(gate.retryAfterMs);

  // Empty unless the viewer's demo switch is on (the helper self-gates).
  // Computed once and used by both exits below. getDemoMode() reads the
  // cookie first and only resolves a session when the cookie is set, so the
  // common case adds no session read.
  const demo = await getDemoMode();
  const demoRows = demoCalloutLeaders(demo);

  try {
    // With the switch on, the whole table as before — fixture subjects
    // included — built per request, never into the shared cache.
    const board = demo ? await buildCalloutBoard(true) : await calloutBoard();

    // Nearly-empty DB → honest zero rows. (With the switch off demoRows is
    // [], so this is byte-identical to the old `{ rows: [], total: 0 }`.)
    if (!board.hasCallouts) {
      return NextResponse.json({
        rows: demoRows.slice(0, limit),
        total: demoRows.length,
      });
    }

    // The cached table is decorated down to MAX_LIMIT and `limit` is clamped
    // to MAX_LIMIT, so this slice is exactly the page the per-request
    // queries used to build — including which handles `realHandles` below
    // sees (the top `limit`, NOT the top MAX_LIMIT). Slicing here rather
    // than merging against the whole cached prefix is what keeps the demo
    // collision rule identical to before.
    const rows: CalloutLeaderRow[] = board.rows.slice(0, limit);

    // Merge the demo cohort (empty unless the switch is on) under the same
    // comparator, dropping any persona whose handle a real caller already
    // holds — a real row always wins. With the switch off `demoRows` is [], so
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
      total: board.totalRanked + keptDemo.length,
    });
  } catch (e) {
    console.error("[callouts/leaderboard] failed:", e);
    return NextResponse.json(
      { error: "LEADERBOARD_UNAVAILABLE" },
      { status: 500 }
    );
  }
}
