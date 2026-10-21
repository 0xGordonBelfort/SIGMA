// GET /api/frats/[id] — one frat with its roster, for the /sq/[id] room
// and the Frat Profile page. Public read (the room's members-only wall is
// a UI/membership concern; the frat's existence and roster are board-
// public exactly like the leaderboard rows).

import { NextResponse } from "next/server";
import { readFratWithRoster } from "@/lib/frats/read";
import { serializeFrat } from "@/lib/frats/serialize";

export const dynamic = "force-dynamic";

export async function GET(
  _req: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params;
  if (!id || id.length > 128) {
    return NextResponse.json({ ok: false, error: "BAD_ID" }, { status: 400 });
  }

  // The frat row, its roster and the members' accounts from ONE committed
  // snapshot (lib/frats/read): the room header's member count and the
  // profile's payouts state never mix a roster from before a Kick, Ban,
  // Leave or roster save with one from after it. Each of those commits
  // whole — Leave's payoutsEnabled correction with its removal — so the
  // snapshot never shows a roster beside a payouts flag it no longer earns.
  const frat = await readFratWithRoster(id);
  if (!frat) {
    return NextResponse.json({ ok: false, error: "NOT_FOUND" }, { status: 404 });
  }

  return NextResponse.json({ ok: true, frat: serializeFrat(frat) });
}
