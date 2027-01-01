// npx tsx --tsconfig tsconfig.json src/components/frats/phone/roomLines.check.ts

import { chatRows } from "@/components/chat/phone/lines";
import { MATRIX } from "@/components/liveroom/phone/marks";
import type { ChatMessageVM } from "@/lib/chat/store";
import type { FratMemberVM } from "@/lib/frats/demo";
import { HEART, inShort, keyOf, lineMaker, pinnedIn, wornIn, type Given } from "./roomLines";

let passed = 0;
let failed = 0;
const check = (what: string, ok: boolean, said?: unknown) => {
  if (ok) passed++;
  else {
    failed++;
    console.log("FAIL", what, said === undefined ? "" : JSON.stringify(said));
  }
};

const AT = Date.parse("2027-01-01T10:00:00Z");
const said = (id: string, over: Partial<ChatMessageVM> = {}): ChatMessageVM => ({ id, userId: "u_ana", handle: "ana", displayName: "Ana", avatarUrl: null, text: `words of ${id}`, ts: AT, ...over });
const member = (handle: string, over: Partial<FratMemberVM> = {}): FratMemberVM => ({ handle, displayName: handle, avatarUrl: null, userId: `u_${handle}`, username: handle, badges: [], ...over });
const NOTHING: Given = { hearts: {}, reactions: {} };
const worn = wornIn({ members: [member("old_ana", { userId: "u_ana", username: "ana", badges: [MATRIX] }), member("ben"), member("Kim", { userId: undefined, badges: [MATRIX] })] });
const about = (over: Partial<Parameters<ReturnType<typeof lineMaker>>[1]> = {}) => ({ worn, given: NOTHING, why: {}, ...over });
const nobody = () => [];

// Who wrote it.
const line = lineMaker("me", nobody);
const ana = line(said("a"), about());
check("somebody else's, with their name, their page and what they wear", ana.name === "Ana" && ana.username === "ana" && !ana.mine && ana.badges?.map((b) => b.kind).join() === "GREEN_MATRIX", ana);
check("an account goes by its id, not by the name it was added under", worn(said("a", { handle: "anything" })).length === 1);
check("a seat without an account goes by its name", worn(said("k", { userId: "u_kim", handle: "kim" })).length === 1 && worn(said("b", { userId: "u_ben", handle: "ben" })).length === 0);
check("somebody who has left wears nothing here", worn(said("x", { userId: "u_x", handle: "x" })).length === 0);
const mine = line(said("m", { mine: true, handle: "me", userId: "u_me" }), about());
check("the reader's own", mine.mine && mine.name === "You" && mine.from === "u_me");
const answer = line(said("r", { replyTo: { handle: "Me", displayName: "Me", text: "" }, replyToId: "m" }), about());
check("an answer to the reader, and to a picture", answer.quote?.name === "You" && answer.quote.words === "Picture" && answer.quote.id === "m", answer.quote);
check("... and to somebody else", line(said("r2", { replyTo: { handle: "ben", displayName: "Ben", text: " hi " }, replyToId: "b" }), about()).quote?.name === "Ben" && inShort({ text: " hi " }) === "hi");

// How it stands.
check("on its way, not sent and not confirmed", (["pending", "failed", "unknown"] as const).map((status) => line(said(`s-${status}`, { status }), about()).state).join() === "sending,failed,unsure" && ana.state === undefined);
check("why it was not sent", line(said("f", { status: "failed" }), about({ why: { f: "It's too long." } })).note === "It's too long.");
check("one on its way keeps its key once it is the server's", keyOf(line(said("local-1", { clientId: "c1", status: "pending" }), about())) === "c1" && keyOf(line(said("srv", { clientId: "c1" }), about())) === "c1" && keyOf(ana) === "a");

// The room's own lines.
const notices = (["warn", "kick", "ban", "unban"] as const).map((notice) => line(said(`n-${notice}`, { system: true, notice, handle: "system" }), about()).notice);
check("a warning is amber, being put out red, the rest plain", notices.join() === "warn,out,out,plain" && line(said("own", { system: true }), about()).notice === "plain", notices);
const rows = chatRows([line(said("1"), about()), line(said("2"), about()), line(said("3", { system: true, notice: "warn" }), about()), line(said("4"), about())], AT);
check("what one person wrote stands together, and a line of the room's own between", rows.flatMap((r) => (r.kind === "line" ? [`${r.first}${r.last}`] : [])).join() === "truefalse,falsetrue,truetrue,truetrue", rows);

// What was given.
const m = said("g");
const given = (hearts: Given["hearts"], reactions: Given["reactions"] = {}) => about({ given: { hearts, reactions } });
const some = lineMaker("me", (id) => (id === "g" ? [{ emoji: HEART, count: 2 }, { emoji: "🔥", count: 1 }] : []));
check("what others gave", some(m, about()).reactions?.map((r) => `${r.emoji}${r.count}${r.mine}`).join() === `${HEART}2false,🔥1false`);
check("... and the reader's own on top", some(m, given({ g: 1 }, { g: { "👏": 1 } })).reactions?.map((r) => `${r.emoji}${r.count}${r.mine}`).join() === `${HEART}3true,🔥1false,👏1true`);
check("nothing given: nothing under it", line(m, about()).reactions?.length === 0);

// The same line while nothing changes.
const g1 = given({ g: 1 });
check("nothing new: the same line", line(m, about()) === line(m, about()) && some(m, g1) === some(m, given({ g: 1, other: 1 }, { other: { "🔥": 1 } })));
check("a heart, a reason, another message: a new one", line(m, about()) !== line(m, g1) && line(m, about()) !== line(m, about({ why: { g: "x" } })) && line(m, about()) !== line({ ...m, pinned: true }, about()));

// What is pinned.
const pins = pinnedIn([said("p1", { pinned: true, ts: AT + 5 }), said("p2", { pinned: true }), said("p3"), said("p4", { pinned: true, status: "pending" })], { p2: AT + 9 });
check("the last one pinned first, and only what is there", pins.map((p) => p.m.id).join() === "p2,p1", pins);

console.log(`${passed} ok, ${failed} failed`);
if (failed > 0) process.exit(1);
