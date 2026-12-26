import "server-only";

// Who an account's profile and theses get to, from what is written down: the
// people who follow it, the theses it posted, and the likes on them. Visits and
// views are written down nowhere, so they have no figure (reachMath.ts).
//
// ⚠️ THE READER'S OWN. Never call this for anybody but the one who asks.

import { reachFrom, stepsOf, type ReachFigures, type ReachRange, type Stepped } from "@/components/profile/phone/reachMath";
import { prisma } from "@/lib/prisma";

export async function readReach(user: { id: string; createdAt: Date }, range: ReachRange): Promise<ReachFigures> {
  const now = Date.now();
  const steps = stepsOf(range, user.createdAt.getTime(), now);
  // Two windows back: this one, and the one it is measured against.
  const since = range === "all" ? new Date(0) : new Date(now - 2 * steps.count * steps.stepMs);
  // Counted in steps back from now by the database, in one statement.
  const rows = await prisma.$queryRaw<Stepped[]>`
    SELECT 'follow' AS "of", floor((${now}::bigint - extract(epoch FROM "createdAt") * 1000) / ${steps.stepMs}::bigint)::int AS "back", count(*)::int AS "n"
    FROM "Follow" WHERE "followingId" = ${user.id} AND "createdAt" > ${since}
    GROUP BY 2
    UNION ALL
    SELECT 'thesis', floor((${now}::bigint - extract(epoch FROM "createdAt") * 1000) / ${steps.stepMs}::bigint)::int, count(*)::int
    FROM "Callout" WHERE "userId" = ${user.id} AND "assetClass" IS NOT NULL AND "createdAt" > ${since}
    GROUP BY 2
    UNION ALL
    SELECT 'like', 0, count(*)::int
    FROM "Like" l JOIN "Callout" c ON c."postId" = l."postId"
    WHERE c."userId" = ${user.id} AND c."assetClass" IS NOT NULL`;
  return reachFrom(rows, range, steps);
}
