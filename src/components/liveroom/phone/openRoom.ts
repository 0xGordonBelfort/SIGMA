"use client";

// The live room open on the phone's front page, and which half stands under its
// video (PhoneRoom.tsx has the founder's words). Kept outside the page: the room's
// panel, the front page's board and the top row all read it, and another page of
// the app and back finds it as it was.

import { useLayoutEffect, useState, useSyncExternalStore } from "react";
import type { FollowedRoom } from "@/lib/streams/followedRooms";
import { closeDesk } from "./roomDesk";

export type Under = "room" | "dex";

export interface OpenRoom {
  room: FollowedRoom;
  /** Under the video: the room's own tabs, or the front page's. */
  under: Under;
  /** The reader is its host. */
  mine: boolean;
  /** The top row's search is open: its icon stands over the chat (ChatTools). */
  searching: boolean;
}

let now: OpenRoom | null = null;
/** Its video is on the screen, with one of the two halves under it. Anywhere else a real room
 *  is heard and has a bubble (real/RoomAway). */
let shown = false;
const readers = new Set<() => void>();

function tell() {
  for (const read of readers) read();
}
function say(next: OpenRoom | null) {
  now = next;
  tell();
}
const show = (next: boolean) => {
  if (shown === next) return;
  shown = next;
  tell();
};

export const enterRoom = (room: FollowedRoom, mine = false) => say({ room, under: "room", mine, searching: false });
export const leaveRoom = () => {
  say(null);
  closeDesk();
};
/** Another is its host now, and the reader stays in it. */
export const handedOver = () => {
  if (now) say({ ...now, mine: false });
};
export const roomNow = (): OpenRoom | null => now;
/** What its server says of a real room, over what whoever opened it knew (roomAsOpened). */
export function foundOut(id: string, room: Partial<FollowedRoom>, mine: boolean) {
  if (now?.room.id !== id) return;
  const news = (Object.keys(room) as (keyof FollowedRoom)[]).some((key) => JSON.stringify(room[key]) !== JSON.stringify(now?.room[key]));
  if (news || now.mine !== mine) say({ ...now, room: news ? { ...now.room, ...room } : now.room, mine });
}
export const showUnder = (under: Under) => {
  if (now && now.under !== under) say({ ...now, under });
};
export const searchRoom = (searching: boolean) => {
  if (now && now.searching !== searching) say({ ...now, searching });
};

const listen = (read: () => void) => {
  readers.add(read);
  return () => {
    readers.delete(read);
  };
};

export function usePhoneRoom(): OpenRoom | null {
  return useSyncExternalStore(
    listen,
    () => now,
    () => null
  );
}
export const useRoomShown = (): boolean =>
  useSyncExternalStore(
    listen,
    () => shown,
    () => false
  );

/** Where the tabs under a room's video start: the front page's own tabs do there
 *  (home.module.css: the top row and the balance, the carousel, 6 of air). The
 *  token page starts at it too while a room is on (phoneToken.module.css .root). */
const FLOOR = "--room-floor";
const FLOOR_AT = "calc(159px + (100vw - 32px) * 150 / 358)";
/** The top of what the phone shows: its keyboard moves the page up under it. */
const TOP = "--room-top";
/** Where a drawer starts that leaves the video in sight: on the panel's own edge. */
export const UNDER_VIDEO = "calc(var(--room-top, 0px) + var(--room-floor) - 12px)";

/** The keyboard is up for the room's own box: the video gives way until the last
 *  two things said stand over the box, and no further than a strip. */
const SAID = 174;
const STRIP = 190;

/** Four cameras stand side by side then, not two by two. */
export const isStrip = (typing: { height: number } | null) => typing !== null && typing.height - SAID < 232;

export function placeRoom(typing: { top: number; height: number } | null) {
  const { style, dataset } = document.documentElement;
  dataset.liveRoom = "";
  style.setProperty(TOP, `${typing?.top ?? 0}px`);
  style.setProperty(FLOOR, typing ? `min(${FLOOR_AT}, ${Math.max(STRIP, typing.height - SAID)}px)` : FLOOR_AT);
  show(true);
}

export function clearRoom() {
  const { style, dataset } = document.documentElement;
  delete dataset.liveRoom;
  style.removeProperty(TOP);
  style.removeProperty(FLOOR);
  show(false);
}

/** The chart of a token's and a perp's page: lower under a room's video, so that
 *  the whole of it stands over the Buy bar. The one linked to the room (`linked`) has
 *  no price row over it and takes all there is: from the room's tabs (47), the token
 *  row (63) and the air under it (8), to where the Buy bar's own dark begins (114 off
 *  the bottom). */
const AROUND_LINKED = 47 + 63 + 8 + 114;
const LEAST_LINKED = 150;
export function useChartHeight(linked = false): number {
  const under = usePhoneRoom() !== null;
  const [tall, setTall] = useState(LEAST_LINKED);
  useLayoutEffect(() => {
    if (!linked) return;
    const measure = () => {
      const floor = 159 + ((window.innerWidth - 32) * 150) / 358;
      setTall(Math.max(LEAST_LINKED, Math.round(window.innerHeight - floor - AROUND_LINKED)));
    };
    measure();
    window.addEventListener("resize", measure);
    return () => window.removeEventListener("resize", measure);
  }, [linked]);
  return linked ? tall : under ? 186 : 281;
}
