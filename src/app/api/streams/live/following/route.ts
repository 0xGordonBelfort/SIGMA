// GET /api/streams/live/following: the live rooms of the people the reader follows,
// for the bubble in the phone's top row (founder, 2026-12-27: "When users are live
// that you follow they will appear like this live bubble"). Live is hosting or
// co-hosting; whoever only listens is not.
//
// The rooms are liveRoomsNow's. Nobody live: nothing is asked of the database. With
// the Demo switch on, three of its rooms follow the real ones.

import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { getDemoMode } from "@/lib/demoModeServer";
import { prisma } from "@/lib/prisma";
import { followedRooms, listenersOf, type FollowedRoom, type RoomPerson } from "@/lib/streams/followedRooms";
import { liveRoomsNow, sampleRoomsNow } from "@/lib/streams/liveRoomsNow";

/** The sample rooms whose hosts the reader "follows". */
const SAMPLE_FOLLOWS = ["shippingdaily", "junodelta", "kirawave"];

async function ofReader(me: string): Promise<FollowedRoom[]> {
  const rooms = await liveRoomsNow();
  if (rooms.length === 0) return [];
  const live = [...new Set(rooms.flatMap((r) => [...r.hosts.map((h) => h.id), ...r.inside]))];
  const rows = await prisma.follow.findMany({ where: { followerId: me, followingId: { in: live } }, select: { followingId: true } });
  const follows = new Set(rows.map((r) => r.followingId));
  const mine = rooms.filter((r) => r.hosts.some((h) => follows.has(h.id)));
  // A room of one host has a listener beside them.
  const beside = mine.flatMap((r) => (r.hosts.length > 1 ? [] : listenersOf(r.inside, r.hosts[0].id, follows).slice(0, 1)));
  const people: RoomPerson[] = beside.length
    ? await prisma.user.findMany({ where: { id: { in: beside } }, select: { id: true, username: true, displayName: true, avatarUrl: true } })
    : [];
  return followedRooms(mine, follows, new Map(people.map((p) => [p.id, p])));
}

function ofSamples(demo: boolean): FollowedRoom[] {
  const { rooms, inside } = sampleRoomsNow(demo);
  const follows = new Set(rooms.map((r) => r.room.creator).filter((c) => SAMPLE_FOLLOWS.includes(c.username)).map((c) => c.id));
  return followedRooms(rooms, follows, new Map(inside.map((p) => [p.id, p])));
}

export async function GET() {
  const [me, demo] = await Promise.all([getCurrentUser(), getDemoMode()]);
  return NextResponse.json({ rooms: me ? [...(await ofReader(me.id)), ...ofSamples(demo)] : [] });
}
