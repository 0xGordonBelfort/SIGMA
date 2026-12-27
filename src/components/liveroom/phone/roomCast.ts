// Who is in a sample room: its host, the people on stage with them and those who
// listen, all of them the app's own sample people (lib/mock-content). Nobody is in
// two of the rooms at once.

import { FAKE_SIGMA_LAUNCHES } from "@/components/launchpad/fakeLaunches";
import type { UserBadge } from "@/components/org/BadgeIcon";
import { EXTRA_AUDIENCE, PERSONAS } from "@/lib/mock-content";
import type { FollowedRoom } from "@/lib/streams/followedRooms";
import { MATRIX, MAXX, delta, marksOf } from "./marks";
import { MAXX_AI, type Desk, type Linked, type Seat, type SeatRole, type StageLine } from "./roomDesk";

interface Cast {
  cohosts: readonly string[];
  speakers: readonly string[];
  /** Whose microphone is on, the host's always. */
  live: readonly string[];
  /** Who has not turned their camera on. The host and the co-hosts are on the video. */
  dark: readonly string[];
  hands: readonly string[];
}

const CASTS: Readonly<Record<string, Cast>> = {
  __fake_alpha_chat__: {
    cohosts: ["leofounder", "ariascout", "ronanmint"],
    speakers: ["ashbuilds", "miradev", "echofm", "kyokineticx"],
    live: ["leofounder", "miradev"],
    dark: ["ariascout"],
    hands: ["nightcap"],
  },
  __fake_camera_on__: { cohosts: ["tobimakes"], speakers: ["zaramints", "amaribuilds"], live: ["tobimakes"], dark: [], hands: ["orinwrites"] },
};
const ALONE: Cast = { cohosts: [], speakers: [], live: [], dark: [], hands: [] };

/** The coin its host linked: the Chart tab's. */
const LINKED: Readonly<Record<string, string>> = { __fake_alpha_chat__: "WIF", __fake_music_vibes__: "GOAT", __fake_camera_on__: "BONK" };
function linkedIn(room: { id: string }): Linked | null {
  const launch = FAKE_SIGMA_LAUNCHES.find((l) => l.ticker === (LINKED[room.id] ?? "WIF"));
  if (!launch) return null;
  return { ticker: launch.ticker, imageUrl: launch.imageUrl, token: { chain: launch.chain ?? "solana", address: launch.mint }, page: { launch } };
}

/** Listeners shown by name; the rest are counted. */
const NAMED = 14;

const PEOPLE = new Map([...PERSONAS, ...EXTRA_AUDIENCE].map((p) => [p.username, p] as const));

/** Whom the plans gave more than their old marks say, so that each of the three is to
 *  be seen on a stage. Everybody else wears what theirs become (marks.ts). */
const WEARS: Readonly<Record<string, UserBadge[]>> = {
  junodelta: [MAXX, delta("delta-labs", "Delta Labs")],
  ariascout: [MATRIX],
  ashbuilds: [MATRIX, delta("delta-labs", "Delta Labs")],
  echofm: [MAXX, delta("pump-collective", "Pump Collective")],
};
export const marksFor = (username: string): UserBadge[] => WEARS[username] ?? marksOf(PEOPLE.get(username)?.badges ?? []);
export const pictureOf = (username: string): string | null => PEOPLE.get(username)?.avatarUrl ?? null;

/** Where MAXX AI is on stage, and what was said to it there before the reader came: the
 *  desktop's own lines (chat/ChatDrawer), by those who are on this stage. */
const STAGES: Readonly<Record<string, readonly Omit<StageLine, "id">[]>> = {
  __fake_alpha_chat__: [
    { who: "leofounder", words: "Max, summarize the last 5 min for anyone just joining?", quiet: false },
    { who: MAXX_AI, words: "On it. The host walked through the buyback design, MC crossed $2M, and two co-hosts joined to talk liquidity. Ask me to go deeper on any of it.", quiet: false },
    { who: "ariascout", words: "psst, keep the next drop quiet until we're ready to announce", quiet: true },
  ],
};

/** What it says in a sample room when the reader asks it something. */
const ANSWERS = [
  "Most of the chat is on the buyback and the WIF chart. Three people asked when the next one is.",
  "Short version for the room: the buyback design is out, and liquidity is next.",
  "On it. I'm following the room and the chat, and I'll flag what you should answer.",
] as const;
let asked = 0;
export const sampleAnswer = (): string => ANSWERS[asked++ % ANSWERS.length];

const FOLLOW_YOU: ReadonlySet<string> = new Set(["leofounder", "ashbuilds", "miradev", "nightcap", "tobimakes", "wrenwrites"]);

/** The room's host first, then its co-hosts, its speakers and its listeners. `more` is
 *  everybody else in it. In a room of the reader's own the host is not among them:
 *  that is the reader (roomDesk everybody). */
function castOf(room: FollowedRoom, mine: boolean): { seats: Seat[]; more: number } {
  const cast = CASTS[room.id] ?? ALONE;
  const seat = (username: string, role: SeatRole): Seat[] => {
    const p = PEOPLE.get(username);
    if (!p) return [];
    return [
      {
        id: p.id,
        username,
        name: p.displayName,
        avatarUrl: p.avatarUrl,
        badges: marksFor(username),
        role,
        live: role === "host" || cast.live.includes(username),
        hand: cast.hands.includes(username),
        video: role !== "host" && role !== "cohost" ? "none" : cast.dark.includes(username) ? "off" : "on",
        followsYou: FOLLOW_YOU.has(username),
      },
    ];
  };
  const host = room.creator.username;
  const taken = new Set([host, ...Object.values(CASTS).flatMap((c) => [...c.cohosts, ...c.speakers])]);
  const listening = EXTRA_AUDIENCE.filter((p) => !taken.has(p.username)).slice(0, NAMED);
  const seats = [
    ...(mine ? [] : seat(host, "host")),
    ...cast.cohosts.flatMap((u) => seat(u, "cohost")),
    ...cast.speakers.flatMap((u) => seat(u, "speaker")),
    ...listening.flatMap((p) => seat(p.username, "listener")),
  ];
  return { seats, more: Math.max(0, room.others + (mine ? 0 : 1) - seats.length) };
}

/** A sample room as it is when the reader comes in: to listen, or as its host with the
 *  microphone on. `maxx` is whether they have MAXX AI, whose co-pilot a room of their
 *  own needs. */
export const sampleDesk = (room: FollowedRoom, mine: boolean, maxx: boolean): Desk => ({
  room: room.id,
  ...castOf(room, mine),
  you: { role: mine ? "host" : "listener", live: mine, hand: false, video: mine ? "off" : "none" },
  linked: linkedIn(room),
  hushed: null,
  stage: (STAGES[room.id] ?? []).map((l, i) => ({ ...l, id: `before-${i}` })),
  answering: 0,
  pilot: { on: room.id in STAGES && (!mine || maxx), aloud: false, knows: "" },
});
