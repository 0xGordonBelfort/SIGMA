// Room bans — the reads every enforcement point shares (the rooms API's
// resolveAccess, its GET's author filter, the community join route and the
// frat members PATCH). The writes live in the moderation PATCH, which is the
// only writer.
//
// A LIVE ban is a RoomBan row with liftedAt null. Unban sets liftedAt; a row
// is never deleted (prisma/sql/2026-10-19-room-ban.sql), so every read here
// filters on liftedAt itself — a lifted row must never refuse anyone.
//
// ── THE OWNER IS NEVER BAN-CHECKED ──
// The moderation PATCH refuses to ban the room's owner, but a stray row (a
// hand-written one, or one left behind if ownership ever moves) must not lock
// the owner out of their own room, or hide their messages from it. Same rule
// as the stream ban check (src/lib/streams/access.ts).
//
// ── AN INFRASTRUCTURE FAULT LETS THE USER IN, LOUDLY ──
// A found ban refuses unconditionally; the mere INABILITY TO ASK must not take
// every community, frat and collection room down at once. Logged at error
// level, exactly as streams/access.ts does for StreamBan. A missing ban read
// means a ban is briefly unenforced — not that chat is down for everyone.

import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import type { BanScope } from "./roomKey";

/** The live ban for one user in one room, or null. THROWS on a database
 *  fault — callers that must degrade open use isBannedFromRoom. */
export async function liveBanFor(
  scope: BanScope,
  userId: string
): Promise<{ reason: string | null; createdAt: Date } | null> {
  return prisma.roomBan.findFirst({
    where: { scope, userId, liftedAt: null },
    select: { reason: true, createdAt: true },
  });
}

/** One user's ban answer, and whether it was really asked:
 *   "banned"     — a live ban stands
 *   "clear"      — asked, and there is none
 *   "exempt"     — never asked: the room's owner, or a room with no scope
 *   "unreadable" — the read faulted (logged with console.error); every
 *                  caller treats it as clear — fail OPEN.
 *  A writer that must re-ask inside its own transaction (lib/rooms/locks)
 *  re-asks only after "clear": a failed statement aborts a Postgres
 *  transaction, so a re-ask there cannot fail open, and an environment that
 *  could not read the ban outside must not start refusing every write. */
export type BanStatus = "banned" | "clear" | "exempt" | "unreadable";

export async function roomBanStatus(args: {
  scope: BanScope | null;
  userId: string;
  ownerId: string | null;
}): Promise<BanStatus> {
  const { scope, userId, ownerId } = args;
  if (!scope) return "exempt";
  if (ownerId !== null && userId === ownerId) return "exempt";
  try {
    return (await liveBanFor(scope, userId)) !== null ? "banned" : "clear";
  } catch (e) {
    console.error(
      `[rooms/bans] ban check FAILED for scope=${scope} user=${userId} — allowing. If this repeats, prisma/sql/2026-10-19-room-ban.sql has probably not been applied to this environment's database.`,
      e
    );
    return "unreadable";
  }
}

/** Is this user banned from this room right now? The owner never is. Fails
 *  OPEN (false) when the ban cannot be read, with console.error. */
export async function isBannedFromRoom(args: {
  scope: BanScope | null;
  userId: string;
  ownerId: string | null;
}): Promise<boolean> {
  return (await roomBanStatus(args)) === "banned";
}

/** Anything that can read RoomBan: prisma itself, or a transaction. */
export type BanReader = Pick<Prisma.TransactionClient, "roomBan">;

/** Which of `userIds` hold a live ban in this room — never the owner, and
 *  no query at all when nobody is left to ask. Meant for a writer's own
 *  transaction, under its lock (lib/rooms/locks), so the answer is still
 *  true when the write commits. THROWS on a database fault: inside a
 *  transaction it cannot fail open (see BanStatus) — ask it only once the
 *  table has been read outside (roomBanStatus "clear", banReadsAvailable). */
export async function liveBansAmong(
  db: BanReader,
  scope: BanScope,
  userIds: readonly string[],
  ownerId: string | null
): Promise<string[]> {
  const ids = [...new Set(userIds)].filter((id) => id !== ownerId);
  if (ids.length === 0) return [];
  const rows = await db.roomBan.findMany({
    where: { scope, liftedAt: null, userId: { in: ids } },
    select: { userId: true },
  });
  return rows.map((r) => r.userId);
}

/** Can this environment read this room's bans at all? Asked OUTSIDE a
 *  writer's transaction, before it re-asks liveBansAmong inside one. False
 *  = the read faulted, logged at error level, and the caller writes
 *  unchecked — the same fail-open rule as isBannedFromRoom. */
export async function banReadsAvailable(scope: BanScope): Promise<boolean> {
  try {
    await prisma.roomBan.findFirst({ where: { scope }, select: { id: true } });
    return true;
  } catch (e) {
    console.error(
      `[rooms/bans] ban read FAILED for scope=${scope} — writing unchecked. If this repeats, prisma/sql/2026-10-19-room-ban.sql has probably not been applied to this environment's database.`,
      e
    );
    return false;
  }
}

/** Everyone with a live ban in this room, minus the owner — the authors the
 *  rooms GET leaves out. Fails OPEN (an empty list: nobody hidden) when the
 *  bans cannot be read, with console.error. */
export async function liveBannedUserIds(
  scope: BanScope | null,
  ownerId: string | null
): Promise<string[]> {
  if (!scope) return [];
  try {
    const rows = await prisma.roomBan.findMany({
      where: { scope, liftedAt: null },
      select: { userId: true },
    });
    return rows.map((r) => r.userId).filter((id) => id !== ownerId);
  } catch (e) {
    console.error(
      `[rooms/bans] ban list FAILED for scope=${scope} — showing every author. If this repeats, prisma/sql/2026-10-19-room-ban.sql has probably not been applied to this environment's database.`,
      e
    );
    return [];
  }
}
