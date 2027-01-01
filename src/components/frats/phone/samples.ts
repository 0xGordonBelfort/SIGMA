// A practice run's own frat and what is said in it (development only): /sq/practice?practice=1 is
// the founder's view of it, and with &as=member a member's. Loaded only then (useFrat, useFratChat).

import { MATRIX, wearing } from "@/components/liveroom/phone/marks";
import { demoExtrasFor } from "@/lib/communities/demo";
import type { ServerRoomMessage } from "@/lib/chat/serverSync";
import { FRAT_POOL, type FratMemberVM, type FratVM } from "@/lib/frats/demo";
import { demoMintForTicker } from "@/lib/launchpad/demoLaunches";
import { noticeBody } from "@/lib/rooms/moderation";
import type { Me } from "./useFrat";

const NAME = "Midnight Oil";
const CAST = ["kirawave", "satsdealer", "ariascout", "candlemath", "wickhunterx"];

function castOf(handle: string): FratMemberVM {
  const u = FRAT_POOL.find((p) => p.handle === handle);
  return { handle, username: handle, userId: `u_${handle}`, displayName: u?.displayName ?? handle, avatarUrl: u?.avatarUrl ?? null, badges: wearing(handle, u?.badges ?? []) };
}

export function practiceFrat(me: Me | null, asMember: boolean): FratVM {
  const reader: FratMemberVM = { handle: me?.username ?? "you", username: me?.username ?? "you", userId: me?.id ?? "u_you", displayName: me?.displayName?.trim() || me?.username || "You", avatarUrl: me?.avatarUrl ?? null, badges: [MATRIX] };
  const [first, ...rest] = CAST.map(castOf);
  const founder = { ...(asMember ? first : reader), founder: true };
  const members = [founder, ...(asMember ? [reader] : [first]), ...rest];
  const art = demoExtrasFor(NAME.toUpperCase());
  return {
    id: "practice",
    name: NAME,
    tagline: "late charts, small size, no excuses",
    imageUrl: null,
    artSeed: NAME.toUpperCase(),
    motif: art.motif,
    hue: art.hue,
    members,
    ageDays: 12,
    linkedMint: demoMintForTicker("CHILLGUY"),
    payoutsEnabled: true,
    bannerUrl: null,
    creatorHandle: founder.handle,
    creatorId: founder.userId ?? "u_you",
  };
}

const HOUR = 60;
const DAY = 24 * HOUR;

interface Said {
  /** Absent: the reader. */
  by?: string;
  /** In minutes. */
  ago: number;
  body?: string;
  image?: string;
  pinned?: boolean;
  /** Which one it answers, by its place in the list. */
  to?: number;
  /** What others answered it with. */
  reactions?: readonly (readonly [emoji: string, count: number])[];
  warn?: string;
}

const PLAN =
  "Plan for the week, so nobody has to scroll for it. We stay small until the Thursday print. First adds at 410M, second only if it holds there for a day, and the rest goes in when the 4h closes over 440M. Under 385M we are out, no arguing about it in here. I will post the levels again every morning and pin them.";

const TALK: readonly Said[] = [
  { by: "kirawave", ago: 2 * DAY + 90, body: "Welcome to Midnight Oil. Small size, late charts, and nobody gets to say \"just one more\"", reactions: [["🔥", 3]] },
  { by: "satsdealer", ago: 2 * DAY + 84, body: "just one more" },
  { ago: 2 * DAY + 80, body: "and here we go" },
  { by: "ariascout", ago: 2 * DAY + 40, body: "who is taking the night shift today?" },
  { by: "satsdealer", ago: 2 * DAY + 38, body: "me until two", to: 3 },
  { by: "candlemath", ago: DAY + 5 * HOUR, body: PLAN, pinned: true, reactions: [["💯", 4], ["👏", 2]] },
  { ago: DAY + 5 * HOUR - 6, body: "that is the clearest plan we had so far" },
  { ago: DAY + 5 * HOUR - 7, body: "I take the first adds" },
  { by: "wickhunterx", ago: DAY + 3 * HOUR, body: "500x on this one, who is in" },
  { by: "wickhunterx", ago: DAY + 3 * HOUR - 1, body: "all of it, now" },
  { warn: "wickhunterx", ago: DAY + 3 * HOUR - 4 },
  { by: "wickhunterx", ago: DAY + 2 * HOUR, body: "ok ok. small size" },
  { by: "satsdealer", ago: 7 * HOUR, body: "410M held all night", reactions: [["🔥", 2]] },
  { by: "satsdealer", ago: 7 * HOUR - 1, body: "first adds are in on my side" },
  { ago: 6 * HOUR, body: "same here", to: 13 },
  { by: "ariascout", ago: 92, image: "/tour/live-room.webp", body: "the room from yesterday, if you missed it" },
  { by: "candlemath", ago: 48, body: "Levels for tonight: 410M and 440M. Stops at 385M", pinned: true },
  { by: "kirawave", ago: 31, body: "set", to: 16, reactions: [["👍", 3]] },
  { ago: 30, body: "set here too" },
  { by: "ariascout", ago: 6, body: "volume is picking up" },
  { by: "ariascout", ago: 5, body: "4h closes in twenty minutes" },
];

/** What the reader says stands on their side, whoever of the two they are. */
export function practiceTalk(frat: FratVM, me: Me, now: number): { said: ServerRoomMessage[]; reactions: Record<string, { emoji: string; count: number }[]> } {
  const people = new Map(frat.members.map((m) => [m.handle, m]));
  const idOf = (i: number) => `made-${i}`;
  const reactions: Record<string, { emoji: string; count: number }[]> = {};
  const said = TALK.map(({ by, ago, body = "", image, pinned, to, reactions: given, warn }, i): ServerRoomMessage => {
    const m = by ? people.get(by) : undefined;
    const at = new Date(now - ago * 60_000).toISOString();
    if (given) reactions[idOf(i)] = given.map(([emoji, count]) => ({ emoji, count }));
    return {
      id: idOf(i),
      body: warn ? noticeBody("warn", warn) : body,
      imageUrl: image ?? null,
      deleted: false,
      replyToId: to === undefined ? null : idOf(to),
      pinnedAt: pinned ? at : null,
      createdAt: at,
      sender: m ? { id: m.userId ?? undefined, handle: m.handle, displayName: m.displayName, avatarUrl: m.avatarUrl } : { id: me.id, handle: me.username, displayName: me.displayName?.trim() || me.username, avatarUrl: me.avatarUrl },
      kind: warn ? "warn" : null,
      target: warn ? { id: `u_${warn}`, handle: warn } : null,
    };
  });
  return { said, reactions };
}
