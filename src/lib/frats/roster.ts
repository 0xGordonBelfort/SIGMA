// Frat roster rules — the two the creator's roster edit enforces
// (PATCH /api/frats/[id]/members), shared with the room moderation PATCH so a
// Kick or Ban out of the frat room answers to exactly the same rules as
// removing the person from the Members panel. Pure, apart from the default
// handle predicate (isVerifiedHandle, the demo cast's flag-gated attestation —
// a pinned keeper in src/lib/frats/demo.ts, read here, never changed).
//
//   • NEED_ONE_MEMBER — a frat is at least MIN_MEMBERS people, the founder
//     included (the founder always stays and always counts).
//   • PAYOUTS_NEEDS_3_VERIFIED — a payouts frat keeps ≥ PAYOUT_MIN_VERIFIED
//     verified teammates (Matrix or higher), re-derived from badges by the
//     caller, never trusted from a client meter.
//
// Refusing is the only thing these do: neither can switch payouts on (see
// the "PAYOUTS IS AN OPT-IN" note in the members route).

import { isVerifiedHandle, PAYOUT_MIN_VERIFIED } from "@/lib/frats/demo";

export const MIN_MEMBERS = 2;

export type RosterRule = "NEED_ONE_MEMBER" | "PAYOUTS_NEEDS_3_VERIFIED";

/** One seat on a roster: a bound account, or a handle with no account. */
export interface RosterSeat {
  userId: string | null;
  handle: string;
}

/** Does a roster of `size` people (founder included) meet the minimum? */
export function meetsMinMembers(size: number): boolean {
  return size >= MIN_MEMBERS;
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
  if (!meetsMinMembers(args.size)) return "NEED_ONE_MEMBER";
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
