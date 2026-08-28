// User search by username or displayName (case-insensitive prefix/contains)
import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { getCurrentUser } from "@/lib/auth";
import { getBadgesForUsers } from "@/lib/badges";

export async function GET(req: Request) {
  const url = new URL(req.url);
  const q = url.searchParams.get("q")?.trim() ?? "";
  // Clamp before Prisma sees it: `?limit=abc` reaches `take` as NaN (a
  // client-triggerable 500) and a negative one is read by Prisma as "from the
  // end", silently serving the last page as if it were the first. Same idiom
  // as posts/route.ts, where this was fixed and then never propagated.
  const rawLimit = Number(url.searchParams.get("limit") ?? 10);
  const limit = Math.min(
    20,
    Math.max(1, Number.isFinite(rawLimit) ? Math.trunc(rawLimit) : 10)
  );
  if (q.length < 1) return NextResponse.json({ users: [] });

  const me = await getCurrentUser();

  const users = await prisma.user.findMany({
    where: {
      AND: [
        me ? { id: { not: me.id } } : {},
        {
          OR: [
            { username: { contains: q, mode: "insensitive" } },
            { displayName: { contains: q, mode: "insensitive" } },
          ],
        },
      ],
    },
    select: {
      id: true,
      username: true,
      displayName: true,
      bio: true,
      avatarUrl: true,
    },
    take: limit,
    orderBy: [{ username: "asc" }],
  });

  const badgeMap = await getBadgesForUsers(users.map((u) => u.id));
  const decorated = users.map((u) => ({
    ...u,
    badges: badgeMap.get(u.id) ?? [],
  }));

  return NextResponse.json({ users: decorated });
}
