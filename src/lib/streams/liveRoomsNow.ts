// The live rooms right now, with who hosts them and who is inside: what
// /api/streams/live/people (the border on a picture) and /api/streams/live/following
// (the bubble in the phone's top row) are answered from.
//
// They are the ones /api/streams/live lists, by its rules: real rooms, the Demo
// switch's own for a reader who has it on, and nothing of a room that is the server's
// (its LiveKit name). They are the same for every reader, so one read serves all of
// them for a few seconds.
import "server-only";

import { FAKE_LIVE_SPACES } from "@/lib/fake-live-spaces";
import { prisma } from "@/lib/prisma";
import { canonicalDemoHost } from "./demoHosts";
import { DEMO_ROOM_ID_PREFIXES, TEST_AUDIO_SPACE_ID, isListableStreamId } from "./demoRoomIds";
import type { RoomNow, RoomPerson } from "./followedRooms";
import { listParticipantsCached } from "./liveParticipantsCache";

const ROOMS_MS = 10_000;
/** LiveKit answers within this, or who was inside at the last read is. */
const INSIDE_MS = 1_500;

let lastInside: ReadonlyMap<string, readonly string[]> = new Map();

async function insideOf(room: { id: string; roomName: string }): Promise<readonly string[]> {
  let late: ReturnType<typeof setTimeout> | undefined;
  const now = listParticipantsCached(room.roomName).then(
    (all) => all.flatMap((p) => (p.userId ? [p.userId] : [])),
    () => null
  );
  const given = await Promise.race([now, new Promise<null>((done) => (late = setTimeout(done, INSIDE_MS, null)))]);
  clearTimeout(late);
  return given ?? lastInside.get(room.id) ?? [];
}

const PERSON = { select: { id: true, username: true, displayName: true, avatarUrl: true } } as const;

async function readRooms(): Promise<RoomNow[]> {
  const rows = (
    await prisma.stream.findMany({
      where: { status: "LIVE", NOT: [...DEMO_ROOM_ID_PREFIXES.map((p) => ({ id: { startsWith: p } })), { id: TEST_AUDIO_SPACE_ID }] },
      select: {
        id: true,
        title: true,
        backgroundUrl: true,
        roomName: true, // the server's own: who is inside is asked of it
        creator: PERSON,
        hosts: { select: { user: PERSON } },
      },
      orderBy: { startedAt: { sort: "desc", nulls: "last" } },
      take: 50,
    })
  ).filter((r) => isListableStreamId(r.id));
  const inside = await Promise.all(rows.map(insideOf));
  lastInside = new Map(rows.map((r, i) => [r.id, inside[i]]));
  return rows.map((r, i) => ({
    room: { id: r.id, title: r.title, backgroundUrl: r.backgroundUrl, creator: r.creator },
    hosts: [r.creator, ...r.hosts.map((h) => h.user).filter((h) => h.id !== r.creator.id)],
    inside: inside[i],
  }));
}

let kept: { at: number; rooms: Promise<RoomNow[]> } | null = null;

export function liveRoomsNow(): Promise<RoomNow[]> {
  if (kept && Date.now() - kept.at < ROOMS_MS) return kept.rooms;
  const read = { at: Date.now(), rooms: readRooms() };
  kept = read;
  read.rooms.catch(() => {
    if (kept === read) kept = null;
  });
  return read.rooms;
}

/** Two of the sample people listen in the sample rooms. */
const SAMPLE_INSIDE: Readonly<Record<string, readonly string[]>> = {
  __fake_camera_on__: ["tobimakes"],
  __fake_alpha_chat__: ["leofounder"],
};

const person = (username: string, given?: Parameters<typeof canonicalDemoHost>[1]): RoomPerson => {
  const { id, displayName, avatarUrl } = canonicalDemoHost(username, given);
  return { id, username, displayName, avatarUrl };
};

/** The Demo switch's own rooms, and who is known to be inside them. */
export function sampleRoomsNow(demo: boolean): { rooms: RoomNow[]; inside: RoomPerson[] } {
  if (!demo) return { rooms: [], inside: [] };
  const inside = Object.values(SAMPLE_INSIDE).flat().map((handle) => person(handle));
  const rooms = FAKE_LIVE_SPACES.map((f) => {
    const creator = person(f.creator.username, f.creator);
    const handles = SAMPLE_INSIDE[f.id] ?? [];
    return {
      room: { id: f.id, title: f.title, backgroundUrl: f.backgroundUrl, creator },
      hosts: [creator, ...f.hosts.map((h) => person(h.username, h))],
      inside: inside.filter((p) => handles.includes(p.username)).map((p) => p.id),
      listening: f.listenerCount,
    };
  });
  return { rooms, inside };
}
