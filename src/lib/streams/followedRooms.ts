// The live rooms of the people a reader follows, for the bubble in the phone's top
// row (founder, 2026-12-27: "When users are live that you follow they will appear
// like this live bubble"). Pure: followedRooms.check.ts runs it.

import type { LiveRoomOf } from "./livePeople";

/** Where a phone reads them: `{ rooms }`. */
export const FOLLOWED_ROOMS = "/api/streams/live/following";

/** Somebody in a room, as far as a picture and a name go. */
export interface RoomPerson {
  id: string;
  username: string;
  displayName: string | null;
  avatarUrl: string | null;
}

/** A live room as it stands (liveRoomsNow.ts). */
export interface RoomNow {
  room: LiveRoomOf;
  /** Its host first, then its co-hosts. */
  hosts: readonly RoomPerson[];
  /** Everybody signed in who is inside, the hosts among them. */
  inside: readonly string[];
  /** A sample room's own count; a real one is counted. */
  listening?: number;
}

/** A room somebody the reader follows is live in. */
export interface FollowedRoom extends LiveRoomOf {
  /** Who of them it is: its host, or else a co-host. */
  who: RoomPerson;
  /** The second picture, behind the first. */
  beside: RoomPerson | null;
  /** Everybody in it but `who`. */
  others: number;
}

/** Of these rooms, the ones somebody the reader follows is live in: the rooms they
 *  host before the ones they co-host, the fullest first. `beside` is another host,
 *  or a listener the reader follows, or any listener: one of those in `known`. */
export function followedRooms(
  rooms: readonly RoomNow[],
  follows: ReadonlySet<string>,
  known: ReadonlyMap<string, RoomPerson> = new Map()
): FollowedRoom[] {
  const mine = rooms.flatMap(({ room, hosts, inside, listening }) => {
    const at = hosts.findIndex((h) => follows.has(h.id));
    if (at < 0) return [];
    const who = hosts[at];
    const listener = listenersOf(inside, who.id, follows).find((id) => known.has(id));
    return [
      {
        at,
        room: {
          ...room,
          who,
          beside: hosts.find((h) => h.id !== who.id) ?? (listener ? (known.get(listener) ?? null) : null),
          others: listening ?? inside.filter((id) => id !== who.id).length,
        },
      },
    ];
  });
  return mine.sort((a, b) => Math.sign(a.at) - Math.sign(b.at) || b.room.others - a.room.others).map((m) => m.room);
}

/** Read again, they come the fullest first again. In front of the reader, who may be swiping
 *  through them, each keeps its place and the new ones come after. */
export function inPlace(seen: readonly FollowedRoom[], now: readonly FollowedRoom[]): FollowedRoom[] {
  const at = new Map(seen.map((room, i) => [room.id, i]));
  const placeOf = (room: FollowedRoom) => at.get(room.id) ?? seen.length;
  return [...now].sort((a, b) => placeOf(a) - placeOf(b));
}

/** Who may stand beside the host: the ones the reader follows first. */
export function listenersOf(inside: readonly string[], who: string, follows: ReadonlySet<string>): string[] {
  const all = inside.filter((id) => id !== who);
  return [...all.filter((id) => follows.has(id)), ...all.filter((id) => !follows.has(id))];
}

/** What it says after the name, the figure and its word. Null in a room of one. */
export function othersWords(others: number): { count: string; word: string } | null {
  if (others <= 0) return null;
  const count = `+${others < 10_000 ? others.toLocaleString("en-US") : `${Math.floor(others / 1000)}K`}`;
  return { count, word: others === 1 ? "other" : "others" };
}
