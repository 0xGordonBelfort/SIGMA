// Room write locks — the transaction-scoped advisory locks that pair a room
// moderation with the one write it must never interleave with, so neither
// can commit on a read the other is about to make false.
//
//   room-ban:<scope>:<userId>   community Join of that user
//                                 ⇄ the moderation PATCH's Kick / Ban of them
//   frat-roster:<fratId>        the members PATCH (replace-all roster edit)
//                                 ⇄ the moderation PATCH's Kick / Ban out of
//                                   that frat's room
//
// ── WHY A LOCK AND NOT A RE-CHECK ──
// Under READ COMMITTED a re-read inside the Join's own transaction is not
// enough: the Ban's deleteMany can run before the Join commits, find no
// membership, and commit — then the Join inserts one for a live-banned user.
// With both transactions taking the same lock FIRST, one waits for the other
// to commit, and every statement after the lock reads what the other wrote:
// a Join that waited sees the Ban; a Ban that waited sees the membership it
// must remove. The same holds for a roster edit and a frat Kick / Ban.
//
// XACT, never the session variant: DATABASE_URL is PgBouncer in transaction
// mode (the chat send's clientId lock and bagwork's heart lock say the same),
// so a session lock could outlive its request on a pooled connection. Each
// transaction takes exactly ONE of these, as its first statement, so no two
// can deadlock. A hashtext collision between two keys only serialises two
// unrelated writes for a moment.

import type { Prisma } from "@prisma/client";
import type { BanScope } from "./roomKey";

/** The key a community Join and a Kick / Ban of the same user share. */
export function roomUserLockKey(scope: BanScope, userId: string): string {
  return `room-ban:${scope}:${userId}`;
}

/** The key every frat roster writer that must not interleave shares: the
 *  members PATCH and a Kick / Ban out of the frat's room. */
export function fratRosterLockKey(fratId: string): string {
  return `frat-roster:${fratId}`;
}

/** Take `key`'s transaction-scoped advisory lock inside the caller's
 *  transaction; released when it commits or rolls back. */
export async function takeRoomLock(
  tx: Pick<Prisma.TransactionClient, "$executeRaw">,
  key: string
): Promise<void> {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${key}))`;
}
