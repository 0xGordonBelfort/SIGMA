// npx tsx --tsconfig tsconfig.json src/components/liveroom/phone/real/room.check.ts
// A real room's people on its page: who is on stage, who asks, who is muted and who is counted,
// from what its server says, what its sound says and what the reader has just done.

import type { Linked } from "../roomDesk";
import { deskOf, isRefusal, keptOf, linkedOf, readRoom, shutBy, type Facts, type RoomAnswer } from "./room";

let bad = 0;
function check(name: string, ok: boolean, got?: unknown): void {
  if (!ok) bad += 1;
  console.log(`${ok ? "ok  " : "FAIL"} ${name}${ok ? "" : `  got: ${JSON.stringify(got)}`}`);
}

const row = (id: string) => ({ id, username: `${id}_name`, displayName: null, avatarUrl: `${id}.png`, bannerUrl: `${id}-wide.png` });
const up = (id: string) => ({ userId: id, user: row(id) });
const asks = (id: string, n: number, more: object = {}) => ({ id: `${id}${n}`, userId: id, createdAt: new Date(1_000 * n).toISOString(), user: row(id), ...more });
const answer = (stream: RoomAnswer["stream"] = {}): RoomAnswer => ({ stream: { title: "Tuesday", status: "LIVE", creatorId: "ana", creator: row("ana"), hosts: [up("ana"), up("ben")], speakRequests: [], ...stream } });
const inside = (...ids: string[]) => ids.map((id) => ({ userId: id, username: `${id}_name`, displayName: null, avatarUrl: null, isCreator: id === "ana" }));

// ── What its server says ──
check("no answer: no room", readRoom({}) === null);
const read = readRoom(answer({ speakRequests: [asks("eve", 1), asks("eve", 3), asks("ben", 2), asks("fay", 2, { status: "DECLINED" })] }));
check("the host is not on stage twice", read?.stage.map((p) => p.id).join() === "ben", read?.stage);
check("one person asks once, their newest question first", read?.asking.length === 1 && read.asking[0].ids.join() === "eve3,eve1", read?.asking);
check("a picture of the room's own is its graphic", readRoom(answer({ backgroundUrl: "sunset.png" }))?.graphic === "sunset.png");
check("the host's picture or banner is none", readRoom(answer({ backgroundUrl: "ana.png" }))?.graphic === null && readRoom(answer({ backgroundUrl: "ana-wide.png" }))?.graphic === null);
check("over once it has ended", readRoom(answer({ status: "ENDED" }))?.over === true && read?.over === false);

// ── What is up in it ──
const up2 = (pinnedState: unknown) => readRoom(answer({ pinnedState }));
const GOAT = { ticker: "GOAT", name: "Goatseus", address: "0xAbC", chain: "robinhood", imageUrl: "https://goat.png", launch: false, priceUsd: 0.5, change24h: 4, marketCapUsd: 5e8, athUsd: null };
const goat = up2({ tradeToken: GOAT })?.chart;
check("a token its host linked", goat?.address === "0xAbC" && goat.chain === "robinhood" && !goat.launch && goat.marketCapUsd === 5e8, goat);
const tagged = up2({ tradeToken: { ticker: "SPACE", name: "Space", address: "7xsigma", priceUsd: 0, change24h: 0, marketCapUsd: 0, athUsd: 0 } })?.chart;
check("a room started from a coin's page has that coin's chart", tagged?.chain === "solana" && tagged.launch && tagged.address === "7xsigma", tagged);
check("nothing linked, and nothing that is no chart", [null, {}, { tradeToken: null }, { tradeToken: { ticker: "GOAT", address: "" } }, { tradeToken: { address: "0x1" } }].every((s) => up2(s)?.chart === null));
const odd = up2({ tradeToken: { ...GOAT, priceUsd: "9", imageUrl: "javascript:x", chain: 7 } })?.chart;
check("a figure, a picture or a network that is none is left out", odd?.priceUsd === 0 && odd.imageUrl === null && odd.chain === "solana", odd);
check("its pins in their order, and nothing that is no pin", up2({ pinnedPosts: [{ postId: "b", by: "ana", at: 2 }, { postId: "a", by: "ben", at: 1 }, { postId: 3, by: "ben" }, null, "x"] })?.pinned.join() === "b,a" && up2(null)?.pinned.length === 0);
const perp: Linked = { ticker: "HYPE", imageUrl: null, token: null, page: { coin: "HYPE" } };
const there = (l: Linked) => up2(JSON.parse(JSON.stringify({ tradeToken: { ...keptOf(l), athUsd: null } })))?.chart;
const perpBack = there(perp);
check("a perp goes there and back, with no address", keptOf(perp).address === "" && !!perpBack && JSON.stringify(linkedOf(perpBack)) === JSON.stringify(perp), perpBack);
const pick = { ticker: "GOAT", imageUrl: null, token: { chain: "solana", address: "So1" }, page: { launch: { name: "Goatseus", priceUsd: Number.NaN, change24h: 4, marketCapUsd: 5e8 }, opts: { aggregated: true } } } as unknown as Linked;
const pickBack = there(pick);
check("so does a token, an outside one as such", pickBack?.launch === false && pickBack.name === "Goatseus" && pickBack.priceUsd === 0 && linkedOf(pickBack).token?.address === "So1", pickBack);
check("a launch of Sigma's as such", there({ ...pick, page: { ...pick.page, opts: {} } } as Linked)?.launch === true);

