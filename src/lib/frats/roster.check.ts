// npx tsx --tsconfig tsconfig.json src/lib/frats/roster.check.ts
//
// Three people at least: who may make a frat, whom it may lose, and that leaving is never held
// to it. The Kick, the Ban and the Leave are the rooms' own transaction bodies, run here against
// a list in memory instead of a database.

import type { Prisma } from "@prisma/client";
import { leaveFratInTx, moderateUserInTx } from "@/lib/rooms/moderationWrites";
import { banScope, parseRoomKey } from "@/lib/rooms/roomKey";
import { FRAT_MIN_MEMBERS } from "./demo";
import { editBreaksMinimum, meetsMinMembers, MIN_MEMBERS, rosterAfterLeave, rosterAfterRemoval, rosterRuleViolation } from "./roster";

let passed = 0;
let failed = 0;
const check = (what: string, ok: boolean, said?: unknown) => {
  if (ok) passed++;
  else {
    failed++;
    console.log("FAIL", what, said === undefined ? "" : JSON.stringify(said));
  }
};

type Row = { id: string; userId: string | null; handle: string; role: "FOUNDER" | "MEMBER" };
const BOSS: Row = { id: "m_boss", userId: "boss", handle: "boss", role: "FOUNDER" };
const crew = (...names: string[]): Row[] => [BOSS, ...names.map((n): Row => ({ id: `m_${n}`, userId: n, handle: n, role: "MEMBER" }))];

/** A frat in memory that answers what the two bodies ask, and keeps what they write. */
function frat(rows: Row[], payoutsEnabled = false) {
  const now = { rows: [...rows], payoutsEnabled, bans: [] as string[], notices: [] as string[] };
  const tx = {
    $executeRaw: async () => 1,
    frat: {
      findUnique: async () => ({ creatorId: "boss", payoutsEnabled: now.payoutsEnabled, members: now.rows }),
      update: async (q: { data: { payoutsEnabled: boolean } }) => void (now.payoutsEnabled = q.data.payoutsEnabled),
    },
    fratMember: {
      deleteMany: async ({ where }: { where: { userId?: string; role?: string; id?: { in: string[] } } }) => {
        const goes = (r: Row) => (where.id ? where.id.in.includes(r.id) : r.userId === where.userId && r.role === where.role);
        const count = now.rows.filter(goes).length;
        now.rows = now.rows.filter((r) => !goes(r));
        return { count };
      },
    },
    roomBan: { upsert: async (q: { create: { userId: string } }) => void now.bans.push(q.create.userId) },
    roomMessage: {
      create: async (q: { data: { kind: string } }) => {
        now.notices.push(q.data.kind);
        return { id: "notice", ...q.data };
      },
    },
  };
  const room = parseRoomKey("sq-f1")!;
  return {
    now,
    take: (action: "kick" | "ban", who: string) =>
      moderateUserInTx(tx as unknown as Prisma.TransactionClient, {
        action,
        ref: room,
        scope: banScope(room)!,
        roomKey: "sq-f1",
        actorId: "boss",
        target: { id: who, username: who },
        reason: null,
        communityId: null,
        badges: { asked: new Set(now.rows.flatMap((r) => (r.userId ? [r.userId] : []))), isEligible: () => true },
      }),
    leave: (who: string) =>
      leaveFratInTx(tx as unknown as Prisma.TransactionClient, {
        fratId: "f1",
        leaver: { id: who, username: who },
        badges: { asked: new Set(now.rows.flatMap((r) => (r.userId ? [r.userId] : []))), isEligible: () => true },
      }),
  };
}

const no = { ok: false, status: 400, error: "NEED_TWO_MEMBERS" };
const same = (x: unknown, y: unknown) => JSON.stringify(x) === JSON.stringify(y);

