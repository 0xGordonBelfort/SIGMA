// The phone's frat room against a made-up server (madeRoom.ts): what shows while it is read, what
// becomes of a message, who is let in, and what the founder does to others.
// Run: npx tsx --tsconfig tsconfig.json src/components/frats/phone/talk.check.ts

import { ROOM_BANNED, ROOM_FETCH_RETRY, ROOM_MEMBERS_ONLY, ROOM_NO_ACCESS, type RoomFetchDetail, type RoomSendOutcome, type ServerRoomMessage } from "@/lib/chat/serverSync";
import { madeRoom, type Made } from "./madeRoom";
import { openTalk, READING, type Talk, type TalkState, type Wire } from "./talk";

let passed = 0;
let failed = 0;
function check(name: string, ok: boolean, said?: unknown) {
  if (ok) passed += 1;
  else failed += 1;
  console.log(`${ok ? "ok  " : "FAIL"} ${name}${ok ? "" : `: ${JSON.stringify(said)}`}`);
}
const nap = (ms: number) => new Promise((done) => setTimeout(done, ms));
async function until(name: string, is: () => boolean, said?: () => unknown) {
  for (let i = 0; i < 300 && !is(); i++) await nap(3);
  check(name, is(), said?.());
}

const ME = { id: "u_me", username: "me", displayName: "Me", avatarUrl: null };
const KIRA = { id: "u_kira", handle: "kira", displayName: "Kira", avatarUrl: null };
const SATS = { id: "u_sats", handle: "sats", displayName: "Sats", avatarUrl: null };
const START = Date.now() - 86_400_000;
let made = 0;
const line = (by: typeof KIRA, body: string, over: Partial<ServerRoomMessage> = {}): ServerRoomMessage => {
  made += 1;
  return { id: `m${made}`, body, imageUrl: null, deleted: false, replyToId: null, pinnedAt: null, createdAt: new Date(START + made * 1000).toISOString(), sender: by, kind: null, target: null, clientId: null, ...over };
};

interface Open {
  talk: Talk;
  room: Made;
  now: () => TalkState;
  words: () => string[];
  gone: string[];
  /** What it answers in the room's place, one answer each. */
  next: { read: RoomFetchDetail[]; send: RoomSendOutcome[] };
  reads: (string | null | undefined)[];
  sent: { body: string; clientId?: string | null; replyToId?: string | null }[];
}
function enter(first: ServerRoomMessage[], founder = ME.id, over: { seen?: () => boolean; refuses?: () => string | null; answers?: RoomFetchDetail[] } = {}): Open {
  const room = madeRoom({ me: ME, founder, first, pause: 2, refuses: over.refuses });
  const next: Open["next"] = { read: [...(over.answers ?? [])], send: [] };
  const reads: Open["reads"] = [];
  const sent: Open["sent"] = [];
  const gone: string[] = [];
  let state = READING;
  const wire: Wire = {
    ...room,
    read: async (key, after, inclusive) => {
      reads.push(after);
      return next.read.length > 0 ? (next.read.shift() as RoomFetchDetail) : room.read(key, after, inclusive);
    },
    send: async (key, m) => {
      sent.push(m);
      return next.send.shift() ?? room.send(key, m);
    },
  };
  const talk = openTalk({ roomKey: "sq-x", me: ME, wire, pace: { open: 15, soon: 6, out: 15 }, seen: over.seen ?? (() => true), onChange: (s) => (state = s), onGone: (who) => gone.push(who.handle) });
  return { talk, room, now: () => state, words: () => state.rows.map((r) => r.text), gone, next, reads, sent };
}

