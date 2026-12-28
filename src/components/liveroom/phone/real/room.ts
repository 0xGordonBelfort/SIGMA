// A real room, as its server and its sound have it, made into what its screen shows (roomDesk.ts).
// Pure: room.check.ts runs it.

import type { UserBadge } from "@/components/org/BadgeIcon";
import { chartOf, figure, type KeptChart } from "@/lib/streams/chart";
import type { RoomPerson } from "@/lib/streams/followedRooms";
import { pinsOf } from "@/lib/streams/pins";
import type { LiveParticipantRow } from "../../stage/liveAudience";
import { graphicOf } from "../firstDesk";
import type { Desk, Linked, Pilot, Seat, SeatRole, Shut } from "../roomDesk";

interface PersonRow {
  id: string;
  username?: string | null;
  displayName?: string | null;
  avatarUrl?: string | null;
  bannerUrl?: string | null;
}
/** As much of GET /api/streams/[id] as the phone's room reads. */
export interface RoomAnswer {
  stream?: {
    title?: string | null;
    status?: string;
    backgroundUrl?: string | null;
    creatorId?: string;
    creator?: PersonRow | null;
    hosts?: readonly { userId: string; user?: PersonRow | null }[];
    speakRequests?: readonly { id: string; userId: string; status?: string; createdAt: string; user?: PersonRow | null }[];
    superChatsEnabled?: boolean;
    coPilotEnabled?: boolean;
    coPilotContext?: string | null;
    /** What is up in it. None to whoever it is shut to. */
    pinnedState?: unknown;
  };
}

/** Somebody who asks to speak, or to come in where a room lets people in one by one. */
export interface Asking {
  who: RoomPerson;
  /** All they have asked, the newest first. */
  ids: readonly string[];
}
export interface ServerRoom {
  over: boolean;
  title: string | null;
  backgroundUrl: string | null;
  graphic: string | null;
  creator: RoomPerson | null;
  /** On stage beside its creator, in the order they came up. */
  stage: readonly RoomPerson[];
  asking: readonly Asking[];
  superChats: boolean;
  pilot: Pick<Pilot, "on" | "knows">;
  /** What is linked to its Chart tab. */
  chart: KeptChart | null;
  /** The posts that hang beside its video, by their ids, the last one pinned first. */
  pinned: readonly string[];
}

const person = (row: PersonRow | null | undefined): RoomPerson | null =>
  row?.username ? { id: row.id, username: row.username, displayName: row.displayName ?? null, avatarUrl: row.avatarUrl ?? null } : null;

export function readRoom({ stream }: RoomAnswer): ServerRoom | null {
  if (!stream) return null;
  const creator = person(stream.creator);
  const up = (stream.hosts ?? []).flatMap((h) => person(h.user) ?? []);
  const standing = new Set(up.map((p) => p.id));
  const asking = new Map<string, { who: RoomPerson; asked: { id: string; at: number }[] }>();
  for (const r of stream.speakRequests ?? []) {
    const who = person(r.user);
    if (!who || standing.has(r.userId) || (r.status ?? "PENDING") !== "PENDING") continue;
    const all = asking.get(r.userId) ?? { who, asked: [] };
    all.asked.push({ id: r.id, at: Date.parse(r.createdAt) || 0 });
    asking.set(r.userId, all);
  }
  return {
    over: stream.status === "ENDED",
    title: stream.title || null,
    backgroundUrl: stream.backgroundUrl || null,
    graphic: graphicOf(stream.backgroundUrl || null, stream.creator ? { avatarUrl: stream.creator.avatarUrl ?? null, bannerUrl: stream.creator.bannerUrl } : null),
    creator,
    stage: up.filter((p) => p.id !== stream.creatorId),
    asking: [...asking.values()].map(({ who, asked }) => ({ who, ids: asked.sort((a, b) => b.at - a.at).map((r) => r.id) })),
    superChats: stream.superChatsEnabled ?? false,
    pilot: { on: stream.coPilotEnabled ?? false, knows: stream.coPilotContext ?? "" },
    chart: chartOf(stream.pinnedState),
    pinned: pinsOf(stream.pinnedState).map((p) => p.postId),
  };
}

/** Its chart as a link of the desk, and back again: what the host has just picked, as the room
 *  keeps it. A perp has no address there, so it is no coin's room, and its page needs no figures. */
export const linkedOf = (kept: KeptChart): Linked => {
  const { ticker, imageUrl, chain, address, coin } = kept;
  return coin ? { ticker, imageUrl, token: null, page: { coin } } : { ticker, imageUrl, token: { chain, address }, page: { kept } };
};
export function keptOf({ ticker, imageUrl, token, page }: Linked): KeptChart {
  if ("kept" in page) return page.kept;
  const bare = { ticker, name: ticker, imageUrl, chain: token?.chain ?? "", address: token?.address ?? "", launch: false, priceUsd: 0, change24h: 0, marketCapUsd: 0 };
  if ("coin" in page) return { ...bare, coin: page.coin };
  const { launch, opts } = page;
  return { ...bare, name: launch.name, launch: opts?.aggregated === undefined, priceUsd: figure(launch.priceUsd), change24h: figure(launch.change24h), marketCapUsd: figure(launch.marketCapUsd) };
}

