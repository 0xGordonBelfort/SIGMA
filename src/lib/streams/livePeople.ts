// Who is in a live room, for the border on their picture (founder, 2026-12-26).
// Pure: the rooms come from /api/streams/live/people, and livePeople.check.ts
// runs it.

/** What opening the room takes. */
export interface LiveRoomOf {
  id: string;
  title: string;
  backgroundUrl: string | null;
  creator: { id: string; username: string; displayName: string | null; avatarUrl: string | null };
}

export interface LiveRoomNow extends LiveRoomOf {
  /** Its host and its co-hosts. */
  hosts: readonly string[];
  /** Everybody signed in who is inside, the hosts among them. */
  inside: readonly string[];
}

/** Where somebody is, and whether it is theirs to host. */
export interface LiveAt {
  host: boolean;
  room: LiveRoomOf;
}

/** By the person's id. Whoever is not in it is not in a live room. */
export type LivePeople = Readonly<Record<string, LiveAt>>;

/** Of these people, who is in one of these rooms. Hosting one comes before
 *  listening in another. */
export function liveAmong(rooms: readonly LiveRoomNow[], ids: readonly string[]): LivePeople {
  const asked = new Set(ids);
  const found: Record<string, LiveAt> = {};
  for (const { hosts, inside, ...room } of rooms) {
    for (const id of hosts) if (asked.has(id) && !found[id]?.host) found[id] = { host: true, room };
    for (const id of inside) if (asked.has(id) && !found[id]) found[id] = { host: false, room };
  }
  return found;
}
