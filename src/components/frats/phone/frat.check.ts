// npx tsx --tsconfig tsconfig.json src/components/frats/phone/frat.check.ts

import type { UserBadge } from "@/components/org/BadgeIcon";
import { parseRoomKey } from "@/lib/rooms/roomKey";
import type { FratMemberVM, FratVM } from "@/lib/frats/demo";
import { ageWords, dressed, edited, FEW_WORDS, hasPage, heldBack, isStale, isVerified, keepingWorn, LOST_WORDS, marksOn, mayEnter, mayLeave, membersWords, moderationWords, nameOn, NO_EDIT, payoutsLine, refusalWords, roleIn, roomKeyOf, settled, toggled, unsentWords, verifiedIn, type Edit } from "./frat";

let passed = 0;
let failed = 0;
const check = (what: string, ok: boolean, said?: unknown) => {
  if (ok) passed++;
  else {
    failed++;
    console.log("FAIL", what, said === undefined ? "" : JSON.stringify(said));
  }
};

const MATRIX: UserBadge = { kind: "GREEN_MATRIX", orgSlug: "green-matrix", orgName: "Matrix", badgeUrl: null };
const boss: FratMemberVM = { handle: "boss", displayName: "Boss", avatarUrl: null, founder: true, userId: "u_boss", username: "boss", badges: [] };
const one = (handle: string, over: Partial<FratMemberVM> = {}): FratMemberVM => ({ handle, displayName: handle, avatarUrl: null, userId: `u_${handle}`, username: handle, badges: [], ...over });
const frat = (members: FratMemberVM[], over: Partial<FratVM> = {}): FratVM => ({ id: "sq-crew-0a1b2c", name: "Crew", tagline: "", artSeed: "CREW", motif: "waves" as FratVM["motif"], hue: 120, members, ageDays: 2, creatorId: "u_boss", creatorHandle: "boss", ...over });
const handles = (list: readonly FratMemberVM[]) => list.map((m) => m.handle).join();

// Who the reader is in it.
const three = frat([boss, one("ana"), one("ben")]);
check("the founder", roleIn(three, { id: "u_boss", username: "boss" }) === "founder");
check("the founder under a new name", roleIn(three, { id: "u_boss", username: "chief" }) === "founder");
check("a member", roleIn(three, { id: "u_ana", username: "ana" }) === "member");
check("a member under a new name", roleIn(three, { id: "u_ana", username: "ana2" }) === "member");
check("somebody who took a member's old name is nobody in it", roleIn(three, { id: "u_x", username: "ana" }) === null);
check("signed out", roleIn(three, null) === null);
const early = frat([boss, one("ana"), one("Kim", { userId: null, username: null })]);
check("named before they had an account: on the list, and no way in", roleIn(early, { id: "u_kim", username: "kim" }) === "named" && !mayEnter("named") && mayLeave("named"));
check("a founder with no account on the list is not taken for the reader", roleIn(frat([{ ...boss, userId: null }], { creatorId: "" }), { id: "u_z", username: "boss" }) === null);
check("who may go in, who may leave", mayEnter("founder") && mayEnter("member") && !mayEnter(null) && mayLeave("member") && !mayLeave("founder") && !mayLeave(null));

// Verified, and the payouts line.
const known = frat([boss, one("ana", { badges: [MATRIX] }), one("ben", { badges: [MATRIX] }), one("cyd", { badges: [MATRIX] })]);
check("who is Verified is counted", verifiedIn(known) === 3, verifiedIn(known));
check("not counted until it was read", verifiedIn(frat([boss, one("ana", { badges: undefined })])) === undefined);
check("a seat with no account wears nothing, and holds nothing up", verifiedIn(frat([boss, one("kim", { userId: null, badges: undefined })])) === 0);
const gold: UserBadge = { kind: "ORG", orgSlug: "acme", orgName: "Acme", badgeUrl: null, goldCheck: true } as UserBadge;
check("the gold check is the plan over Matrix by now, and Verified", marksOn({ badges: [gold] }).map((b) => b.kind).join() === "MAXX_AI" && isVerified(one("gia", { badges: [gold] })) && isVerified(one("ana", { badges: [MATRIX] })) && !isVerified(one("ben")));
const shown = dressed(frat([one("junodelta", { userId: undefined, badges: undefined }), one("nobody_by_that_name", { userId: undefined, badges: undefined })], { creatorId: undefined }));
check("the Demo switch's people wear what they wear on the other pages", verifiedIn(shown) === 1 && marksOn(shown.members[0]).some((b) => b.kind === "MAXX_AI") && marksOn(shown.members[1]).length === 0, shown.members);
check("locked below three", payoutsLine(three, 1).words === "1/3 Verified members \u2014 payouts locked" && !payoutsLine(three, 1).unlocked);
check("on since it was made", payoutsLine({ ...three, payoutsEnabled: true }, 2).words === "Payouts on \u2014 team verified at registration" && payoutsLine({ ...three, payoutsEnabled: true }, 2).unlocked);
check("on, and three Verified", payoutsLine({ ...three, payoutsEnabled: true }, 3).words === "3/3 Verified members \u2014 payouts unlocked");
check("made without payouts: three Verified unlock nothing", payoutsLine(three, 4).words === "4/3 Verified members" && !payoutsLine(three, 4).unlocked);
check("a read without badges keeps the ones that are known", keepingWorn(frat([boss, one("ana", { badges: undefined }), one("new", { badges: undefined })]), known).members.map((m) => m.badges?.length).join() === "0,1,");

