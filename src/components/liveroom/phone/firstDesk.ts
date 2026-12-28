// A room as whoever opened it knew it, before anything of it has been read: its card, its row in
// a list, an invitation with no more than its id. A real one's engine puts what the server says
// over this (real/RealRoom); a sample one has its people already (roomCast.ts).

import { demoRoomHandle } from "@/lib/streams/demoRoomIds";
import type { FollowedRoom } from "@/lib/streams/followedRooms";
import type { LiveRoomMeta } from "../LiveRoomController";
import { REAL, type Desk } from "./roomDesk";

export function roomAsOpened(id: string, meta: LiveRoomMeta | undefined): FollowedRoom {
  const username = meta?.hostUsername ?? demoRoomHandle(id) ?? "";
  const name = meta?.hostName ?? null;
  const creator = { id: meta?.hostUserId ?? username, username, displayName: name === username ? null : name, avatarUrl: meta?.hostAvatarUrl ?? null };
  return { id, title: meta?.title ?? "Live room", backgroundUrl: meta?.backgroundUrl ?? null, creator, who: creator, beside: null, others: meta?.listenerCount ?? 0 };
}

/** The picture its host put on it. Without one its row has their profile picture there, or their
 *  banner (api/streams), which is no graphic of the room's. */
export const graphicOf = (backgroundUrl: string | null, host: { avatarUrl: string | null; bannerUrl?: string | null } | null): string | null =>
  backgroundUrl && backgroundUrl !== host?.avatarUrl && backgroundUrl !== host?.bannerUrl ? backgroundUrl : null;

/** Its host on the stage, everybody else a number, and nothing said yet. */
export function firstDesk({ id, creator, others, backgroundUrl }: FollowedRoom, mine: boolean): Desk {
  const host = mine || !creator.username ? [] : [{ id: creator.id, username: creator.username, name: creator.displayName, avatarUrl: creator.avatarUrl, badges: [], role: "host" as const, live: false, hand: false, video: "none" as const, followsYou: false }];
  return {
    room: id,
    can: REAL,
    ready: false,
    shut: null,
    sound: true,
    graphic: graphicOf(backgroundUrl, creator),
    seats: host,
    more: Math.max(0, others + (mine ? 0 : 1) - host.length),
    you: { role: mine ? "host" : "listener", live: false, hand: false, video: "none" },
    linked: null,
    pins: [],
    hushed: null,
    stage: [],
    answering: 0,
    pilot: { on: false, aloud: false, knows: "" },
    paid: [],
    paying: false,
  };
}
