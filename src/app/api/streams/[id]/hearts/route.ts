// Hearts — bursting taps from viewers, aggregated per (stream, sender).
//
// POST { count } increments the sender's row by up to a clamped batch
// (50 per request) and returns the new stream-wide total. The hearts UI
// debounces several taps into one POST so spamming the button doesn't
// hammer the server.
//
// GET returns the current total — used by the live-space page to seed
// initial state in case the page wasn't server-rendered with it.
import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { requireUser, getCurrentUser } from "@/lib/auth";
import { supabaseAdmin } from "@/lib/supabase/server";
import { checkStreamAccess } from "@/lib/streams/access";
import { rateLimit, rateLimited } from "@/lib/rateLimit";

// ── ANTI-FARM BOUNDS ──
// Hearts SENT mint Diamond points (points.ts: POINTS.HEARTS_SENT_PER_25 per
// 25 hearts, summed over StreamHeart.count), and this route was the only
// gate: any stream (ended, or your own), any rate, no ceiling. The bounds
// live here, at the write, so the points formula is untouched:
//   • only LIVE streams, never one you're barred from; your own room's
//     hearts animate but never count;
//   • a request rate a human's debounced taps never reach;
//   • a per-(stream, sender) ceiling on the COUNTED total — further taps
//     still animate for the room, they just stop accruing. Since a sender can
//     only earn on other people's live rooms, the farmable total is bounded by
//     the live rooms that exist × this ceiling.
const MAX_COUNTED_HEARTS_PER_STREAM = 1_000;
const HEART_POSTS_PER_MINUTE = 40;

const PostSchema = z.object({
  count: z.number().int().min(1).max(50),
});

async function streamTotal(streamId: string): Promise<number> {
  const agg = await prisma.streamHeart.aggregate({
    where: { streamId },
    _sum: { count: true },
  });
  return agg._sum.count ?? 0;
}

export async function GET(
  _: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const me = await getCurrentUser();
  const { id } = await params;
  const total = await streamTotal(id);
  // Also return the viewer's own contribution so the client can decide
  // whether the next tap will cross a 25-heart milestone (UI feedback).
  let mine = 0;
  if (me) {
    const row = await prisma.streamHeart.findUnique({
      where: { streamId_senderId: { streamId: id, senderId: me.id } },
    });
    mine = row?.count ?? 0;
  }
  return NextResponse.json({ total, mine });
}

export async function POST(
  req: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  let me;
  try {
    me = await requireUser();
  } catch {
    return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });
  }
  const { id: streamId } = await params;
  // Malformed or invalid bodies are the client's fault — surface a 400
  // instead of letting the ZodError bubble up as an opaque 500.
  let count: number;
  try {
    ({ count } = PostSchema.parse(await req.json()));
  } catch {
    return NextResponse.json({ error: "INVALID_BODY" }, { status: 400 });
  }

  // A streamId that doesn't exist would fail the create branch below on the
  // foreign key (P2003) and surface as an opaque 500 — check first so the
  // caller gets a 404 it can act on.
  const stream = await prisma.stream.findUnique({
    where: { id: streamId },
    select: { id: true, status: true, creatorId: true },
  });
  if (!stream) {
    return NextResponse.json({ error: "STREAM_NOT_FOUND" }, { status: 404 });
  }
  if (stream.status !== "LIVE") {
    return NextResponse.json({ error: "STREAM_NOT_LIVE" }, { status: 409 });
  }
  // A host hearting their own room still animates for the room (the
  // broadcast below) but never counts — self-hearting is not engagement.
  const selfHeart = stream.creatorId === me.id;
  const gate = await rateLimit(`stream-hearts:${me.id}`, {
    max: HEART_POSTS_PER_MINUTE,
    windowMs: 60_000,
  });
  if (!gate.ok) return rateLimited(gate.retryAfterMs);
  // Same room gate as chat: banned / not-admitted viewers can't heart.
  const access = await checkStreamAccess(streamId, me);
  if (!access.ok) {
    return NextResponse.json(access.body, { status: access.status });
  }

  // Clamp the COUNTED increment to the per-stream ceiling. Upsert with an
  // atomic increment so concurrent POSTs from the same viewer can't lose
  // hearts; a final clamp absorbs any overshoot from a concurrent race.
  const existing = await prisma.streamHeart.findUnique({
    where: { streamId_senderId: { streamId, senderId: me.id } },
    select: { count: true },
  });
  const counted = selfHeart
    ? 0
    : Math.max(
        0,
        Math.min(count, MAX_COUNTED_HEARTS_PER_STREAM - (existing?.count ?? 0))
      );
  let mine = existing?.count ?? 0;
  if (counted > 0) {
    const row = await prisma.streamHeart.upsert({
      where: { streamId_senderId: { streamId, senderId: me.id } },
      create: { streamId, senderId: me.id, count: counted },
      update: { count: { increment: counted } },
    });
    mine = row.count;
    if (mine > MAX_COUNTED_HEARTS_PER_STREAM) {
      await prisma.streamHeart.updateMany({
        where: {
          streamId,
          senderId: me.id,
          count: { gt: MAX_COUNTED_HEARTS_PER_STREAM },
        },
        data: { count: MAX_COUNTED_HEARTS_PER_STREAM },
      });
      mine = MAX_COUNTED_HEARTS_PER_STREAM;
    }
  }

  const total = await streamTotal(streamId);

  // Broadcast for hearts visual + counter sync. The payload carries the
  // delta so receivers can both spawn the right number of hearts and
  // update their counter without a round-trip.
  supabaseAdmin
    .channel(`stream:${streamId}:reactions`)
    .send({
      type: "broadcast",
      event: "room_heart",
      payload: { count, total, senderId: me.id },
    })
    .catch(() => {});

  return NextResponse.json({ total, mine, delta: count });
}