// Changing the members.
const kim = { handle: "kim", name: "Kim", avatarUrl: null };
const without = (...names: string[]): Edit => names.reduce((e, n) => toggled(known.members, e, { handle: n, name: n, avatarUrl: null }), NO_EDIT);
check("nothing changed", heldBack(known.members, NO_EDIT) === "same");
check("one tap adds, a second takes that back", handles(edited(known.members, toggled(known.members, NO_EDIT, kim))) === "boss,ana,ben,cyd,kim" && heldBack(known.members, toggled(known.members, toggled(known.members, NO_EDIT, kim), kim)) === "same");
check("one tap takes off, a second puts back", handles(edited(known.members, without("ana"))) === "boss,ben,cyd" && heldBack(known.members, without("ana", "ana")) === "same");
check("the founder cannot be taken off", heldBack(known.members, without("boss")) === "same");
check("four may lose one, and no more", heldBack(known.members, without("ana")) === null && heldBack(known.members, without("ana", "ben")) === "few");
check("one goes and one comes", heldBack(three.members, toggled(three.members, toggled(three.members, NO_EDIT, { handle: "ana", name: "ana", avatarUrl: null }), kim)) === null);
check("a frat of two can only grow", heldBack(frat([boss, one("ana")]).members, toggled([boss, one("ana")], NO_EDIT, kim)) === null && heldBack([boss, one("ana")], toggled([boss, one("ana")], NO_EDIT, { handle: "ana", name: "ana", avatarUrl: null })) === "few");
const crowd = [boss, ...Array.from({ length: 31 }, (_, i) => one(`p${i}`))];
check("thirty-two at most", heldBack(crowd, toggled(crowd, NO_EDIT, kim)) === "full" && heldBack(crowd.slice(0, 31), toggled(crowd.slice(0, 31), NO_EDIT, kim)) === null);
check("somebody the founder was taking off has left meanwhile", heldBack([boss, one("ben"), one("cyd")], without("ana")) === "same" && settled([boss, one("ben")], without("ana")).off.size === 0);
check("somebody the founder was adding is in it meanwhile", edited([boss, one("KIM")], toggled([boss], NO_EDIT, kim)).length === 2);

// What the server refuses, in words.
const said = (error: string, more: object = {}, status = 409) => refusalWords(status, { error, ...more }, "That didn't save. Try again.");
check("too few", said("NEED_TWO_MEMBERS", {}, 422) === FEW_WORDS && FEW_WORDS === "A frat keeps at least 3 people, you included.");
check("one who is gone", said("ROSTER_STALE", { handles: ["ana"] }) === "@ana isn't in the frat any more, so nothing was saved. Look at the list and slide again.");
check("more than one", said("ROSTER_STALE", { handles: ["ana", "ben", "cyd"] }).startsWith("@ana, @ben and @cyd aren't in the frat"));
check("one with no name given", said("ROSTER_STALE").startsWith("Somebody isn't in the frat"));
check("banned", said("MEMBER_BANNED", { handle: "ana" }) === "@ana is banned from the chat. Unban them first.");
check("signed out, and too fast, whatever it says", refusalWords(401, null, "x").startsWith("You're signed out") && refusalWords(429, null, "x").startsWith("Slow down"));
check("no reason a reader can use", said("INTERNAL", {}, 500) === "That didn't save. Try again." && refusalWords(500, null, "That didn't save. Try again.") === "That didn't save. Try again.");
check("when the list is out of date", isStale("ROSTER_STALE") && isStale("ROSTER_CHANGED") && isStale("MEMBER_BANNED") && !isStale("NEED_TWO_MEMBERS") && !isStale(undefined));

// What the room refuses.
const put = (error: string, status: number | null = 409) => moderationWords(status, error, "ana", "That didn't work. Try again.");
check("no answer at all", put("NO_ANSWER", null) === LOST_WORDS && put("NO_ANSWER", 502) === LOST_WORDS);
check("only the founder", put("NOT_ADMIN", 403) === "Only the founder can do that.");
check("three are left", put("NEED_TWO_MEMBERS", 400) === "A frat keeps at least 3 people, so @ana stays.");
check("payouts need their Verified", put("PAYOUTS_NEEDS_3_VERIFIED", 400) === "Payouts are on and need 3 Verified members, so @ana stays.");
check("already out, already deleted", put("NOT_A_MEMBER", 404) === "@ana isn't in the frat any more." && put("NOT_FOUND", 404) === "That message isn't here any more.");
check("too fast, signed out, and what nobody can use", put("RATE_LIMITED", 429).startsWith("Slow down") && put("UNAUTHORIZED", 401).startsWith("You're signed out") && put("INTERNAL", 500) === "That didn't work. Try again.");
check("why a message was not sent", unsentWords(429, "RATE_LIMITED") === "Too many at once. Wait a moment." && unsentWords(400, "TOO_LONG") === "It's too long." && unsentWords(401, "UNAUTHORIZED") === "You're signed out." && unsentWords(400, "INVALID_BODY") === "");

// Small words, and the room's key.
check("members", membersWords(1) === "1 member" && membersWords(3) === "3 members");
check("age", ageWords(0) === "Created today" && ageWords(4) === "4d old");
check("their name today, and the list's for nobody's account", nameOn(one("old", { username: "new" })) === "new" && nameOn(one("kim", { username: null })) === "kim");
check("a page to open", hasPage(three, one("ana")) && !hasPage(three, one("kim", { username: null })) && hasPage({ creatorId: undefined }, { handle: "kirawave", displayName: "Kira", avatarUrl: null }));
for (const id of ["sq-crew-0a1b2c", "sq-nightshift", "syn-old"]) {
  const room = parseRoomKey(roomKeyOf(id));
  check(`the room of ${id}`, room?.kind === "frat" && room.fratId === id, room);
}

console.log(`${passed} ok, ${failed} failed`);
if (failed > 0) process.exit(1);
