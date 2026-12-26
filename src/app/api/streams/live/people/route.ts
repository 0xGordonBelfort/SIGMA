// GET /api/streams/live/people?ids=a,b,c: which of these people are in a live
// room right now, and which of them host it. The phone draws it around their
// picture (founder, 2026-12-26: "to let [people] on the timeline know they are
// in a live room").
//
// It is asked about the people on the screen and answers about them alone. The
// rooms are the ones /api/streams/live lists, by its rules: real rooms, the Demo
// switch's own for a reader who has it on, and nothing of a room that is the
// server's (its LiveKit name) in the answer. They are the same for every reader,
// so one read serves all of them for a few seconds.

import { NextResponse } from "next/server";
import { getDemoMode } from "@/lib/demoModeServer";
import { FAKE_LIVE_SPACES } from "@/lib/fake-live-spaces";
import { prisma } from "@/lib/prisma";
import { canonicalDemoHost } from "@/lib/streams/demoHosts";
import { DEMO_ROOM_ID_PREFIXES, TEST_AUDIO_SPACE_ID, isListableStreamId } from "@/lib/streams/demoRoomIds";
import { liveAmong, type LiveRoomNow } from "@/lib/streams/livePeople";
import { listParticipantsCached } from "@/lib/streams/liveParticipantsCache";

const ROOMS_MS = 10_000;
/** LiveKit answers within this, or who was inside at the last read is. */
const INSIDE_MS = 1_500;
const MOST_ASKED = 100;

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

async function readRooms(): Promise<LiveRoomNow[]> {
  const rows = (
    await prisma.stream.findMany({
      where: { status: "LIVE", NOT: [...DEMO_ROOM_ID_PREFIXES.map((p) => ({ id: { startsWith: p } })), { id: TEST_AUDIO_SPACE_ID }] },
      select: {
        id: true,
        title: true,
        backgroundUrl: true,
        roomName: true, // the server's own: who is inside is asked of it
        creator: { select: { id: true, username: true, displayName: true, avatarUrl: true } },
        hosts: { select: { userId: true } },
      },
      orderBy: { startedAt: { sort: "desc", nulls: "last" } },
      take: 50,
    })
  ).filter((r) => isListableStreamId(r.id));
  const inside = await Promise.all(rows.map(insideOf));
  lastInside = new Map(rows.map((r, i) => [r.id, inside[i]]));
  return rows.map((r, i) => ({
    id: r.id,
    title: r.title,
    backgroundUrl: r.backgroundUrl,
    creator: r.creator,
    hosts: [r.creator.id, ...r.hosts.map((h) => h.userId)],
    inside: inside[i],
  }));
}

let kept: { at: number; rooms: Promise<LiveRoomNow[]> } | null = null;

function roomsNow(): Promise<LiveRoomNow[]> {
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

const sampleRooms = (demo: boolean): LiveRoomNow[] =>
  (demo ? FAKE_LIVE_SPACES : []).map((f) => {
    const { id, username, displayName, avatarUrl } = canonicalDemoHost(f.creator.username, f.creator);
    return {
      id: f.id,
      title: f.title,
      backgroundUrl: f.backgroundUrl,
      creator: { id, username, displayName, avatarUrl },
      hosts: [id, ...f.hosts.map((h) => canonicalDemoHost(h.username, h).id)],
      inside: (SAMPLE_INSIDE[f.id] ?? []).map((handle) => canonicalDemoHost(handle).id),
    };
  });

export async function GET(req: Request) {
  const ids = (new URL(req.url).searchParams.get("ids") ?? "").split(",").filter(Boolean).slice(0, MOST_ASKED);
  if (ids.length === 0) return NextResponse.json({});
  const [rooms, demo] = await Promise.all([roomsNow(), getDemoMode()]);
  return NextResponse.json(liveAmong([...rooms, ...sampleRooms(demo)], ids));
}
