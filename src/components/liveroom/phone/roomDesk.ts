"use client";

// What goes on in the open room: who is on stage and how, who asks to be, and what is
// linked to its Chart tab. The host's drawer in the top row changes it and the tabs
// under the video show it, so it is kept outside both, as the room itself is
// (openRoom.ts).
//
// ⚠️ A sample room's alone until the design is signed off: nothing here is sent.

import { useSyncExternalStore } from "react";
import type { OpenTokenSemiOpts } from "@/components/dock/useOpenTokenSemi";
import type { FakeSigmaLaunch } from "@/components/launchpad/fakeLaunches";
import type { UserBadge } from "@/components/org/BadgeIcon";
import type { PostCardData } from "@/components/post/PostCard";
import type { PostThesis } from "@/lib/thesis/tokenTheses";

export type SeatRole = "host" | "cohost" | "speaker" | "listener";

/** Somebody's square on the video: none, their profile picture in it, or their camera.
 *
 *  Founder, 2026-12-27: "when I invite them up for video, until they toggle their camera on
 *  […] the audience and myself will only see their profile graphic in the square they hold
 *  on screen." So the host gives a square and may turn a camera off; on, it is only ever
 *  turned by whoever it belongs to. */
export type OnVideo = "none" | "off" | "on";

/** Somebody in the room. */
export interface Seat {
  id: string;
  username: string;
  /** Their name, where they gave one. */
  name: string | null;
  avatarUrl: string | null;
  badges: readonly UserBadge[];
  role: SeatRole;
  /** Their microphone is on. */
  live: boolean;
  /** Their hand is up: they ask to speak. */
  hand: boolean;
  video: OnVideo;
  followsYou: boolean;
}

/** Whoever reads: their seat on the Stage, and their own lines in the chat. */
export const YOU = "you";
export interface Reader {
  username: string;
  displayName: string | null;
  avatarUrl: string | null;
  badges: readonly UserBadge[];
}

/** What the host linked. */
export interface Linked {
  ticker: string;
  imageUrl: string | null;
  /** A token, as the search for one keeps it. */
  token: { chain: string; address: string } | null;
  /** Its page: a token's, or a perp's by its coin. */
  page: { launch: FakeSigmaLaunch; opts?: OpenTokenSemiOpts } | { coin: string };
}

/** MAXX AI, by its own handle, among those who speak in the room's chats. */
export const MAXX_AI = "maxai";

/** A line of the Stage Chat. */
export interface StageLine {
  id: string;
  /** A handle, YOU, or MAXX_AI. */
  who: string;
  words: string;
  /** Kept from MAXX AI: it is blue. */
  quiet: boolean;
}

/** MAXX AI in the room, as its host has it. */
export interface Pilot {
  /** It is on stage, and answers whoever calls it in the Live Chat. */
  on: boolean;
  /** It reads the Super Chats out. */
  aloud: boolean;
  /** What the host told it about the room. */
  knows: string;
}

/** Whoever hung something in the room. */
export interface Sharer {
  username: string;
  name: string | null;
  avatarUrl: string | null;
}

/** A post of the timeline, hung beside the room's video. */
export interface PinnedPost {
  post: PostCardData;
  /** The thesis a sample post stands for, as the timeline has it. */
  sample?: PostThesis;
  /** Null is the reader. */
  by: Sharer | null;
}

export interface Desk {
  room: string;
  /** Everybody with a name here but the reader. */
  seats: readonly Seat[];
  /** How many more are listening. */
  more: number;
  you: Pick<Seat, "role" | "live" | "hand" | "video">;
  linked: Linked | null;
  /** The last one pinned first: it is the page next to the video. */
  pins: readonly PinnedPost[];
  /** Those "Mute everyone" took the microphone from; null while it is off. */
  hushed: readonly string[] | null;
  /** What those on stage say among themselves, and how many answers MAXX AI owes them. */
  stage: readonly StageLine[];
  answering: number;
  pilot: Pilot;
}

/** A host and three more; on the desktop up to eight speak beside them
 *  (chat/ChatDrawer). */