/** What the reader has just done to somebody, until its server says so itself. */
export interface Thought {
  muted?: boolean;
  /** Off the stage. */
  down?: boolean;
  /** Out of the room. */
  out?: boolean;
  /** Their question has its answer. */
  answered?: boolean;
}

export interface Facts {
  me: RoomPerson | null;
  /** Its host, as whoever opened it knew them, and whether that is the reader. */
  known: RoomPerson | null;
  asHost: boolean;
  room: ServerRoom | null;
  /** Whose microphone its host has taken. */
  muted: ReadonlySet<string>;
  /** Everybody connected to its sound but the reader, once that is there. */
  here: readonly LiveParticipantRow[] | null;
  /** Whose microphone is on. */
  onAir: ReadonlySet<string>;
  /** The reader's own microphone, and their hand. */
  mic: boolean;
  hand: boolean;
  thoughts: ReadonlyMap<string, Thought>;
  /** How many were in it beside its host, until its sound says who. */
  others: number;
  marksOf: (username: string) => readonly UserBadge[];
}

/** Its host; those on stage, which its server knows no two kinds of, so they are all co-hosts
 *  as on the desktop; and everybody who listens. */
export function deskOf({ me, known, asHost, room, muted, here, onAir, mic, hand, thoughts, others, marksOf }: Facts): Pick<Desk, "seats" | "more" | "you" | "hushed"> {
  const row = here?.find((p) => p.isCreator);
  const host = room?.creator ?? (row ? { id: row.userId, username: row.username, displayName: row.displayName, avatarUrl: row.avatarUrl } : known);
  const mine = me !== null && (host ? host.id === me.id : asHost);
  const isMuted = (id: string) => thoughts.get(id)?.muted ?? muted.has(id);
  const asking = new Map((room?.asking ?? []).flatMap((a) => (thoughts.get(a.who.id)?.answered ? [] : [[a.who.id, a.who] as const])));

  const seats: Seat[] = [];
  const seated = new Set(me ? [me.id] : []);
  const seat = (who: RoomPerson, role: SeatRole) => {
    if (seated.has(who.id) || thoughts.get(who.id)?.out) return;
    seated.add(who.id);
    const speaks = role !== "listener";
    seats.push({
      id: who.id,
      username: who.username,
      name: who.displayName,
      avatarUrl: who.avatarUrl,
      badges: marksOf(who.username),
      role,
      live: speaks && onAir.has(who.id) && !isMuted(who.id),
      hand: !speaks && asking.has(who.id),
      video: "none",
      followsYou: false,
      muted: speaks && isMuted(who.id),
    });
  };
  if (host) seat(host, "host");
  const up = (room?.stage ?? []).filter((p) => !thoughts.get(p.id)?.down);
  for (const p of up) seat(p, "cohost");
  for (const p of here ?? []) seat({ id: p.userId, username: p.username, displayName: p.displayName, avatarUrl: p.avatarUrl }, "listener");
  // Whoever asks from outside its sound: at the door of a private room, or on a poor line.
  if (mine) for (const p of asking.values()) seat(p, "listener");

  const beside = seats.filter((p) => p.role === "cohost");
  const role = mine ? "host" : me && up.some((p) => p.id === me.id) ? "cohost" : "listener";
  const quiet = role !== "listener" && me !== null && isMuted(me.id);
  return {
    seats,
    more: here ? 0 : Math.max(0, others + (mine ? 0 : 1) - seats.length),
    you: { role, live: mic && !quiet, hand: hand && role === "listener", video: "none", muted: quiet },
    hushed: mine && beside.length > 0 && beside.every((p) => p.muted) ? beside.map((p) => p.id) : null,
  };
}

/** Why a room keeps the reader out (the refusals of POST /api/streams/[id]/token). */
export function shutBy(code: string | null, host: string, asked: boolean): Shut | null {
  switch (code) {
    case "SUBSCRIBER_ONLY":
      return { words: `For @${host}'s subscribers`, act: "Subscribe" };
    case "ACCESS_REQUEST_REQUIRED":
      return asked ? { words: `@${host} has your request`, act: "Take it back" } : { words: `@${host} lets people in one by one`, act: "Ask to come in" };
    case "TOKEN_GATE_NO_WALLET":
    case "TOKEN_GATE_FAILED":
      return { words: "For holders of its token" };
    default:
      return null;
  }
}
/** Refused for good, not for want of a connection. */
export const isRefusal = (code: string | null) => code !== null && /^(SUBSCRIBER_ONLY|ACCESS_REQUEST_REQUIRED|TOKEN_GATE_\w+|BANNED|ENDED|UNAUTHORIZED|NOT_FOUND)$/.test(code);
