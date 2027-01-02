"use client";

// What goes on in the open room: who is on stage and how, who asks to be, and what is
// linked to its Chart tab. The host's drawer in the top row changes it and the tabs
// under the video show it, so it is kept outside both, as the room itself is
// (openRoom.ts).
//
// ⚠️ TWO KINDS OF ROOM. In a sample room (the Demo switch's, a practice run's) everything below
// happens here and nowhere else: nothing is sent. A real one has an engine (real/RealRoom),
// which takes what is done in it to its server and its sound, and writes back here what they
// answer (`write`). So a command never changes a real room's desk by itself.

import { useSyncExternalStore } from "react";
import type { OpenTokenSemiOpts } from "@/components/dock/useOpenTokenSemi";
import type { FakeSigmaLaunch } from "@/components/launchpad/fakeLaunches";
import type { UserBadge } from "@/components/org/BadgeIcon";
import type { PostCardData } from "@/components/post/PostCard";
import type { KeptChart } from "@/lib/streams/chart";
import { isDemoRoomId } from "@/lib/streams/demoRoomIds";
import { PINS } from "@/lib/streams/pins";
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
  /** In a real room: its host has taken their microphone, which is more than its being off. */
  muted?: boolean;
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
  /** Its page: a token's, a perp's by its coin, or a token's from what a real room keeps of it. */
  page: { launch: FakeSigmaLaunch; opts?: OpenTokenSemiOpts } | { coin: string } | { kept: KeptChart };
}

/** MAXX AI, by its own handle, among those who speak in the room's chats. */
export const MAXX_AI = "maxxai";

/** A line of the Stage Chat. */
export interface StageLine {
  id: string;
  /** A handle, YOU, or MAXX_AI. */
  who: string;
  words: string;
  /** Kept from MAXX AI: it is blue. */
  quiet: boolean;
}

