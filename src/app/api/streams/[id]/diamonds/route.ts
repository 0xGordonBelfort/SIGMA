// Diamonds — earned when a viewer hearts a stream (one per heart tap), aggregated
// per (stream, sender). Mirrors the hearts endpoint.
//
// POST { count } increments the sender's row by a clamped batch (50 max) and
// returns the new stream-wide total. GET returns the current total — used to seed
// initial state where the page wasn't server-rendered with it.
import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { requireUser, getCurrentUser } from "@/lib/auth";
import { supabaseAdmin } from "@/lib/supabase/server";

const PostSchema = z.object({
  count: z.number().int().min(1).max(50),
});

async function streamTotal(streamId: string): Promise<number> {
  const agg = await prisma.streamDiamond.aggregate({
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
  let mine = 0;
  if (me) {
    const row = await prisma.streamDiamond.findUnique({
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

  // Upsert with an atomic increment so concurrent POSTs from the same viewer
  // can't lose diamonds.
  const row = await prisma.streamDiamond.upsert({
    where: { streamId_senderId: { streamId, senderId: me.id } },
    create: { streamId, senderId: me.id, count },
    update: { count: { increment: count } },
  });

  const total = await streamTotal(streamId);

  // Broadcast for diamond counter sync, alongside the hearts reaction channel.
  supabaseAdmin
    .channel(`stream:${streamId}:reactions`)
    .send({
      type: "broadcast",
      event: "room_diamond",
      payload: { count, total, senderId: me.id },
    })
    .catch(() => {});

  return NextResponse.json({ total, mine: row.count, delta: count });
}
