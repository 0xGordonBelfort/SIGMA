// Search for a user by @handle and return their rank + points.
import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { getCurrentUser } from "@/lib/auth";
import { getRankedLeaderboard } from "@/lib/points-leaderboard";
import { rateLimit, rateLimited } from "@/lib/rateLimit";

// This route is typed into (the admin Distribute Points panel debounces at
// ~300ms per keystroke), and every call used to drag the whole-table scoring
// pass behind it, so it needs a cap even though it only reads. Generous enough
// that a fast typist — or several behind one NAT — never sees a 429.
const SEARCH_LIMIT = { max: 240, windowMs: 60_000 };

// Ranks are derived from a multi-aggregate sweep over EVERY user, and that
// sweep is identical no matter what `q` is — it exists only so a candidate can
// be placed against the field. Cache the derived rank table (the in-flight
// promise, so a burst of keystrokes collapses into one sweep) instead of
// recomputing it per request. Ranks staling by up to the TTL is invisible;
// points only move on engagement. Same shape as the LiveKit participants cache
// in src/lib/streams/liveParticipantsCache.ts.
const RANKS_TTL_MS = 30_000;
type RankRow = { rank: number; points: number };
let rankCache: { at: number; promise: Promise<Map<string, RankRow>> } | null =
  null;

// THE BOARD'S OWN SCAN, NOT A SECOND ONE. This used to run its own
// computePointsForUsers over every user with no options, so it counted the
// fixture-subject callout rewards the /leaderboard scan excludes and it tied
// differently (no username tie-break) — the admin Distribute panel showed a
// rank and total that disagreed with the board. It also paid a second
// whole-table scoring sweep beside the board's. getRankedLeaderboard is the
// shared, 60s-cached real-rows scan the board, the nav rank and Max read.
async function buildRankTable(): Promise<Map<string, RankRow>> {
  const ranked = await getRankedLeaderboard();
  return new Map<string, RankRow>(
    ranked.map((u, i) => [u.id, { rank: i + 1, points: u.points }])
  );
}

function rankTable(): Promise<Map<string, RankRow>> {
  const hit = rankCache;
  if (hit && Date.now() - hit.at < RANKS_TTL_MS) return hit.promise;
  const promise = buildRankTable().catch((err) => {
    // Don't pin a failed sweep for a full TTL — drop it so the next request
    // retries instead of replaying the rejection.
    rankCache = null;
    throw err;
  });
  rankCache = { at: Date.now(), promise };
  return promise;
}

export async function GET(req: Request) {
  const url = new URL(req.url);
  const q = (url.searchParams.get("q") ?? "")
    .trim()
    .toLowerCase()
    .replace(/^@/, "");
  if (!q) return NextResponse.json({ results: [] });

  // Bucket by user when we have one, else by client IP. `unknown` is the
  // shared fallback bucket for callers with no forwarded IP (local dev).
  const me = await getCurrentUser();
  const bucketKey = me
    ? `points-search:user:${me.id}`
    : `points-search:ip:${
        req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "unknown"
      }`;
  const gate = await rateLimit(bucketKey, SEARCH_LIMIT);
  if (!gate.ok) return rateLimited(gate.retryAfterMs);

  // Find candidate users by username/displayName partial match
  const candidates = await prisma.user.findMany({
    where: {
      OR: [
        { username: { contains: q, mode: "insensitive" } },
        { displayName: { contains: q, mode: "insensitive" } },
      ],
    },
    select: {
      id: true,
      username: true,
      displayName: true,
      avatarUrl: true,
    },
    take: 5,
  });

  if (candidates.length === 0) return NextResponse.json({ results: [] });

  // For accurate ranks we still need to score everyone — same approach as the
  // leaderboard. For 50k+ users this should move to a materialized column.
  const rankById = await rankTable();

  const results = candidates.map((u) => ({
    ...u,
    rank: rankById.get(u.id)?.rank ?? null,
    points: rankById.get(u.id)?.points ?? 0,
  }));

  return NextResponse.json({ results });
}
