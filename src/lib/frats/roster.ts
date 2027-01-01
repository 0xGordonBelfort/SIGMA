// Frat roster rules — the two the creator's roster edit enforces
// (PATCH /api/frats/[id]/members), shared with the room moderation PATCH so a
// Kick or Ban out of the frat room answers to exactly the same rules as
// removing the person from the Members panel. Pure, apart from the default
// handle predicate (isVerifiedHandle, the demo cast's flag-gated attestation —
// a pinned keeper in src/lib/frats/demo.ts, read here, never changed).
//
//   • NEED_TWO_MEMBERS — a frat is at least MIN_MEMBERS (3) people, the
//     founder included (the founder always stays and always counts). A frat
//     made before that rule, or one people have left, stays and works: only
//     taking somebody off is held to it (editBreaksMinimum, and a Kick or a
//     Ban), so its founder can still add people one at a time.
//   • PAYOUTS_NEEDS_3_VERIFIED — a payouts frat keeps ≥ PAYOUT_MIN_VERIFIED
//     verified teammates (Matrix or higher), re-derived from badges by the
//     caller, never trusted from a client meter.
//
// Refusing is the only thing these do: neither can switch payouts on (see
// the "PAYOUTS IS AN OPT-IN" note in the members route). A Leave cannot be
// refused on them, however few it leaves (consent is the point of Leave): a roster it leaves
// breaking the payouts rule switches payouts OFF instead, in the same commit
// as the removal (lib/rooms/moderationWrites' leaveFratInTx).
//
// The members PATCH's own write plan lives here too (planRosterEdit): which
// account each seat binds to, and the ROSTER_STALE refusal that stops a
// stale list re-seating someone a Kick, Ban or Leave just took off.

import { FRAT_MIN_MEMBERS, isVerifiedHandle, PAYOUT_MIN_VERIFIED } from "@/lib/frats/demo";

/** The same number the forms count towards. */
export const MIN_MEMBERS = FRAT_MIN_MEMBERS;

export type RosterRule = "NEED_TWO_MEMBERS" | "PAYOUTS_NEEDS_3_VERIFIED";

/** NEED_TWO_MEMBERS for somebody making a frat, in words. */
export const NEED_TWO_WORDS = "A frat needs at least 3 people: you and two others.";

/** One seat on a roster: a bound account, or a handle with no account. */
export interface RosterSeat {
  userId: string | null;
  handle: string;
}

/** Does a roster of `size` people (founder included) meet the minimum? */
export function meetsMinMembers(size: number): boolean {
  return size >= MIN_MEMBERS;
}

/** Does a roster edit take somebody off and leave fewer than MIN_MEMBERS?
 *  The PATCH replaces the whole roster and the panel sends one change at a
 *  time, so judging the size alone would lock a frat below the minimum out
 *  of ever growing back: an edit that only adds is never refused here.
 *  `handles` are the submitted ones, normalised, without the founder's. */
export function editBreaksMinimum(
  priorRows: readonly { handle: string; role: "FOUNDER" | "MEMBER" }[],
  handles: readonly string[]
): boolean {
  if (meetsMinMembers(handles.length + 1)) return false;
  const kept = new Set(handles);
  return priorRows.some((r) => r.role === "MEMBER" && !kept.has(r.handle.toLowerCase()));
}

/** Verified teammates on a roster, as the members PATCH counts them: a BOUND
 *  seat counts when its account is eligible (badges, by the caller's
 *  predicate); an UNBOUND seat counts only through the demo cast's
 *  attestation, which is false on every flag-off build. */
export function countVerifiedSeats(
  seats: readonly RosterSeat[],
  isEligible: (userId: string) => boolean,
  verifiedHandle: (handle: string) => boolean = isVerifiedHandle
): number {
  let verified = 0;
  for (const s of seats) {
    if (s.userId) {
      if (isEligible(s.userId)) verified += 1;
    } else if (verifiedHandle(s.handle)) {
      verified += 1;
    }
  }
  return verified;
}

/** Were badges read for every BOUND seat on this roster? `asked` is the set
 *  of accounts a badge read covered (asked for — an account with no badges
 *  is still covered: it has none). The moderation PATCH, the members PATCH
 *  and Leave read badges before their transaction and the roster inside it,
 *  under the roster lock; a bound seat outside `asked` is one a roster save
 *  added in between, so the count would be judged for a roster the badges
 *  were never read for — the caller refuses instead (409 ROSTER_CHANGED,
 *  nothing written). Unbound seats need no badges. */
export function badgesCoverSeats(
  seats: readonly RosterSeat[],
  asked: ReadonlySet<string>
): boolean {
  return seats.every((s) => s.userId === null || asked.has(s.userId));
}

/** Does a payouts roster with `verified` verified teammates still qualify? */
export function meetsPayoutsRule(verified: number): boolean {
  return verified >= PAYOUT_MIN_VERIFIED;
}

/** The first roster rule a roster breaks, or null. `verified` is only read
 *  for a payouts frat. */
export function rosterRuleViolation(args: {
  size: number;
  payoutsEnabled: boolean;
  verified: number;
}): RosterRule | null {
  if (!meetsMinMembers(args.size)) return "NEED_TWO_MEMBERS";
  if (args.payoutsEnabled && !meetsPayoutsRule(args.verified)) {
    return "PAYOUTS_NEEDS_3_VERIFIED";
  }
  return null;
}

