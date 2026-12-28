// GET /api/streams/live/grid: what stands under Live on the phone's home page
// (components/feed/phone/LiveGrid), read when that tab is opened: the rooms that are on, the
// clips, and the rooms that are over.
//
// It is the Live page's own answer (livePageData), with each room in it once.

import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { getDemoMode } from "@/lib/demoModeServer";
import { getLivePageData } from "@/lib/streams/livePageData";
import type { LiveGridData, LiveStreamCardVM } from "@/lib/streams/liveTypes";

export async function GET() {
  const [me, demo] = await Promise.all([getCurrentUser(), getDemoMode()]);
  if (!me) return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });
  const page = await getLivePageData(me.id, { demo });
  // Its rows hold the recordings of rooms that are over as well. Those are `past`.
  const on = (cards: LiveStreamCardVM[] | undefined) => (cards ?? []).filter((c) => c.isLive !== false);
  const row = (key: string) => page.sections.find((s) => s.key === key)?.items;
  const grid: LiveGridData = {
    failed: page.failed,
    rooms: on(row("most-viewers")),
    tokens: on(row("token-lives")).map((c) => c.id),
    creators: on(page.following).map((c) => c.id),
    clips: page.clips,
    past: page.replays,
  };
  return NextResponse.json(grid);
}
