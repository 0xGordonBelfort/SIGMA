// End the space — creator only
import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireUser } from "@/lib/auth";
import { supabaseAdmin } from "@/lib/supabase/server";
import { onStreamEnded } from "@/lib/max/bot-lifecycle";
import { stopStreamEgress } from "@/lib/streams/egress";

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
  stopStreamEgress(id).catch(() => {});

  return NextResponse.json({ ok: true });
}
