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
    select: { id: true },
  });
  if (!stream) {
    return NextResponse.json({ error: "STREAM_NOT_FOUND" }, { status: 404 });
  }

  // Upsert with an atomic increment so concurrent POSTs from the same
  // viewer can't lose hearts.
  const row = await prisma.streamHeart.upsert({
    where: { streamId_senderId: { streamId, senderId: me.id } },
    create: { streamId, senderId: me.id, count },
    update: { count: { increment: count } },
  });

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

  return NextResponse.json({ total, mine: row.count, delta: count });
}
