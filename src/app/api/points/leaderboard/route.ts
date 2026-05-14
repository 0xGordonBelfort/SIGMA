// Top-N leaderboard + viewer's rank.
//
// We compute points in-memory by aggregating engagement counts across all
// users. For larger scale this would be a materialized column, but for MVP
// the parallel COUNT(*) queries are plenty fast.
import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { getCurrentUser } from "@/lib/auth";
import { computePointsForUsers } from "@/lib/points";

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

  // Sort everyone, then slice top N
  const ranked = allUsers
    .map((u) => ({ ...u, points: pointsMap.get(u.id) ?? 0 }))
    .sort((a, b) => b.points - a.points || a.username.localeCompare(b.username));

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
