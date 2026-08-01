// Top-N leaderboard + viewer's rank.
//
// We compute points in-memory by aggregating engagement counts across all
// users. For larger scale this would be a materialized column, but for MVP
// the parallel COUNT(*) queries are plenty fast.
//
// DEMO_MODE. This database has two real users, both on 0 points, so the
// board (the /leaderboard page AND its dock/modal twin
// DiamondLeaderboardPanel) reads as broken rather than empty. Behind the
// flag the shared persona cohort is MERGED IN — not substituted — so the
// viewer's own account still appears and still ranks honestly against the
// demo names. demoPointsLeaderboard() returns [] with the flag off, so the
// concat below is a no-op and every figure on this route stays real.
import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { getCurrentUser } from "@/lib/auth";
import { computePointsForUsers } from "@/lib/points";
import { DEMO_MODE } from "@/lib/demoMode";
import { demoPointsLeaderboard } from "@/lib/mock-content";

export async function GET(req: Request) {
  const url = new URL(req.url);
  const limit = Math.min(50, Number(url.searchParams.get("limit") ?? 20));
  const me = await getCurrentUser();

  // Pull all users that have any activity. For now, just all users —
  // later we can filter by lastActiveAt for performance.
  const allUsers = await prisma.user.findMany({
    select: {
      id: true,
      username: true,
      displayName: true,
      avatarUrl: true,
    },
  });

  const pointsMap = await computePointsForUsers(allUsers.map((u) => u.id));

  // Sort everyone, then slice top N. The demo cohort (empty unless
  // DEMO_MODE) joins the SAME array before the sort, so it is ranked by the
  // one comparator rather than stapled on top — a real user who out-earns a
  // persona outranks them, and `myRank` below stays truthful either way.
  // Real rows win any handle collision: a demo persona is dropped if a real
  // account already holds that username.
  const realRows = allUsers.map((u) => ({
    ...u,
    points: pointsMap.get(u.id) ?? 0,
  }));
  const realHandles = new Set(realRows.map((u) => u.username.toLowerCase()));
  const demoRows = DEMO_MODE
    ? demoPointsLeaderboard().filter(
        (d) => !realHandles.has(d.username.toLowerCase())
      )
    : [];

  const ranked = [...realRows, ...demoRows].sort(
    (a, b) => b.points - a.points || a.username.localeCompare(b.username)
  );

  const top = ranked.slice(0, limit);
  const myRank = me ? ranked.findIndex((u) => u.id === me.id) + 1 : null;
  const myPoints = me ? pointsMap.get(me.id) ?? 0 : null;

  return NextResponse.json({
    top,
    totalUsers: ranked.length,
    me: me
      ? {
          id: me.id,
          username: me.username,
          displayName: me.displayName,
          avatarUrl: me.avatarUrl,
          rank: myRank,
          points: myPoints,
        }
      : null,
  });
}
