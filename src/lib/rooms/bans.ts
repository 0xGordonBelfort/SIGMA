// Room bans — the reads every enforcement point shares (the rooms API's
// resolveAccess, its GET's author filter, and the community join route).
// The writes live in the moderation PATCH, which is the only writer.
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

/** Is this user banned from this room right now? The owner never is. Fails
 *  OPEN (false) when the ban cannot be read, with console.error. */
export async function isBannedFromRoom(args: {
  scope: BanScope | null;
  userId: string;
  ownerId: string | null;
}): Promise<boolean> {
  const { scope, userId, ownerId } = args;
  if (!scope) return false;
  if (ownerId !== null && userId === ownerId) return false;
  try {
    return (await liveBanFor(scope, userId)) !== null;
  } catch (e) {
    console.error(
      `[rooms/bans] ban check FAILED for scope=${scope} user=${userId} — allowing. If this repeats, prisma/sql/2026-10-19-room-ban.sql has probably not been applied to this environment's database.`,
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
