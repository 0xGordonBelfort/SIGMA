// What was last said in each of somebody's frats, for the list of their own
// (GET /api/frats?mine=1). Only for that list: a frat's room is read by its
// members (rooms/[roomKey]/messages resolveAccess), and every frat in the
// list is one the caller founded or is in.
//
// The room's own rules decide what counts as said: not a message taken down,
// not a moderation notice, and nothing by somebody who is banned from it. A
// caller who is banned themselves is told nothing.

import { prisma } from "@/lib/prisma";

export interface LastSaid {
  id: string;
  /** ISO. */
  at: string;
  /** The caller said it. */
  mine: boolean;
  by: string;
  /** One line of it, empty for a picture alone. */
  words: string;
  picture: boolean;
}

/** More than a row of the list shows. */
const WORDS_MAX = 140;

interface Row {
  frat: string;
  id: string;
  body: string;
  picture: boolean;
  at: Date;
  by: string;
  username: string;
  displayName: string | null;
}

/** By frat id; a frat nobody has spoken in is not there. One query: the
 *  newest message of each room is the last row of RoomMessage(roomKey,
 *  createdAt). */
export async function lastSaidIn(fratIds: readonly string[], readerId: string): Promise<Map<string, LastSaid>> {
  if (fratIds.length === 0) return new Map();
  const rows = await prisma.$queryRaw<Row[]>`
    SELECT f.id AS frat, m."id", left(m."body", ${WORDS_MAX}::int) AS body, (m."imageUrl" IS NOT NULL) AS picture,
           m."createdAt" AS at, u."id" AS by, u."username", u."displayName"
    FROM unnest(${[...fratIds]}::text[]) AS f(id)
    CROSS JOIN LATERAL (
      SELECT r."id", r."body", r."imageUrl", r."createdAt", r."senderId"
      FROM "RoomMessage" r
      WHERE r."roomKey" = 'sq-' || f.id AND r."deletedAt" IS NULL AND r."kind" IS NULL
        AND NOT EXISTS (
          SELECT 1 FROM "RoomBan" b
          WHERE b."scope" = 'frat:' || f.id AND b."userId" = r."senderId" AND b."liftedAt" IS NULL)
      ORDER BY r."createdAt" DESC
      LIMIT 1
    ) m
    JOIN "User" u ON u."id" = m."senderId"
    WHERE NOT EXISTS (
      SELECT 1 FROM "RoomBan" b
      WHERE b."scope" = 'frat:' || f.id AND b."userId" = ${readerId} AND b."liftedAt" IS NULL)`;
  return new Map(
    rows.map((r) => [
      r.frat,
      { id: r.id, at: r.at.toISOString(), mine: r.by === readerId, by: r.displayName || r.username, words: r.body.replace(/\s+/g, " ").trim(), picture: r.picture },
    ])
  );
}
