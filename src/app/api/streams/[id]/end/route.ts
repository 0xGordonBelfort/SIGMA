// End the space — creator only
import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireUser } from "@/lib/auth";
import { supabaseAdmin } from "@/lib/supabase/server";
import { onStreamEnded } from "@/lib/max/bot-lifecycle";
import { stopStreamEgress } from "@/lib/streams/egress";
import { endLiveKitRoom } from "@/lib/livekit";

export async function POST(
  _: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  let me;
  try {
    me = await requireUser();
  } catch {
    return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });
  }

  const { id } = await params;
  const stream = await prisma.stream.findUnique({ where: { id } });
  if (!stream) return NextResponse.json({ error: "NOT_FOUND" }, { status: 404 });
  if (stream.creatorId !== me.id)
    return NextResponse.json({ error: "FORBIDDEN" }, { status: 403 });

  // Already over: answer ok and change nothing. A second End (a reopened
  // stale room, a double submit) used to overwrite endedAt with the later
  // tap and re-run the broadcast and LiveKit teardown.
  if (stream.status === "ENDED")
    return NextResponse.json({ ok: true, alreadyEnded: true });

  await prisma.stream.update({
    where: { id },
    data: { status: "ENDED", endedAt: new Date() },
  });

  // Tell every connected client to disconnect / navigate away
  await supabaseAdmin
    .channel(`stream:${id}`)
    .send({ type: "broadcast", event: "ended", payload: {} })
    .catch(() => {});

  // Stop the Max-bot if one is in the room. Idempotent — no-op when
  // the bot wasn't running (coPilot was off OR a previous stop
  // already ran). Fire-and-forget for the same reason as the spawn
  // hook: the human side of "stream ended" shouldn't block on it.
  onStreamEnded(id).catch(() => {});

  // Stop the live HLS egress (and clear hlsUrl). Same fire-and-forget
  // rationale — a hung egress stop must not block the host ending the space.
  //
  // …then CLOSE THE LIVEKIT ROOM. Ending a space used to leave the room
  // running until LiveKit's own empty-timeout, so anyone still connected kept
  // publishing to everyone else in a space the app already considered over —
  // the broadest revoke hole there was. The broadcast above only asks clients
  // to leave; deleteRoom makes them.
  //
  // CHAINED after the egress stop, not fired alongside it: deleting the room
  // out from under a running egress can land it in EGRESS_ABORTED instead of
  // EGRESS_COMPLETE, and that terminal webhook is what records the replay URL.
  stopStreamEgress(id)
    .catch(() => {})
    .then(() => endLiveKitRoom(stream.roomName, "streams/end"))
    .catch(() => {});

  return NextResponse.json({ ok: true });
}
