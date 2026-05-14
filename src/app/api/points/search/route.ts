// Search for a user by @handle and return their rank + points.
import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { computePointsForUsers } from "@/lib/points";

export async function GET(req: Request) {
  const url = new URL(req.url);
  const q = (url.searchParams.get("q") ?? "")
    .trim()
    .toLowerCase()
    .replace(/^@/, "");
  if (!q) return NextResponse.json({ results: [] });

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
  const allUsers = await prisma.user.findMany({
    select: { id: true },
  });
  const pointsMap = await computePointsForUsers(allUsers.map((u) => u.id));
  const ranked = allUsers
    .map((u) => ({ id: u.id, points: pointsMap.get(u.id) ?? 0 }))
    .sort((a, b) => b.points - a.points);
  const rankById = new Map(
    ranked.map((u, i) => [u.id, { rank: i + 1, points: u.points }])
  );

  const results = candidates.map((u) => ({
    ...u,
    rank: rankById.get(u.id)?.rank ?? null,
    points: rankById.get(u.id)?.points ?? 0,
  }));

  return NextResponse.json({ results });
}
