// Create a co-host invitation (creator only).
// Broadcasts the invite to the target user via Supabase Realtime.
import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { requireUser } from "@/lib/auth";
import { supabaseAdmin } from "@/lib/supabase/server";

const Schema = z.object({
  userId: z.string().min(1),
});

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
  const { id } = await params;
  const stream = await prisma.stream.findUnique({
    where: { id },
    include: { hosts: true },
  });
  if (!stream) return NextResponse.json({ error: "NOT_FOUND" }, { status: 404 });
  if (stream.creatorId !== me.id)
    return NextResponse.json({ error: "FORBIDDEN" }, { status: 403 });
  if (stream.hosts.length >= 4)
    return NextResponse.json({ error: "MAX_HOSTS_REACHED" }, { status: 400 });

  // Malformed or invalid bodies are the client's fault — surface a 400
  // instead of letting the ZodError bubble up as an opaque 500.
  let userId: string;
  try {
    ({ userId } = Schema.parse(await req.json()));
  } catch {
    return NextResponse.json({ error: "INVALID_BODY" }, { status: 400 });
  }
  if (userId === me.id)
    return NextResponse.json({ error: "Cannot invite yourself" }, { status: 400 });

  // A userId that names nobody used to reach the upsert and fail its foreign
  // key as an opaque 500. Same existence check the moderation route runs.
  const invitee = await prisma.user.findUnique({
    where: { id: userId },
    select: { id: true },
  });
  if (!invitee)
    return NextResponse.json({ error: "USER_NOT_FOUND" }, { status: 404 });

  // Skip if already a host
  const alreadyHost = stream.hosts.some((h) => h.userId === userId);
  if (alreadyHost)
    return NextResponse.json({ error: "ALREADY_HOST" }, { status: 400 });

  // ONE row per (stream, invitee) — a re-invite revives the same row back to
  // PENDING with a fresh createdAt instead of stacking a new row next to the
  // old terminal one (the old status-in-unique design crashed with P2002 on
  // repeat invite→decline cycles). Idempotent: re-inviting while already
  // PENDING just refreshes the timestamp/inviter.
  //
  // Deliberately NO relation `include` here: any nested read disqualifies
  // Prisma's native `INSERT ... ON CONFLICT DO UPDATE` and silently falls
  // back to the emulated find-then-create upsert, whose create branch races
  // under a double-clicked Invite (first-ever row) and throws the very P2002
  // this redesign exists to kill. Verified against this schema: no include →
  // one atomic ON CONFLICT statement. The broadcast below only needs the
  // inviter (= the authenticated caller) and the stream title (already
  // loaded by the findUnique above), so nothing is lost.
  const invite = await prisma.coHostInvite.upsert({
    where: {
      streamId_invitedUserId: { streamId: id, invitedUserId: userId },
    },
    update: {
      invitedById: me.id,
      status: "PENDING",
      createdAt: new Date(),
      respondedAt: null,
    },
    create: {
      streamId: id,
      invitedById: me.id,
      invitedUserId: userId,
      status: "PENDING",
    },
  });

  // Real-time delivery to target user's personal channel
  await supabaseAdmin
    .channel(`cohost:user:${userId}`)
    .send({
      type: "broadcast",
      event: "invite",
      payload: {
        id: invite.id,
        streamId: invite.streamId,
        // Title comes from the findUnique above; the inviter IS the
        // authenticated caller — same fields the old relation include
        // selected, without forfeiting the atomic upsert.
        streamTitle: stream.title,
        invitedBy: {
          id: me.id,
          username: me.username,
          displayName: me.displayName,
          avatarUrl: me.avatarUrl,
        },
      },
    })
    .catch(() => {});

  return NextResponse.json({ invite });
}
