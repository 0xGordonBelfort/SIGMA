// Frat reads — every response that carries a frat's roster (the Frats board,
// GET /api/frats/[id] behind the room header, the /sq/[id]/profile page)
// reads it from ONE committed snapshot.
//
// ── WHY A SNAPSHOT ──
// A frat with its roster is not one SELECT: Prisma loads `include` relations
// with separate statements (the Frat rows, then their FratMember rows, then
// those members' User rows). Under Postgres's default READ COMMITTED every
// statement sees whatever had committed when IT started, so a roster save, a
// Kick / Ban or a Leave committing between two of them could hand one
// response a frat row from before the write and members from after it. The
// board ranks and counts from exactly these rows (member counts, avatar
// stacks, payoutsEnabled), so a row could be counted against a roster that
// never existed. Each of those writes commits in ONE transaction (the roster
// lock in lib/rooms/locks serialises them) — Leave's payoutsEnabled
// correction included: it is judged under the lock and commits with the
// removal (leaveFratInTx), so no snapshot ever holds the roster without the
// leaver and the payouts flag that roster no longer earns. A reader on one
// snapshot sees each of those writes entirely or not at all.
//
// REPEATABLE READ: the snapshot is taken at the transaction's first query and
// every statement after it reads that same snapshot. READ ONLY on top: these
// readers never write, and a write slipped into one later fails loudly
// instead of committing from a stale snapshot.
//
// ⚠️ NEVER FOR THE LOCK-FIRST WRITERS. The moderation PATCH, the members PATCH
// and Leave take an advisory lock as their first statement and rely on the
// statements AFTER the lock seeing what the writer they waited for committed.
// Under REPEATABLE READ the snapshot would be taken by that lock statement —
// before the wait — and the re-read under the lock would read the stale
// roster the lock exists to rule out. Those stay READ COMMITTED.

import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import type { FratWithMembers } from "./serialize";

/** The roster shape serializeFrat reads — one copy for every reader. */
export const FRAT_ROSTER_INCLUDE = {
  members: {
    include: {
      user: { select: { username: true, displayName: true, avatarUrl: true } },
    },
    orderBy: { createdAt: "asc" as const },
  },
} satisfies Prisma.FratInclude;

/** Run `read` inside one read-only REPEATABLE READ transaction: every
 *  statement it makes sees the same committed state.
 *
 *  ── THE WAITS OF THE PLAIN READS IT REPLACED ──
 *  An interactive transaction otherwise takes Prisma's defaults: 2 s to get
 *  a pooled connection and 5 s in all. The plain findMany / findUnique these
 *  readers used waited up to the pool's own timeout (10 s) for a connection
 *  and had no total cap — so under a squeezed pool the defaults would turn a
 *  slow board, room header or profile into a 500 (an empty board, a missing
 *  header). maxWait matches the pool timeout; timeout is generous for three
 *  SELECTs. */
export async function inFratSnapshot<T>(
  read: (tx: Prisma.TransactionClient) => Promise<T>
): Promise<T> {
  return prisma.$transaction(
    async (tx) => {
      // A SET takes no snapshot, so this precedes the snapshot the first
      // SELECT below takes (and Prisma's own isolation SET before it).
      await tx.$executeRaw`SET TRANSACTION READ ONLY`;
      return read(tx);
    },
    {
      isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead,
      maxWait: 10_000,
      timeout: 10_000,
    }
  );
}

/** The Frats board list (GET /api/frats; `where` narrows it for ?mine=1). */
export function readFratBoard(where: Prisma.FratWhereInput): Promise<FratWithMembers[]> {
  return inFratSnapshot((tx) =>
    tx.frat.findMany({
      where,
      include: FRAT_ROSTER_INCLUDE,
      orderBy: { createdAt: "desc" },
      take: 200,
    })
  );
}

/** One frat with its roster (GET /api/frats/[id], /sq/[id]/profile). */
export function readFratWithRoster(id: string): Promise<FratWithMembers | null> {
  return inFratSnapshot((tx) =>
    tx.frat.findUnique({ where: { id }, include: FRAT_ROSTER_INCLUDE })
  );
}
