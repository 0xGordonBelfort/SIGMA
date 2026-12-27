// GET /api/streams/live/people?ids=a,b,c: which of these people are in a live
// room right now, and which of them host it. The phone draws it around their
// picture (founder, 2026-12-26: "to let [people] on the timeline know they are
// in a live room").
//
// It is asked about the people on the screen and answers about them alone. The
// rooms are liveRoomsNow's.

import { NextResponse } from "next/server";
import { getDemoMode } from "@/lib/demoModeServer";
import { liveAmong } from "@/lib/streams/livePeople";
import { liveRoomsNow, sampleRoomsNow } from "@/lib/streams/liveRoomsNow";

const MOST_ASKED = 100;

export async function GET(req: Request) {
  const ids = (new URL(req.url).searchParams.get("ids") ?? "").split(",").filter(Boolean).slice(0, MOST_ASKED);
  if (ids.length === 0) return NextResponse.json({});
  const [rooms, demo] = await Promise.all([liveRoomsNow(), getDemoMode()]);
  const all = [...rooms, ...sampleRoomsNow(demo).rooms];
  return NextResponse.json(liveAmong(all.map(({ room, hosts, inside }) => ({ ...room, hosts: hosts.map((h) => h.id), inside })), ids));
}