/** A Super Chat of a real room. */
export interface PaidLine {
  id: string;
  username: string;
  avatarUrl: string | null;
  usd: number;
  words: string;
  /** When it was paid: its place among the lines of the chat. */
  at: number;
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

/** What can be done in a room. In a sample one that is everything the design has (ALL); a real
 *  one has what its server has (REAL). */
export interface Can {
  /** Cameras: the lock in the host's guests, and the reader's own button. */
  video: boolean;
  /** A clip of the last half minute. */
  clip: boolean;
  /** Another takes it over. */
  handOff: boolean;
  /** Speakers beside the co-hosts. */
  speakers: boolean;
  /** Super Chats, and those in any coin and in Diamond Points. */
  superChat: boolean;
  anyCoin: boolean;
}
export const ALL: Can = { video: true, clip: true, handOff: true, speakers: true, superChat: true, anyCoin: true };
export const REAL: Can = { video: false, clip: false, handOff: false, speakers: false, superChat: false, anyCoin: false };

/** A real room that does not let everybody in: why, and what the reader can do about it. */
export interface Shut {
  words: string;
  act?: string;
}

export interface Desk {
  room: string;
  can: Can;
  /** What its server knows of it is here: from now on, whatever comes is news. */
  ready: boolean;
  /** The reader is not in it, for this. */
  shut: Shut | null;
  /** The reader hears it. */
  sound: boolean;
  /** What its host put on it when it went live: it fills the video's place while nobody has a
   *  camera on (founder, 2026-10-23). */
  graphic: string | null;
  /** Whoever reads, in a real room: the engine knows them before the room's page does. */
  reader?: Sharer;
  /** Everybody with a name here but the reader. */
  seats: readonly Seat[];
  /** How many more are listening. */
  more: number;
  you: Pick<Seat, "role" | "live" | "hand" | "video" | "muted">;
  linked: Linked | null;
  /** The last one pinned first: it is the page next to the video. */
  pins: readonly PinnedPost[];
  /** Those "Mute everyone" took the microphone from; null while it is off. */
  hushed: readonly string[] | null;
  /** What those on stage say among themselves, and how many answers MAXX AI owes them. */
  stage: readonly StageLine[];
  answering: number;
  pilot: Pilot;
  /** A real room's Super Chats, the oldest first, and one of the reader's own is on its way. A
   *  sample's are among the lines of its chat already. */
  paid: readonly PaidLine[];
  paying: boolean;
}

/** A host and three more; on the desktop up to eight speak beside them
 *  (chat/ChatDrawer). */
export const COHOSTS = 3;
export const SPEAKERS = 8;

/** As many squares as the video has, the host's own among them (the desktop's
 *  MAX_VIDEO_GUESTS). */
export const SQUARES = 4;
export const videoFull = (desk: Desk) => [desk.you, ...desk.seats].filter((p) => p.video !== "none").length >= SQUARES;

const PLACE: Readonly<Record<SeatRole, number>> = { host: 0, cohost: 1, speaker: 2, listener: 3 };
/** Their microphone is not theirs to turn on. A sample room's people have theirs on or off. */
export const isMuted = (p: Pick<Seat, "live" | "muted">) => p.muted ?? !p.live;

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

/** What a real room's engine makes of what is done in it. */
export interface Driver {
  room: string;
  place: (id: string, role: SeatRole) => void;
  mute: (id: string) => void;
  unmute: (id: string) => void;
  /** Everybody's microphone at once, taken or given back. */
  muteAll: (muted: boolean) => void;
  sayNo: (id: string) => void;
  sendOut: (id: string) => void;
  link: (linked: Linked | null) => void;
  mic: (on: boolean) => void;
  ask: (hand: boolean) => void;
  sound: (on: boolean) => void;
  pin: (pin: PinnedPost) => void;
  unpin: (postId: string) => void;
  /** In the Live Chat, and among those on stage. */
  say: (words: string) => void;
  sayOnStage: (words: string, quiet: boolean) => void;
  pilot: (to: Partial<Pilot>) => void;
  react: (emoji: string) => void;
  /** Whole dollars from the reader's wallet: true once they have left it, and else that is said. */
  superChat: (usd: number, words: string) => Promise<boolean>;
  /** At the door of a room that is shut. */
  knock: () => void;
  leave: (ends: boolean) => void;
}
let driver: Driver | null = null;
/** The engine of the real room that is open, for as long as it runs. */
export function drive(by: Driver): () => void {
  driver = by;
  return () => {
    if (driver === by) driver = null;
  };
}
/** Null in a sample room. */
export const engine = (): Driver | null => (driver !== null && driver.room === now?.room ? driver : null);
/** For a real room's engine to do, or else done here. */
const via = (real: (by: Driver) => void, here: () => void) => {
  const by = engine();
  if (by) real(by);
  else here();
};
/** What a real room is, as its engine has it. */
export const write = (room: string, to: Partial<Desk>) => {
  if (now?.room === room) say({ ...now, ...to, seats: to.seats ? inOrder(to.seats) : now.seats });
};

const change = (to: (desk: Desk) => Partial<Desk>) => {
  if (now) say({ ...now, ...to(now) });
};
const seat = (id: string, to: Partial<Seat>) => change((d) => ({ seats: inOrder(d.seats.map((p) => (p.id === id ? { ...p, ...to } : p))) }));

/** Another part in the room. Back among the listeners they have neither microphone nor
 *  square, and whoever is let in has asked for nothing any more. A co-host is up on the
 *  video as well, while it has a square free. */
export const place = (id: string, role: SeatRole) =>
  via(
    (by) => by.place(id, role),
    () => {
      seat(id, { role, hand: false, ...(role === "listener" ? { live: false, video: "none" } : {}) });
      if (role === "cohost" && now?.seats.some((p) => p.id === id && p.video === "none")) inviteToVideo(id);
    }
  );
/** The host's mute, not their own: with it they are off the video as well. "I would need to
 *  ... unlock their video. If I mute them or remove them it goes back to normal" (founder,
 *  2026-12-27). Everybody muted at once (muteAll) stays on it. */
export const mute = (id: string) =>
  via(
    (by) => by.mute(id),
    () => seat(id, { live: false, video: "none" })
  );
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
export const sayNo = (id: string) =>
  via(
    (by) => by.sayNo(id),
    () => seat(id, { hand: false })
  );
export const muteAll = () =>
  via(
    (by) => by.muteAll(true),
    () => change((d) => ({ hushed: d.seats.filter((p) => p.live).map((p) => p.id), seats: d.seats.map((p) => ({ ...p, live: false })) }))
  );
export const speakAgain = (ids: readonly string[]) =>
  via(
    (by) => (ids === now?.hushed ? by.muteAll(false) : ids.forEach(by.unmute)),
    () => change((d) => ({ hushed: ids === d.hushed ? null : d.hushed, seats: d.seats.map((p) => (ids.includes(p.id) && p.role !== "listener" ? { ...p, live: true } : p)) }))
  );
/** Whether they are out of it at once. A real room says so itself, when its server has. */
export function sendOut(id: string): boolean {
  via(
    (by) => by.sendOut(id),
    () => change((d) => ({ seats: d.seats.filter((p) => p.id !== id) }))
  );
  return engine() === null;
}
export const link = (linked: Linked | null) =>
  via(
    (by) => by.link(linked),
    () => change(() => ({ linked }))
  );
/** The reader in a sample room: their own microphone and camera there. */
export const you = (to: Partial<Desk["you"]>) => change((d) => ({ you: { ...d.you, ...to } }));
/** Inside the tap in a real room: a phone asks for its microphone nowhere else, and starts no
 *  sound. */
export const turnMic = (on: boolean) =>
  via(
    (by) => by.mic(on),
    () => you({ live: on })
  );
export const turnSound = (on: boolean) =>
  via(
    (by) => by.sound(on),
    () => change(() => ({ sound: on }))
  );

/** The reader's hand, up for a microphone or down again. In a sample room its host does the
 *  two things a host does with it (RoomGuests): lets them speak after a moment, and then
 *  unlocks their video, where every square is taken in that of somebody whose camera is
 *  off. */
const BROUGHT_UP_MS = 3_500;
const UNLOCKED_MS = 6_000;
export function askToSpeak(hand: boolean) {
  const real = engine();
  if (real) return real.ask(hand);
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

export function pinPost(pin: PinnedPost): boolean {
  if (!now || now.pins.length >= PINS) return false;
  if (!now.pins.some((p) => p.post.id === pin.post.id))
    via(
      (by) => by.pin(pin),
      () => change((d) => ({ pins: [pin, ...d.pins] }))
    );
  return true;
}
export const unpinPost = (postId: string) =>
  via(
    (by) => by.unpin(postId),
    () => change((d) => ({ pins: d.pins.filter((p) => p.post.id !== postId) }))
  );

/** What the reader may do with a post in the open room. "Only a host/ co host or speaker can
 *  pin" (founder, 2026-12-27); whoever pinned one takes it down again, and a host or a
 *  co-host anybody's. */
export type Pinning = "pin" | "unpin" | null;
const pinning = (postId: string, streamId: string | undefined, sample: boolean): Pinning => {
  // The room is not pinned to itself, and a sample post to no real one.
  if (!now || now.you.role === "listener" || streamId === now.room || (sample && !isDemoRoomId(now.room))) return null;
  const hung = now.pins.find((p) => p.post.id === postId);
  if (!hung) return "pin";
  return hung.by === null || now.you.role !== "speaker" ? "unpin" : null;
};
export const usePinning = (postId: string, streamId: string | undefined, sample: boolean): Pinning =>
  useSyncExternalStore(
    listen,
    () => pinning(postId, streamId, sample),
    () => null
  );

let lines = 0;
export const sayOnStage = (who: string, words: string, quiet = false) => change((d) => ({ stage: [...d.stage, { id: `stage-${++lines}`, who, words, quiet }] }));
export const setPilot = (to: Partial<Pilot>) =>
  via(
    (by) => by.pilot(to),
    () => change((d) => ({ pilot: { ...d.pilot, ...to } }))
  );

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
  const { reader } = desk;
  const mine: Seat = { id: YOU, username: me?.username ?? reader?.username ?? YOU, name: me?.displayName ?? reader?.name ?? null, avatarUrl: me?.avatarUrl ?? reader?.avatarUrl ?? null, badges: me?.badges ?? [], followsYou: false, ...desk.you };
  const at = desk.seats.findIndex((p) => PLACE[p.role] >= PLACE[mine.role]);
  return at < 0 ? [...desk.seats, mine] : [...desk.seats.slice(0, at), mine, ...desk.seats.slice(at)];
}

/** As much of a name as stands under a picture on the Stage (founder, 2026-12-27: "the
 *  stage names should truncate after 5 letters"; whole ones on the video). */
export const shortName = (username: string) => (username.length <= 5 ? username : `${username.slice(0, 5)}…`);