// ── Its people ──
const facts = (more: Partial<Facts> = {}): Facts => ({
  me: { id: "max", username: "max", displayName: "Max", avatarUrl: null },
  known: null,
  asHost: false,
  room: read,
  muted: new Set(),
  here: null,
  onAir: new Set(),
  mic: false,
  hand: false,
  thoughts: new Map(),
  others: 41,
  marksOf: () => [],
  ...more,
});
const names = (seats: readonly { id: string; role: string }[]) => seats.map((s) => `${s.id}:${s.role}`).join(" ");

const before = deskOf(facts());
check("a listener sees the stage and a number", names(before.seats) === "ana:host ben:cohost" && before.more === 40 && before.you.role === "listener", [names(before.seats), before.more]);
check("nobody who asks is shown to a listener from outside the sound", !before.seats.some((s) => s.id === "eve"));
const heard = deskOf(facts({ here: inside("ana", "ben", "eve", "gus"), onAir: new Set(["ana"]) }));
check("connected, everybody has a name and nobody is a number", names(heard.seats) === "ana:host ben:cohost eve:listener gus:listener" && heard.more === 0, names(heard.seats));
check("who speaks and who doesn't", heard.seats[0].live && !heard.seats[1].live && heard.seats[1].muted === false, heard.seats);
check("the one who asks has a hand up", heard.seats.find((s) => s.id === "eve")?.hand === true && heard.seats.find((s) => s.id === "gus")?.hand === false);
check("the reader is not among the others", !deskOf(facts({ here: inside("max", "ana") })).seats.some((s) => s.id === "max"));

const ana = { id: "ana", username: "ana_name", displayName: null, avatarUrl: null };
const hosting = deskOf(facts({ me: ana, asHost: true, here: inside("ben") }));
check("the host sees who asks from outside its sound", names(hosting.seats) === "ben:cohost eve:listener" && hosting.you.role === "host", names(hosting.seats));
check("a host without an answer yet is a host", deskOf(facts({ me: ana, asHost: true, room: null })).you.role === "host");
check("somebody else's room is not the reader's, whatever its door said", deskOf(facts({ asHost: true })).you.role === "listener");

// ── Muted, and what has just been done ──
const quiet = deskOf(facts({ me: ana, here: inside("ben"), muted: new Set(["ben"]), onAir: new Set(["ben"]) }));
check("somebody muted is not heard, and everybody is", quiet.seats[0].muted === true && !quiet.seats[0].live && quiet.hushed?.join() === "ben", quiet);
const back = deskOf(facts({ me: ana, here: inside("ben"), muted: new Set(["ben"]), thoughts: new Map([["ben", { muted: false }]]) }));
check("given their voice back, at once", back.seats[0].muted === false && back.hushed === null, back);
const down = deskOf(facts({ me: ana, here: inside("ben", "eve"), thoughts: new Map([["ben", { down: true }], ["eve", { answered: true }]]) }));
check("off the stage they listen, and a question with its answer is no hand", names(down.seats) === "ben:listener eve:listener" && !down.seats[1].hand, down.seats);
check("out of the room they are nowhere", !deskOf(facts({ me: ana, here: inside("ben", "eve"), thoughts: new Map([["eve", { out: true }]]) })).seats.some((s) => s.id === "eve"));
const ben = { id: "ben", username: "ben_name", displayName: null, avatarUrl: null };
const mine = deskOf(facts({ me: ben, mic: true, muted: new Set(["ben"]) }));
check("the reader, muted by the host, is off the air", mine.you.role === "cohost" && mine.you.muted === true && !mine.you.live, mine.you);
check("a hand up on stage is down", deskOf(facts({ me: ben, hand: true })).you.hand === false && deskOf(facts({ hand: true })).you.hand === true);

// ── At its door ──
check("subscribers only", shutBy("SUBSCRIBER_ONLY", "ana", false)?.act === "Subscribe");
check("one by one, before and after asking", shutBy("ACCESS_REQUEST_REQUIRED", "ana", false)?.act === "Ask to come in" && shutBy("ACCESS_REQUEST_REQUIRED", "ana", true)?.act === "Take it back");
check("no act for a coin they don't hold", shutBy("TOKEN_GATE_FAILED", "ana", false)?.act === undefined);
check("a line that dropped shuts nobody out", shutBy("RATE_LIMITED", "ana", false) === null && !isRefusal("RATE_LIMITED") && !isRefusal(null) && isRefusal("BANNED"));

console.log(bad ? `\n${bad} failed` : "\nall passed");
if (bad) process.exit(1);