export const COHOSTS = 3;
export const SPEAKERS = 8;

/** As many squares as the video has, the host's own among them (the desktop's
 *  MAX_VIDEO_GUESTS). */
const SQUARES = 4;
export const videoFull = (desk: Desk) => [desk.you, ...desk.seats].filter((p) => p.video !== "none").length >= SQUARES;

const PLACE: Readonly<Record<SeatRole, number>> = { host: 0, cohost: 1, speaker: 2, listener: 3 };
/** By their part in it, and whoever asks to speak first among the listeners. */
const inOrder = (seats: readonly Seat[]): Seat[] => [...seats].sort((a, b) => PLACE[a.role] - PLACE[b.role] || Number(b.hand) - Number(a.hand));

let now: Desk | null = null;
const readers = new Set<() => void>();
function say(next: Desk | null) {
  now = next;
  for (const read of readers) read();
}
const listen = (read: () => void) => {
  readers.add(read);
  return () => {
    readers.delete(read);
  };
};
export const useDesk = (): Desk | null =>
  useSyncExternalStore(
    listen,
    () => now,
    () => null
  );

/** The room that has just been opened; one that already was stays as it is. */
export const openDesk = (desk: Desk) => {
  if (now?.room !== desk.room) say({ ...desk, seats: inOrder(desk.seats) });
};
export const closeDesk = () => say(null);

const change = (to: (desk: Desk) => Partial<Desk>) => {
  if (now) say({ ...now, ...to(now) });
};
const seat = (id: string, to: Partial<Seat>) => change((d) => ({ seats: inOrder(d.seats.map((p) => (p.id === id ? { ...p, ...to } : p))) }));

/** Another part in the room. Back among the listeners they have neither microphone nor
 *  square, and whoever is let in has asked for nothing any more. A co-host is up on the
 *  video as well, while it has a square free. */
export const place = (id: string, role: SeatRole) => {
  seat(id, { role, hand: false, ...(role === "listener" ? { live: false, video: "none" } : {}) });
  if (role === "cohost" && now?.seats.some((p) => p.id === id && p.video === "none")) inviteToVideo(id);
};
/** The host's mute, not their own: with it they are off the video as well. "I would need to
 *  ... unlock their video. If I mute them or remove them it goes back to normal" (founder,
 *  2026-12-27). Everybody muted at once (muteAll) stays on it. */
export const mute = (id: string) => seat(id, { live: false, video: "none" });
export const offVideo = (id: string) => seat(id, { video: "none" });

/** Their video unlocked: they have a square, with their picture in it until they turn their
 *  camera on. In a sample room that is after a moment. */
const TURNS_ON_MS = 5_000;
export function inviteToVideo(id: string) {
  if (!now || videoFull(now)) return;
  const { room } = now;
  seat(id, { video: "off" });
  window.setTimeout(() => {
    if (now?.room === room && now.seats.some((p) => p.id === id && p.video === "off")) seat(id, { video: "on" });
  }, TURNS_ON_MS);
}
export const sayNo = (id: string) => seat(id, { hand: false });
export const muteAll = () => change((d) => ({ hushed: d.seats.filter((p) => p.live).map((p) => p.id), seats: d.seats.map((p) => ({ ...p, live: false })) }));
export const speakAgain = (ids: readonly string[]) => change((d) => ({ hushed: ids === d.hushed ? null : d.hushed, seats: d.seats.map((p) => (ids.includes(p.id) && p.role !== "listener" ? { ...p, live: true } : p)) }));
export const sendOut = (id: string) => change((d) => ({ seats: d.seats.filter((p) => p.id !== id) }));
export const link = (linked: Linked | null) => change(() => ({ linked }));
/** The reader's own microphone and camera. */
export const you = (to: Partial<Desk["you"]>) => change((d) => ({ you: { ...d.you, ...to } }));

/** The reader's hand, up for a microphone or down again. In a sample room its host does the
 *  two things a host does with it (RoomGuests): lets them speak after a moment, and then
 *  unlocks their video, where every square is taken in that of somebody whose camera is
 *  off. */