async function main() {
  // ── reading ──
  {
    const r = enter([line(KIRA, "gm"), line(SATS, "gm back", { pinnedAt: new Date(START).toISOString() })]);
    await until("it opens with what was said, oldest first", () => r.now().standing === "here" && r.words().join() === "gm,gm back", r.now);
    check("whoever founded it moderates, and a pin has its time", r.now().admin && r.now().rows[1].pinned === true && r.now().pinnedAt[r.now().rows[1].id] === START);
    r.room.hear(line(KIRA, "look at this"));
    await until("what somebody says comes by itself", () => r.words().join() === "gm,gm back,look at this", r.words);
    check("it asks for what is new only", r.reads.some((a) => a != null) && r.reads[0] == null, r.reads);
    const id = r.now().rows[0].id;
    await r.room.moderate("sq-x", id, "delete");
    await until("what was taken down elsewhere leaves by itself", () => r.words().join() === "gm back,look at this", r.words);
    await r.room.moderate("sq-x", r.now().rows[1].id, "pin");
    await until("what was pinned elsewhere is pinned here", () => r.now().rows[1]?.pinned === true, r.now);
    const asked = r.reads.length;
    r.talk.close();
    await nap(50);
    check("a room that was left is not asked any more", r.reads.length <= asked + 1, [asked, r.reads.length]);
  }
  {
    const r = enter([line(KIRA, "gm")], KIRA.id, { answers: [ROOM_FETCH_RETRY] });
    await nap(4);
    check("one lost answer is not told", r.now().standing === "reading");
    await until("... and it asks again", () => r.now().standing === "here", r.now);
    check("a member does not moderate", !r.now().admin);
    r.talk.close();
  }
  {
    const r = enter([line(KIRA, "gm")], ME.id, { answers: [ROOM_FETCH_RETRY, ROOM_FETCH_RETRY, ROOM_FETCH_RETRY] });
    await until("two lost answers are told", () => r.now().standing === "lost", r.now);
    await until("... and it opens by itself once one comes", () => r.now().standing === "here" && r.words().join() === "gm", r.now);
    r.next.read.push(ROOM_FETCH_RETRY, ROOM_NO_ACCESS, null);
    await nap(80);
    check("a lost answer takes nothing off an open room", r.now().standing === "here" && r.words().join() === "gm", r.now());
    r.talk.close();
  }
  {
    let seen = false;
    const r = enter([line(KIRA, "gm")], ME.id, { seen: () => seen });
    await nap(40);
    check("nobody looks at it: nothing is asked", r.reads.length === 0, r.reads);
    seen = true;
    r.talk.wake();
    await until("looked at, it is read at once", () => r.now().standing === "here", r.now);
    r.talk.close();
  }

  // ── who is let in ──
  {
    const r = enter([line(KIRA, "gm")], KIRA.id, { answers: [ROOM_MEMBERS_ONLY] });
    await until("somebody who is not in the frat stands outside", () => r.now().standing === "outside", r.now);
    check("... and nothing is shown to them", r.now().rows.length === 0);
    await until("taken in, it opens without a reload", () => r.now().standing === "here" && r.words().join() === "gm", r.now);
    check("nobody was told to have left", r.gone.length === 0, r.gone);
    r.talk.close();
  }
  {
    const r = enter([line(KIRA, "gm")], KIRA.id);
    await until("open", () => r.now().standing === "here");
    r.next.read.push(ROOM_MEMBERS_ONLY);
    await until("put out of the frat, the room closes", () => r.now().standing === "removed" && r.now().rows.length === 0, r.now);
    const asked = r.reads.length;
    await nap(60);
    check("... for good, and the frat hears of it", r.reads.length === asked && r.gone.join() === "me", [asked, r.reads.length, r.gone]);
    r.talk.close();
  }
  {
    const r = enter([line(KIRA, "gm")], KIRA.id);
    await until("open", () => r.now().standing === "here");
    r.next.read.push(ROOM_BANNED, ROOM_BANNED, ROOM_MEMBERS_ONLY);
    await until("banned", () => r.now().standing === "banned" && r.now().rows.length === 0, r.now);
    await until("the ban is lifted: they are still not in the frat", () => r.now().standing === "removed", r.now);
    r.talk.close();
  }
  for (const [said, standing] of [[ROOM_NO_ACCESS, "signed-out"], [null, "none"], [ROOM_BANNED, "banned"]] as const) {
    const r = enter([], KIRA.id, { answers: [said, said, said, said] });
    await until(`a first answer of ${said ?? "404"}: ${standing}`, () => r.now().standing === standing, r.now);
    r.talk.close();
  }

  // ── a message of the reader's own ──
  {
    const r = enter([line(KIRA, "gm")]);
    r.talk.send("before it was open", null, null);
    check("written before the room answered, it waits in sight", r.now().rows.length === 1 && r.now().rows[0].status === "pending", r.now());
    await until("... and goes out once it is", () => r.words().join() === "gm,before it was open" && r.now().rows[1].status === undefined, r.now);
    const gm = r.now().rows[0];
    r.talk.send("an answer", null, gm);
    const key = r.now().rows[2].clientId;
    check("it is there at once, with what it answers", r.now().rows[2].status === "pending" && r.now().rows[2].replyTo?.text === "gm");
    await until("sent, it is the server's own", () => r.now().rows[2].status === undefined && r.now().rows[2].id.startsWith("made-"), r.now);
    check("... and the same one on the screen", r.now().rows.length === 3 && r.now().rows[2].clientId === key && r.sent[1].replyToId === gm.id);
    r.talk.send("one", null, null);
    r.talk.send("two", "https://x/y.gif", r.now().rows[3]);
    await until("two at once go out in their order", () => r.room.said().slice(-2).map((m) => m.body).join() === "one,two" && r.now().rows.every((x) => x.status === undefined), r.now);
    const [one, two] = r.room.said().slice(-2);
    check("an answer to a message that was still on its way finds it", two.replyToId === one.id && two.imageUrl === "https://x/y.gif", two);
    r.talk.close();
  }
  {
    const r = enter([line(KIRA, "gm")]);
    await until("open", () => r.now().standing === "here");
    r.next.send.push({ kind: "refused", status: 429, error: "RATE_LIMITED" });
    r.talk.send("too fast", null, null);
    await until("refused, it says so and why", () => r.now().rows[1]?.status === "failed" && /Too many/.test(r.now().why[r.now().rows[1].id] ?? ""), r.now);
    r.talk.again(r.now().rows[1].id);
    await until("once more, and it is sent", () => r.now().rows[1]?.status === undefined && r.words().join() === "gm,too fast", r.now);
    check("... under the same key", r.sent[0].clientId === r.sent[1].clientId && Object.keys(r.now().why).length === 0, r.now().why);
    r.next.send.push({ kind: "no-answer" });
    r.talk.send("lost", null, null);
    await until("no answer: not confirmed", () => r.now().rows[2]?.status === "unknown", r.now);
    r.talk.drop(r.now().rows[2].id);
    check("discarded, it is away", r.words().join() === "gm,too fast", r.words());
    r.talk.close();
  }
  {
    const r = enter([line(KIRA, "gm")]);
    await until("open", () => r.now().standing === "here");
    // It was written, and its answer was lost on the way back.
    r.next.send.push({ kind: "no-answer" });
    r.talk.send("did it go", null, null);
    await nap(1);
    await r.room.send("sq-x", { body: "did it go", clientId: r.sent[0].clientId });
    await until("found among the next messages, it was sent after all", () => r.now().rows.length === 2 && r.now().rows[1].status === undefined, r.now);
    await nap(40);
    check("... and stands there once", r.words().join() === "gm,did it go", r.words());
    r.talk.close();
  }
  {
    const r = enter([line(KIRA, "gm")]);
    await until("open", () => r.now().standing === "here");
    r.talk.send("one more", null, null);
    r.talk.send("and this", null, null);
    r.talk.close();
    await until("what was written goes out though the room was left", () => r.room.said().map((m) => m.body).join() === "gm,one more,and this", () => r.room.said());
  }
  for (const [error, standing] of [["BANNED", "banned"], ["MEMBERS_ONLY", "removed"]] as const) {
    const r = enter([line(KIRA, "gm")], KIRA.id);
    await until("open", () => r.now().standing === "here");
    r.next.read.push(...Array<RoomFetchDetail>(30).fill(error === "BANNED" ? ROOM_BANNED : ROOM_MEMBERS_ONLY));
    r.next.send.push({ kind: "refused", status: 403, error });
    r.talk.send("hello?", null, null);
    await until(`a message refused with ${error} closes the room`, () => r.now().standing === standing && r.gone.includes("me"), r.now);
    r.talk.close();
  }

  // ── what the founder does ──
  {
    const r = enter([line(SATS, "old one"), line(KIRA, "gm"), line(SATS, "spam"), line(KIRA, "stop it")]);
    await until("open", () => r.now().standing === "here");
    const by = (words: string) => r.now().rows.find((x) => x.text === words)?.id ?? "";
    check("pinned", (await r.talk.moderate(by("gm"), "pin")) === null && r.now().rows.find((x) => x.text === "gm")?.pinned === true && r.now().pinnedAt[by("gm")] > 0);
    check("... and unpinned", (await r.talk.moderate(by("gm"), "unpin")) === null && !r.now().rows.find((x) => x.text === "gm")?.pinned && r.now().pinnedAt[by("gm")] === undefined);
    check("warned: the room says so, and they stay", (await r.talk.moderate(by("spam"), "warn")) === null && r.now().rows.at(-1)?.notice === "warn" && r.gone.length === 0 && r.words().includes("spam"), r.now());
    check("banned: what they said goes, and so do they", (await r.talk.moderate(by("spam"), "ban")) === null && !r.words().includes("spam") && !r.words().includes("old one") && r.gone.join() === "sats" && r.now().rows.at(-1)?.notice === "ban", r.now());
    const bans = await r.talk.bans();
    check("they stand on the list of the banned", bans?.length === 1 && bans[0].handle === "sats", bans);
    check("unbanned", (await r.talk.unban({ userId: SATS.id, handle: "sats" })) === null && (await r.talk.bans())?.length === 0);
    await until("... and what they had said is back, in its place", () => r.words().slice(0, 4).join() === "old one,gm,spam,stop it", r.words);
    check("a ban that was lifted elsewhere is no error", (await r.talk.unban({ userId: SATS.id, handle: "sats" })) === null);
    check("deleted", (await r.talk.moderate(by("stop it"), "delete")) === null && !r.words().includes("stop it"));
    await nap(90);
    check("nothing that was deleted comes back", !r.words().includes("stop it") && r.words().filter((w) => w === "gm").length === 1, r.words());
    r.talk.announce("You linked $T to the frat");
    check("a line of the room's own", r.now().rows.at(-1)?.system === true && r.words().at(-1) === "You linked $T to the frat");
    r.talk.close();
  }
  {
    const r = enter([line(KIRA, "gm")], ME.id, { refuses: () => "NEED_TWO_MEMBERS" });
    await until("open", () => r.now().standing === "here");
    const no = await r.talk.moderate(r.now().rows[0].id, "kick");
    check("three are left: nobody is put out, and it says why", /at least 3 people, so @kira stays/.test(no ?? "") && r.gone.length === 0 && r.words().join() === "gm", no);
    r.talk.close();
  }
  {
    const r = enter([line(KIRA, "gm")], KIRA.id);
    await until("open", () => r.now().standing === "here");
    check("a member is refused what is the founder's", (await r.talk.moderate(r.now().rows[0].id, "delete")) === "Only the founder can do that." && (await r.talk.bans()) === null && r.words().join() === "gm");
    r.talk.close();
  }

  // ── a ban that was lifted while the room is long ──
  {
    const many = [line(SATS, "the first"), ...Array.from({ length: 260 }, (_, i) => line(KIRA, `k${i}`))];
    const r = enter(many);
    await until("open", () => r.now().standing === "here" && r.now().rows.length === 100);
    r.room.hear(line(SATS, "hi"));
    await until("they say something", () => r.words().at(-1) === "hi", r.words);
    await r.talk.moderate(r.now().rows.at(-1)?.id ?? "", "ban");
    for (let i = 0; i < 230; i++) r.room.hear(line(KIRA, `later ${i}`));
    await until("much is said after it", () => r.words().includes("later 229"), () => r.words().length);
    await r.talk.unban({ userId: SATS.id, handle: "sats" });
    await until("what they said further up is found too", () => r.words().includes("hi"), () => r.words().length);
    r.talk.close();
  }

  console.log(`\n${passed} ok, ${failed} failed`);
  process.exit(failed > 0 ? 1 : 0);
}
void main();
