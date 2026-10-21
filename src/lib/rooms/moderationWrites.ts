// Room moderation — the in-transaction halves of the moderation PATCH
// (src/app/api/rooms/[roomKey]/messages): everything a Warn / Kick / Ban or an
// Unban writes, in the order it must be written, against the caller's
// transaction. Here rather than in the route (a route file cannot export
// helpers) so scripts/verify-room-moderation.ts EXECUTES the order against a
// recording transaction: the lock first; for a frat, the roster read and its
// rules under that lock; every refusal before any write; the ban before the
// removal; the notice last.
//
// Leave (DELETE /api/frats/[id]/members) lives here too: it is the other
// writer that takes a frat's roster off under the roster lock and answers to
// the same roster rules, so its body is executed the same way — the lock,
// the roster read under it, every refusal before any write, and the removal
// and the payouts correction in ONE commit (leaveFratInTx).
//
// ── READ COMMITTED, NEVER A SNAPSHOT ──
// The caller runs these in prisma.$transaction with no isolationLevel. Every
// statement after the lock must see what the writer it waited on committed;
// under REPEATABLE READ the snapshot would be taken by the lock statement
// itself, before the wait (see lib/frats/read, which is the opposite case).

import type { Prisma } from "@prisma/client";
import { removeCommunityMembership } from "@/lib/communities/membership";
import {
  badgesCoverSeats,
  countVerifiedSeats,
  rosterAfterLeave,
  rosterAfterRemoval,
  rosterRuleViolation,
} from "@/lib/frats/roster";
import { fratRosterLockKey, roomUserLockKey, takeRoomLock } from "./locks";
import { noticeBody, type UserAction } from "./moderation";
import type { BanScope, RoomRef } from "./roomKey";

// `id` rides along so a viewer can DM a message's author (ChatRoom's
// "Send DM"). Not a new disclosure: user ids are already public through
// GET /api/users/search and /api/users/[username]/profile. One copy, for the
// rooms API's reads and for the notices written here.
export const SENDER_SELECT = {
  select: { id: true, username: true, displayName: true, avatarUrl: true },
} as const;

/** A notice row as written here — the rooms API serializes it. */
export type NoticeRow = Prisma.RoomMessageGetPayload<{
  include: { sender: typeof SENDER_SELECT };
}>;

/** The frat whose roster a verb may change: a Kick or Ban in a frat room.
 *  Null for Warn and for every other kind of room. */
export function rosterFratOf(ref: RoomRef, action: UserAction): string | null {
  return ref.kind === "frat" && action !== "warn" ? ref.fratId : null;
}

export interface UserModeration {
  action: UserAction;
  ref: RoomRef;
  scope: BanScope;
  roomKey: string;
  actorId: string;
  /** The message's author, read on the server. */
  target: { id: string; username: string };
  reason: string | null;
  /** The Community row behind a c- room (its membership is removed). */
  communityId: string | null;
  /** A payouts frat's badges, read BEFORE the transaction (the badge reads
   *  use the shared client, and this transaction holds a pooled connection
   *  and the roster lock): `asked` = every account the read covered,
   *  `isEligible` = the payouts predicate over its answer. */
  badges: { asked: ReadonlySet<string>; isEligible: (userId: string) => boolean };
}

export type UserModerationOutcome =
  | { ok: true; notice: NoticeRow; removedMember: boolean; memberCount: number | null }
  | { ok: false; status: number; error: string };

/** Warn / Kick / Ban inside the caller's transaction. A refusal returns
 *  before anything is written. `removedMember` = a community membership or a
 *  frat MEMBER row was actually removed. `memberCount` = the community's
 *  Community.memberCount as this removal left it — the -1's own answer, read
 *  under the row lock the decrement holds until commit, so no join or leave
 *  lands between it and the commit: ABSOLUTE, the server's number, which the
 *  owner's header takes as is (never a -1 on whatever it last showed). null
 *  when no membership went: a frat (its roster is its count), a collection,
 *  Warn, and a Ban of a non-member. */