const BROUGHT_UP_MS = 3_500;
const UNLOCKED_MS = 6_000;
export function askToSpeak(hand: boolean) {
  you({ hand });
  if (!hand) return;
  const room = now?.room;
  window.setTimeout(() => {
    if (now?.room !== room || !now?.you.hand) return;
    you({ role: "speaker", live: false, hand: false });
    window.setTimeout(() => {
      if (now?.room !== room || now?.you.role !== "speaker" || now.you.video !== "none") return;
      change((d) => {
        const gives = videoFull(d) ? d.seats.find((p) => p.video === "off")?.id : undefined;
        if (videoFull(d) && !gives) return {};
        return { seats: d.seats.map((p) => (p.id === gives ? { ...p, video: "none" as const } : p)), you: { ...d.you, video: "off" } };
      });
    }, UNLOCKED_MS);
  }, BROUGHT_UP_MS);
}
/** A co-host becomes the host, and the reader a co-host in their place. */
export const handOver = (id: string) => change((d) => ({ seats: inOrder(d.seats.map((p) => (p.id === id ? { ...p, role: "host" as const, live: true } : p))), you: { ...d.you, role: "cohost" } }));

/** As many pages as a thumb still goes through. One more is refused: nobody's is taken
 *  down for it. */
export const PINS = 10;
export function pinPost(pin: PinnedPost): boolean {
  if (!now || now.pins.length >= PINS) return false;
  if (!now.pins.some((p) => p.post.id === pin.post.id)) change((d) => ({ pins: [pin, ...d.pins] }));
  return true;
}
export const unpinPost = (postId: string) => change((d) => ({ pins: d.pins.filter((p) => p.post.id !== postId) }));

/** What the reader may do with a post in the open room. "Only a host/ co host or speaker can
 *  pin" (founder, 2026-12-27); whoever pinned one takes it down again, and a host or a
 *  co-host anybody's. */
export type Pinning = "pin" | "unpin" | null;
const pinning = (postId: string, streamId?: string): Pinning => {
  // The room is not pinned to itself.
  if (!now || now.you.role === "listener" || streamId === now.room) return null;
  const hung = now.pins.find((p) => p.post.id === postId);
  if (!hung) return "pin";
  return hung.by === null || now.you.role !== "speaker" ? "unpin" : null;
};
export const usePinning = (postId: string, streamId?: string): Pinning =>
  useSyncExternalStore(
    listen,
    () => pinning(postId, streamId),
    () => null
  );

let lines = 0;
export const sayOnStage = (who: string, words: string, quiet = false) => change((d) => ({ stage: [...d.stage, { id: `stage-${++lines}`, who, words, quiet }] }));
export const setPilot = (to: Partial<Pilot>) => change((d) => ({ pilot: { ...d.pilot, ...to } }));

/** A sample answer of MAXX AI's, after it has been seen to think about it. */
const THINKS_MS = 1_700;
export function answerSoon(words: string) {
  const room = now?.room;
  change((d) => ({ answering: d.answering + 1 }));
  window.setTimeout(() => {
    if (now?.room !== room) return;
    change((d) => ({ answering: Math.max(0, d.answering - 1) }));
    sayOnStage(MAXX_AI, words);
  }, THINKS_MS);
}

/** Everybody by name, the reader in their own place: the first of those with the same
 *  part as theirs. */
export function everybody(desk: Desk, me: Reader | null): Seat[] {
  const mine: Seat = { id: YOU, username: me?.username ?? YOU, name: me?.displayName ?? null, avatarUrl: me?.avatarUrl ?? null, badges: me?.badges ?? [], followsYou: false, ...desk.you };
  const at = desk.seats.findIndex((p) => PLACE[p.role] >= PLACE[mine.role]);
  return at < 0 ? [...desk.seats, mine] : [...desk.seats.slice(0, at), mine, ...desk.seats.slice(at)];
}

/** As much of a name as stands under a picture on the Stage (founder, 2026-12-27: "the
 *  stage names should truncate after 5 letters"; whole ones on the video). */
export const shortName = (username: string) => (username.length <= 5 ? username : `${username.slice(0, 5)}…`);
