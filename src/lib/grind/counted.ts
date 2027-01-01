import "server-only";

// The points a hashtag campaign's pool is shared by.
//
// ONE reader for everything that says who is paid: the snapshot the chain pays
// from (poll.ts), the boards' shares and the creator's page. Somebody who
// connected X after the day's count is on the board with their points at once,
// and shares from the next count on (fairPlay.ts countedSinceConnecting).

import { prisma } from "@/lib/prisma";
import { countedSinceConnecting } from "./fairPlay";

/** Points as exact decimal strings, the planner's input. */
export async function loadCountedScores(tag: string): Promise<{ userId: string; points: string }[]> {
  const rows = await prisma.grindScore.findMany({
    where: { tag, userId: { not: null }, score: { gt: 0 } },
    select: { userId: true, score: true, computedAt: true },
  });
  if (rows.length === 0) return [];
  const links = await prisma.xAccountLink.findMany({
    where: { userId: { in: rows.map((r) => r.userId as string) } },
    select: { userId: true, linkedAt: true },
  });
  const since = new Map(links.map((l) => [l.userId, l.linkedAt]));
  return rows
    .filter((r) => countedSinceConnecting(r.computedAt, since.get(r.userId as string)))
    // toFixed(), not toString(): a Decimal prints in exponent form past 1e21 or
    // below 1e-7, which millipointsFromDecimalString would read as nothing.
    .map((r) => ({ userId: r.userId as string, points: r.score.toFixed() }));
}