export async function moderateUserInTx(
  tx: Prisma.TransactionClient,
  m: UserModeration
): Promise<UserModerationOutcome> {
  const { action, ref, scope, target } = m;

  // ── THE LOCK, FIRST ──
  // The key the write it must not interleave with also takes first: the
  // frat's roster lock (the members PATCH and Leave), else room-ban:<scope>:
  // <target> (the community Join, which re-asks the ban under it).
  if (action === "kick" || action === "ban") {
    await takeRoomLock(
      tx,
      ref.kind === "frat" ? fratRosterLockKey(ref.fratId) : roomUserLockKey(scope, target.id)
    );
  }

  // ── THE FRAT'S ROSTER RULES: UNDER THE ROSTER LOCK, BEFORE ANY WRITE ──
  // Judged as the roster edit that drops them (PATCH /api/frats/[id]/members):
  // at least MIN_MEMBERS with the founder, and a payouts frat keeps its 3
  // verified. Read HERE, after the lock every roster writer takes first, so
  // no roster save can commit between this read and the removal below: the
  // roster judged is the roster the removal changes. Every refusal returns
  // before the ban is written — nothing is written, no half-done Ban.
  const fratId = rosterFratOf(ref, action);
  if (fratId !== null) {
    const frat = await tx.frat.findUnique({
      where: { id: fratId },
      select: {
        creatorId: true,
        payoutsEnabled: true,
        members: { select: { userId: true, handle: true, role: true } },
      },
    });
    if (!frat) return { ok: false, status: 404, error: "NOT_FOUND" };
    const after = rosterAfterRemoval(frat.members, frat.creatorId, target.id);
    if (after.removed === 0 && action === "kick") {
      return { ok: false, status: 409, error: "NOT_A_MEMBER" };
    }
    if (after.removed > 0) {
      let verified = 0;
      if (frat.payoutsEnabled) {
        // Badges read for a different roster (a save committed between that
        // read and this lock) are never counted: refuse, write nothing.
        if (!badgesCoverSeats(after.seats, m.badges.asked)) {
          return { ok: false, status: 409, error: "ROSTER_CHANGED" };
        }
        verified = countVerifiedSeats(after.seats, m.badges.isEligible);
      }
      const rule = rosterRuleViolation({
        size: after.seats.length,
        payoutsEnabled: frat.payoutsEnabled,
        verified,
      });
      if (rule) return { ok: false, status: 400, error: rule };
    }
  }

  // ── THE DURABLE BAN FIRST, THEN THE REMOVAL (the stream route's order) ──
  if (action === "ban") {
    await tx.roomBan.upsert({
      where: { scope_userId: { scope, userId: target.id } },
      create: { scope, userId: target.id, bannedById: m.actorId, reason: m.reason },
      // A re-ban after an unban is a new ban: live again, by this actor, for
      // this reason, dated now.
      update: { liftedAt: null, bannedById: m.actorId, reason: m.reason, createdAt: new Date() },
    });
  }
  let removedMember = false;
  let memberCount: number | null = null;
  if (action === "kick" || action === "ban") {
    if (ref.kind === "community" && m.communityId) {
      const left = await removeCommunityMembership(tx, m.communityId, target.id);
      removedMember = left.removed;
      if (left.removed) memberCount = left.memberCount;
    } else if (ref.kind === "frat") {
      const off = await tx.fratMember.deleteMany({
        where: { fratId: ref.fratId, userId: target.id, role: "MEMBER" },
      });
      removedMember = off.count > 0;
    }
    // Kick IS the removal: one that removes nobody did not happen. (A Ban of
    // a non-member still stands — it is what stops them joining.) A Kick has
    // written nothing before this point.
    if (action === "kick" && !removedMember) {
      return { ok: false, status: 409, error: "NOT_A_MEMBER" };
    }
  }

  const notice = await tx.roomMessage.create({
    data: {
      roomKey: m.roomKey,
      senderId: m.actorId,
      body: noticeBody(action, target.username),
      kind: action,
      targetUserId: target.id,
    },
    include: { sender: SENDER_SELECT },
  });
  return { ok: true, notice, removedMember, memberCount };
}

/** Unban inside the caller's transaction: lift the LIVE ban (liftedAt = now —
 *  the row is never deleted) and write the "unban" notice, together. Null =
 *  no live ban to lift; nothing is written. */
export async function unbanInTx(
  tx: Prisma.TransactionClient,
  u: { scope: BanScope; roomKey: string; actorId: string; user: { id: string; username: string } }
): Promise<NoticeRow | null> {
  const lifted = await tx.roomBan.updateMany({
    where: { scope: u.scope, userId: u.user.id, liftedAt: null },
    data: { liftedAt: new Date() },
  });
  if (lifted.count === 0) return null;
  return tx.roomMessage.create({
    data: {
      roomKey: u.roomKey,
      senderId: u.actorId,
      body: noticeBody("unban", u.user.username),
      kind: "unban",
      targetUserId: u.user.id,
    },
    include: { sender: SENDER_SELECT },
  });
}

