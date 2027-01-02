// Who is in a sample room: its host, the people on stage with them and those who
// listen, all of them the app's own sample people (lib/mock-content). Nobody is in
// two of the rooms at once.

import { demoQCards } from "@/components/feed/phase2DemoQCards";
import { FAKE_SIGMA_LAUNCHES } from "@/components/launchpad/fakeLaunches";
import type { UserBadge } from "@/components/org/BadgeIcon";
import type { PostCardData } from "@/components/post/PostCard";
import { EXTRA_AUDIENCE, MOCK_FOR_YOU_POSTS, MOCK_LIVE_SPACES, PERSONAS } from "@/lib/mock-content";
import type { FollowedRoom } from "@/lib/streams/followedRooms";
import { marksOf, wearing } from "./marks";
import { ALL, MAXX_AI, type Desk, type Linked, type PinnedPost, type Seat, type SeatRole, type StageLine } from "./roomDesk";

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
/** In a sample room of the timeline's own, whoever its card says is on stage. */
function onItsCard({ id, creator }: FollowedRoom): Cast {
  const beside = MOCK_LIVE_SPACES.find((r) => r.id === id)?.hosts.flatMap((h) => (h.id === creator.id ? [] : [h.username])) ?? [];
  return { ...ALONE, cohosts: beside, live: beside };
}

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

export const marksFor = (username: string): UserBadge[] => wearing(username, PEOPLE.get(username)?.badges ?? []);
/** Of whoever wrote a post that is pinned here, who may be anybody. */
export const marksIn = ({ id, username, badges }: PostCardData["author"]): UserBadge[] => (PEOPLE.get(username)?.id === id ? marksFor(username) : marksOf(badges ?? []));
export const pictureOf = (username: string): string | null => PEOPLE.get(username)?.avatarUrl ?? null;

/** What hangs beside the video when the reader comes in, the last one pinned first, and who
 *  pinned it: the timeline's own sample posts, one with a picture, one with a thesis and its
 *  market, one of words alone. */
const PINNED: Readonly<Record<string, readonly (readonly [post: string, by: string])[]>> = {
  __fake_alpha_chat__: [
    ["p_fy_2", "leofounder"],
    ["demo-qcard-token-quote", "miradev"],
    ["p_fy_3", "ariascout"],
  ],
};
/** And what somebody pins a moment later, while the reader looks on. */
const PINNED_SOON: Readonly<Record<string, readonly [post: string, by: string]>> = { __fake_camera_on__: ["p_fy_6", "tobimakes"] };

function pinned([id, by]: readonly [post: string, by: string]): PinnedPost[] {
  // A sample room is there with the Demo switch on alone, and so are these.
  const post = [...MOCK_FOR_YOU_POSTS, ...demoQCards(true)].find((p) => p.id === id);
  const who = PEOPLE.get(by);
  if (!post || !who) return [];
  // The cards at the top of the sample timeline are from one fixed day.
  const createdAt = id.startsWith("demo-") ? new Date(Date.now() - 2 * 3_600_000).toISOString() : post.createdAt;
  return [{ post: { ...post, createdAt }, by: { username: who.username, name: who.displayName, avatarUrl: who.avatarUrl } }];
}
export const pinnedSoon = (room: { id: string }): PinnedPost | null => (PINNED_SOON[room.id] ? (pinned(PINNED_SOON[room.id])[0] ?? null) : null);

/** Where MAXX AI is on stage, and what was said to it there before the reader came: the
 *  desktop's own lines (chat/ChatDrawer), by those who are on this stage. */
const STAGES: Readonly<Record<string, readonly Omit<StageLine, "id">[]>> = {
  __fake_alpha_chat__: [
    { who: "leofounder", words: "Maxx, summarize the last 5 min for anyone just joining?", quiet: false },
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
  const cast = CASTS[room.id] ?? onItsCard(room);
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
  const { creator } = room;
  const host = creator.username;
  // One who is none of the sample people, in a room made of a handle alone, has a seat too.
  const hosts = seat(host, "host");
  if (hosts.length === 0) hosts.push({ id: creator.id, username: host, name: creator.displayName, avatarUrl: creator.avatarUrl, badges: [], role: "host", live: true, hand: false, video: "off", followsYou: false });
  const taken = new Set([host, ...Object.values(CASTS).flatMap((c) => [...c.cohosts, ...c.speakers])]);
  const listening = EXTRA_AUDIENCE.filter((p) => !taken.has(p.username)).slice(0, NAMED);
  const seats = [
    ...(mine ? [] : hosts),
    ...cast.cohosts.flatMap((u) => seat(u, "cohost")),
    ...cast.speakers.flatMap((u) => seat(u, "speaker")),
    ...listening.flatMap((p) => seat(p.username, "listener")),
  ];
  return { seats, more: Math.max(0, room.others + (mine ? 0 : 1) - seats.length) };
}

const people = (seats: readonly Seat[]) => seats.map(({ id, username, name, avatarUrl }) => ({ id, username, displayName: name, avatarUrl }));
/** Who its card names: those on stage with the host, whoever's microphone is on first, and
 *  three of those who listen. */
export function onCard(room: FollowedRoom) {
  const { seats } = castOf(room, false);
  return {
    beside: people(seats.filter((p) => p.role === "cohost" || p.role === "speaker").sort((a, b) => Number(b.live) - Number(a.live))),
    audience: people(seats.filter((p) => p.role === "listener").slice(0, 3)),
  };
}

/** A sample room as it is when the reader comes in: to listen, or as its host with the
 *  microphone on. `maxx` is whether they have MAXX AI, whose co-pilot a room of their
 *  own needs. */
export const sampleDesk = (room: FollowedRoom, mine: boolean, maxx: boolean): Desk => ({
  room: room.id,
  can: ALL,
  ready: true,
  shut: null,
  sound: true,
  graphic: null,
  ...castOf(room, mine),
  you: { role: mine ? "host" : "listener", live: mine, hand: false, video: mine ? "off" : "none" },
  linked: linkedIn(room),
  pins: (PINNED[room.id] ?? []).flatMap(pinned),
  hushed: null,
  stage: (STAGES[room.id] ?? []).map((l, i) => ({ ...l, id: `before-${i}` })),
  answering: 0,
  pilot: { on: room.id in STAGES && (!mine || maxx), aloud: false, knows: "" },
  // Among the lines of its chat already.
  paid: [],
  paying: false,
});