async function main() {
  // ── the number ──
  check("three, and one number for the server and the forms", MIN_MEMBERS === 3 && FRAT_MIN_MEMBERS === MIN_MEMBERS, { MIN_MEMBERS, FRAT_MIN_MEMBERS });

  // ── making one: the founder and whoever was picked ──
  check("made by one person alone: no", !meetsMinMembers(1));
  check("made with one other: no", !meetsMinMembers(2));
  check("made with two others: yes", meetsMinMembers(3));
  check("thirty-two: yes", meetsMinMembers(32));

  // ── the founder's own list (the whole of it is sent, one change at a time) ──
  const three = crew("ana", "ben");
  check("taking one of three off: no", editBreaksMinimum(three, ["ana"]));
  check("taking both off: no", editBreaksMinimum(three, []));
  check("one of four off: yes", !editBreaksMinimum(crew("ana", "ben", "cy"), ["ana", "ben"]));
  check("swapping one of three: yes", !editBreaksMinimum(three, ["ana", "dee"]));
  check("the same three again: yes", !editBreaksMinimum(three, ["ana", "ben"]));
  check("a handle kept in another letter case is not taken off", !editBreaksMinimum([BOSS, { handle: "Ana", role: "MEMBER" }], ["ana"]));

  // ── a frat of two that exists already ──
  const two = crew("ana");
  check("of two, adding one: yes", !editBreaksMinimum(two, ["ana", "ben"]));
  check("of two, its list sent as it is: yes", !editBreaksMinimum(two, ["ana"]));
  check("of two, taking the other off: no", editBreaksMinimum(two, []));
  check("of two, swapping the other: no", editBreaksMinimum(two, ["ben"]));
  check("everybody left: the founder adds the first again", !editBreaksMinimum([BOSS], ["ana"]));
  check("the founder's own row is never one taken off", !editBreaksMinimum([{ handle: "old_name", role: "FOUNDER" }], []));

  // ── Kick and Ban ──
  for (const action of ["kick", "ban"] as const) {
    const at3 = frat(three);
    check(`${action} at three: refused, nothing written`, same(await at3.take(action, "ana"), no) && at3.now.rows.length === 3 && at3.now.bans.length === 0 && at3.now.notices.length === 0, at3.now);
    const at4 = frat(crew("ana", "ben", "cy"));
    const went = await at4.take(action, "ana");
    check(`${action} at four: three are left, and it is said in the room`, went.ok && went.removedMember && at4.now.rows.length === 3 && same(at4.now.notices, [action]), at4.now);
    check(`${action} again, at the three left: refused`, same(await at4.take(action, "ben"), no) && at4.now.rows.length === 3, at4.now);
    const at2 = frat(two);
    check(`${action} in a frat of two: refused, and it stays as it was`, same(await at2.take(action, "ana"), no) && at2.now.rows.length === 2, at2.now);
  }
  const out = frat(three);
  const banned = await out.take("ban", "stranger");
  check("a ban of somebody who isn't in it takes nobody off, so it stands at three", banned.ok && !banned.removedMember && same(out.now.bans, ["stranger"]) && out.now.rows.length === 3, banned);
  check("the rule in one word", rosterRuleViolation({ size: rosterAfterRemoval(three, "boss", "ana").seats.length, payoutsEnabled: false, verified: 0 }) === "NEED_TWO_MEMBERS");

  // ── Leave ──
  const at3 = frat(three);
  const left = await at3.leave("ana");
  check("leaving at three: always", left.ok && left.left === 1 && at3.now.rows.length === 2, left);
  const last = await at3.leave("ben");
  check("and at two", last.ok && same(at3.now.rows.map((r) => r.handle), ["boss"]), last);
  check("the founder can't leave", same(await frat(three).leave("boss"), { ok: false, status: 409, error: "CREATOR_CANNOT_LEAVE" }));
  check("nobody leaves what they aren't in", same(await frat(three).leave("dee"), { ok: false, status: 404, error: "NOT_A_MEMBER" }));
  const paid = frat(three, true);
  const gone = await paid.leave("ana");
  check("leaving a payouts frat of three turns its payouts off, and is not refused", gone.ok && gone.payoutsCleared && !paid.now.payoutsEnabled, gone);
  check("what a Leave leaves is what a Kick of the same person would", same(rosterAfterLeave(three, "boss", { id: "ana", username: "ana" }).seats, rosterAfterRemoval(three, "boss", "ana").seats));

  console.log(`${passed} ok, ${failed} failed`);
  if (failed) process.exitCode = 1;
}

void main();