// ══════════════════════════════════════════════════════════════════════════
//  LEAVE — the roster lock's third writer
// ══════════════════════════════════════════════════════════════════════════

export interface FratLeave {
  fratId: string;
  /** The caller. Only ever their own rows (rosterAfterLeave). */
  leaver: { id: string; username: string };
  /** A payouts frat's badges, read BEFORE the transaction for the roster as
   *  it stood then (the moderation PATCH's pattern — the badge reads use the
   *  shared client, and this transaction holds a pooled connection and the
   *  roster lock). Empty for a frat without payouts. */
  badges: { asked: ReadonlySet<string>; isEligible: (userId: string) => boolean };
}

export type FratLeaveOutcome =
  | { ok: true; left: number; payoutsCleared: boolean }
  | { ok: false; status: number; error: string };

/** Leave a frat, inside the caller's transaction.
 *
 *  ── ONE COMMIT: THE REMOVAL AND THE PAYOUTS FLAG IT CHANGES ──
 *  A payouts frat whose roster stops earning payouts (fewer than
 *  PAYOUT_MIN_VERIFIED verified, or below MIN_MEMBERS) has payouts switched
 *  OFF — a Leave is never refused for it, consent is the point of the route.
 *  That correction used to commit AFTER the removal, outside the lock, after
 *  an unlocked roster read and a badge round trip: a reader in between saw
 *  the roster without the leaver beside payouts still on, and a badge read
 *  that failed left the flag on for good. Now the rule is judged here, on
 *  the roster read under the lock, and the flag is written in the same
 *  commit as the removal — so every reader (lib/frats/read's snapshot) sees
 *  both or neither.
 *
 *  Badges read for a different roster (a save committed between that read
 *  and this lock) are never counted: 409 ROSTER_CHANGED, nothing written —
 *  the caller may simply try again. Every other refusal is Leave's own,
 *  unchanged: 404 NOT_FOUND (no frat), 409 CREATOR_CANNOT_LEAVE, 404
 *  NOT_A_MEMBER (no row of theirs). */
export async function leaveFratInTx(
  tx: Prisma.TransactionClient,
  l: FratLeave
): Promise<FratLeaveOutcome> {
  // ── THE LOCK, FIRST ── the members PATCH and a frat Kick / Ban take it
  // first too, so the roster read below is the roster this removal changes.
  await takeRoomLock(tx, fratRosterLockKey(l.fratId));

  const frat = await tx.frat.findUnique({
    where: { id: l.fratId },
    select: {
      creatorId: true,
      payoutsEnabled: true,
      members: { select: { id: true, userId: true, handle: true, role: true } },
    },
  });
  if (!frat) return { ok: false, status: 404, error: "NOT_FOUND" };
  if (frat.creatorId === l.leaver.id) {
    return { ok: false, status: 409, error: "CREATOR_CANNOT_LEAVE" };
  }
  const after = rosterAfterLeave(frat.members, frat.creatorId, l.leaver);
  if (after.leaving.length === 0) return { ok: false, status: 404, error: "NOT_A_MEMBER" };

  // ── THE PAYOUTS RULE, ON THE ROSTER THIS LEAVES, BEFORE ANY WRITE ──
  let clearPayouts = false;
  if (frat.payoutsEnabled) {
    if (!badgesCoverSeats(after.seats, l.badges.asked)) {
      return { ok: false, status: 409, error: "ROSTER_CHANGED" };
    }
    clearPayouts =
      rosterRuleViolation({
        size: after.seats.length,
        payoutsEnabled: true,
        verified: countVerifiedSeats(after.seats, l.badges.isEligible),
      }) !== null;
  }

  // ── THE REMOVAL, THEN THE FLAG — the same commit ──
  // Exactly the rows judged above (by id: what was counted is what goes).
  const removed = await tx.fratMember.deleteMany({
    where: { fratId: l.fratId, id: { in: after.leaving } },
  });
  // Nothing removed (the rows went another way meanwhile): nothing happened,
  // and the flag is not touched either.
  if (removed.count === 0) return { ok: false, status: 404, error: "NOT_A_MEMBER" };
  if (clearPayouts) {
    await tx.frat.update({ where: { id: l.fratId }, data: { payoutsEnabled: false } });
  }
  return { ok: true, left: removed.count, payoutsCleared: clearPayouts };
}
