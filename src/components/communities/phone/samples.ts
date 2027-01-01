// A practice run's own community and what is said in it (development only): /c/practice?practice=1,
// and with &as=… how it stands to the reader. Loaded only then (the page, and Room).

import { madeRoom } from "@/components/frats/phone/madeRoom";
import { ROOM_BANNED, ROOM_FETCH_RETRY, ROOM_GATE_NOT_MET, type RoomFetchDetail, type ServerRoomMessage } from "@/lib/chat/serverSync";
import { demoFairLaunches, demoMintForTicker } from "@/lib/launchpad/demoLaunches";
import { PERSONAS } from "@/lib/mock-content";
import { noticeBody } from "@/lib/rooms/moderation";
import type { Me, RoomOf } from "./rules";
import type { Made } from "./useCommunityChat";

const TICKER = "CHILLGUY";
const HOUR = 60;
const DAY = 24 * HOUR;
const PAUSE_MS = 350;

/** How it stands to them. Anything else is a visitor who may read it and has not joined. */
const INSIDE = ["member", "owner", "empty", "airdrop", "live", "claim", "waiting", "lost", "long", "far"];

export function practiceCommunity(me: Me | null, as: string): RoomOf {
  const coin = demoFairLaunches(true).find((l) => l.ticker === TICKER);
  const maya = PERSONAS[0];
  const long = as === "long";
  const ticker = long ? "CHILLGUYFOREVER" : TICKER;
  const mint = demoMintForTicker(TICKER);
  return {
    mint,
    name: long ? "Just a chill guy who never once sold the bottom" : (coin?.name ?? "Just a chill guy"),
    ticker,
    imageUrl: long ? null : (coin?.logoUrl ?? coin?.imageUrl ?? null),
    gateMint: mint,
    minHoldRaw: as === "locked" ? "1000000000" : "0",
    gated: as !== "far",
    chatEnabled: as !== "nochat",
    memberCount: as === "far" ? null : long ? 128_400 : 1_247,
    joined: INSIDE.includes(as),
    creator: as === "owner" && me ? { handle: me.username, avatarUrl: me.avatarUrl, isReal: true } : { handle: maya.username, avatarUrl: maya.avatarUrl, isReal: true },
    creatorLive: as === "live" || long,
    creatorStreamId: null,
    creatorStreamTitle: null,
    creatorStreamHost: null,
    airdrop: as === "airdrop" || long ? { tag: "chill", closesAt: new Date(Date.now() + (DAY + 17 * HOUR) * 60_000).toISOString(), trades: true } : undefined,
    claim: as === "claim" ? { ticker, mint, label: "#chill", curated: true } : undefined,
    there: true,
    sample: as,
  };
}

interface Said {
  /** Its place among the people of it, the creator first. Absent: the reader. */
  by?: number;
  /** In minutes. */
  ago: number;
  body?: string;
  image?: string;
  pinned?: boolean;
  /** Which one it answers, by its place in the list. */
  to?: number;
  reactions?: readonly (readonly [emoji: string, count: number])[];
  warn?: number;
}

const TALK: readonly Said[] = [
  { by: 0, ago: 2 * DAY + 200, body: "Welcome in. Charts, memes and no financial advice, in that order", pinned: true, reactions: [["🔥", 12], ["❤️", 5]] },
  { by: 2, ago: 2 * DAY + 190, body: "order understood" },
  { by: 3, ago: 2 * DAY + 60, body: "who drew the new banner? it is perfect" },
  { by: 0, ago: 2 * DAY + 52, body: "a holder did, in twenty minutes", to: 2 },
  { by: 4, ago: DAY + 4 * HOUR, body: "418M and nobody is even excited, that is how you know" },
  { by: 1, ago: DAY + 4 * HOUR - 2, body: "I am extremely excited. I just type like this", reactions: [["😂", 9]] },
  { by: 5, ago: DAY + 2 * HOUR, body: "send me your bag and I double it" },
  { warn: 5, ago: DAY + 2 * HOUR - 3 },
  { by: 2, ago: 9 * HOUR, body: "volume came back overnight" },
  { by: 2, ago: 9 * HOUR - 1, image: "/tour/live-room.webp", body: "from yesterday's room, if you missed it" },
  { by: 0, ago: 3 * HOUR, body: "Next live room is tonight at 9. Bring questions, I will bring answers to some of them", pinned: true, reactions: [["👏", 4]] },
  { by: 3, ago: 64, body: "setting an alarm" },
  { by: 1, ago: 12, body: "it is testing 430 again" },
  { by: 1, ago: 11, body: "eyes on the 4h" },
];
const OWN: readonly Said[] = [
  { ago: 9, body: "added a little here" },
  { by: 2, ago: 8, body: "same", to: 14 },
];

/** What the reader wrote stands in it where they are in it. */
function practiceTalk(of: RoomOf, me: Me, now: number): { said: ServerRoomMessage[]; reactions: Record<string, { emoji: string; count: number }[]> } {
  const owner = of.creator.handle === me.username;
  const people = PERSONAS.slice(0, 6);
  const person = (i: number) => (i === 0 && owner ? null : people[i]);
  const idOf = (i: number) => `made-${i}`;
  const reactions: Record<string, { emoji: string; count: number }[]> = {};
  const said = [...TALK, ...(of.joined ? OWN : [])].map(({ by, ago, body = "", image, pinned, to, reactions: given, warn }, i): ServerRoomMessage => {
    const who = by === undefined ? (warn === undefined ? null : person(0)) : person(by);
    const warned = warn === undefined ? null : people[warn];
    const at = new Date(now - ago * 60_000).toISOString();
    if (given) reactions[idOf(i)] = given.map(([emoji, count]) => ({ emoji, count }));
    return {
      id: idOf(i),
      body: warned ? noticeBody("warn", warned.username) : body,
      imageUrl: image ?? null,
      deleted: false,
      replyToId: to === undefined ? null : idOf(to),
      pinnedAt: pinned ? at : null,
      createdAt: at,
      sender: who ? { id: who.id, handle: who.username, displayName: who.displayName, avatarUrl: who.avatarUrl } : { id: me.id, handle: me.username, displayName: me.displayName?.trim() || me.username, avatarUrl: me.avatarUrl },
      kind: warned ? "warn" : null,
      target: warned ? { id: warned.id, handle: warned.username } : null,
    };
  });
  return { said, reactions };
}

/** How it answers, where it has nothing to read out. */
const ANSWERS: Readonly<Record<string, (() => Promise<RoomFetchDetail>) | undefined>> = {
  locked: async () => ROOM_GATE_NOT_MET,
  banned: async () => ROOM_BANNED,
  lost: async () => ROOM_FETCH_RETRY,
  waiting: () => new Promise(() => {}),
};

export async function practiceRoom(of: RoomOf, me: Me): ReturnType<Made> {
  const { said, reactions } = practiceTalk(of, me, Date.now());
  const owner = of.creator.isReal && of.creator.handle === me.username;
  const room = madeRoom({ me, founder: owner ? me.id : PERSONAS[0].id, first: of.sample === "empty" ? [] : said, pause: PAUSE_MS });
  const read = ANSWERS[of.sample ?? ""];
  return { wire: read ? { ...room, read } : room, others: (id) => reactions[id] ?? [] };
}