/** The roster a Kick or Ban of `targetId` would leave — judged exactly as if
 *  the creator had submitted the roster without them: the founder's seat
 *  (always there, always counted) plus every MEMBER row not bound to the
 *  target. A FOUNDER row is never removable, so it is never in `removed`.
 *  `removed` = the target's MEMBER rows (0 = they are not on the roster). */
export function rosterAfterRemoval(
  rows: readonly { userId: string | null; handle: string; role: "FOUNDER" | "MEMBER" }[],
  creatorId: string,
  targetId: string
): { seats: RosterSeat[]; removed: number } {
  const members = rows.filter((r) => r.role === "MEMBER");
  const kept = members.filter((r) => r.userId !== targetId);
  return {
    seats: [
      { userId: creatorId, handle: "" },
      ...kept.map((r) => ({ userId: r.userId, handle: r.handle })),
    ],
    removed: members.length - kept.length,
  };
}

/** The roster a Leave by `leaver` would leave, judged exactly as a Kick of
 *  them is (rosterAfterRemoval): the founder's seat plus every MEMBER row
 *  that is not theirs. Their rows are matched the way Leave always matched
 *  them — their binding, or an UNBOUND row carrying their own username
 *  (case-insensitive: someone named before they signed up, whose seat was
 *  written with no account) — and only ever theirs. A FOUNDER row is never
 *  one (the creator cannot leave). `leaving` = the ids of the rows the Leave
 *  removes (empty = they are not on the roster). */
export function rosterAfterLeave(
  rows: readonly {
    id: string;
    userId: string | null;
    handle: string;
    role: "FOUNDER" | "MEMBER";
  }[],
  creatorId: string,
  leaver: { id: string; username: string }
): { seats: RosterSeat[]; leaving: string[] } {
  const name = leaver.username.toLowerCase();
  const theirs = (r: { userId: string | null; handle: string }) =>
    r.userId === leaver.id || (r.userId === null && r.handle.toLowerCase() === name);
  const members = rows.filter((r) => r.role === "MEMBER");
  return {
    seats: [
      { userId: creatorId, handle: "" },
      ...members.filter((r) => !theirs(r)).map((r) => ({ userId: r.userId, handle: r.handle })),
    ],
    leaving: members.filter(theirs).map((r) => r.id),
  };
}

/** A roster handle exactly as the create route and the members PATCH store
 *  it: trimmed, one leading @ dropped, lower case. */
export function normalizeRosterHandle(raw: string): string {
  return raw.trim().replace(/^@/, "").toLowerCase();
}

export type RosterEditPlan =
  | { ok: true; seats: RosterSeat[] }
  | { ok: false; error: "ROSTER_STALE"; handles: string[] };

/** The seats a members PATCH writes — or why it must not write them.
 *
 *  ── A STALE LIST NEVER PUTS ANYONE BACK ──
 *  The PATCH is a replace-all, and a Kick, a Ban or a Leave deletes the
 *  person's row, so the list an owner's screen still holds after one of
 *  those carries them — and resubmitting it used to re-create their seat,
 *  re-bound by the username lookup (the "prior binding wins" rule below had
 *  nothing left to find). Nothing in the list alone tells that resubmission
 *  from a deliberate re-add, so the client also sends `base`: the roster its
 *  edit was made against. A handle the edit KEEPS (in base and submitted)
 *  that has no row any more was removed since that roster was read — by
 *  moderation, by the person leaving, or by the owner's other device — and
 *  the edit is refused, 409 ROSTER_STALE naming them, writing nothing. A
 *  deliberate re-add is a handle that is NOT in base: it is new to this
 *  edit, and binds as any new handle does. A client that sends no base (an
 *  older bundle) is judged as before.
 *
 *  ── AN EXISTING ROW'S BINDING IS PRESERVED, NEVER RE-DERIVED ──
 *  A REAL prior binding wins over the username lookup (FratMember.handle is
 *  frozen while usernames change, so re-resolving it can hand the seat to a
 *  stranger); a NULL one falls through to the lookup, which is the only path
 *  that ever binds a teammate named before they signed up.
 *
 *  `handles` and `base` are normalised (normalizeRosterHandle); `priorRows`
 *  are the frat's rows as they stand now, read under the roster lock. */
export function planRosterEdit(args: {
  handles: readonly string[];
  base: ReadonlySet<string> | null;
  priorRows: readonly { handle: string; userId: string | null }[];
  idByHandle: ReadonlyMap<string, string>;
}): RosterEditPlan {
  const prior = new Map(
    args.priorRows.map((r) => [r.handle.toLowerCase(), r.userId])
  );
  const base = args.base;
  if (base) {
    const stale = args.handles.filter((h) => base.has(h) && !prior.has(h));
    if (stale.length > 0) return { ok: false, error: "ROSTER_STALE", handles: stale };
  }
  return {
    ok: true,
    seats: args.handles.map((h) => ({
      handle: h,
      userId: prior.get(h) ?? args.idByHandle.get(h) ?? null,
    })),
  };
}

/** The first seat bound to an account in `bannedIds` (a live room ban), or
 *  null. An unbound seat is nobody's, so it is never a banned seat. */
export function firstBannedSeat(
  seats: readonly RosterSeat[],
  bannedIds: readonly string[]
): RosterSeat | null {
  const banned = new Set(bannedIds);
  return seats.find((s) => s.userId !== null && banned.has(s.userId)) ?? null;
}
