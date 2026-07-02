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

  // Skip if already a host
  const alreadyHost = stream.hosts.some((h) => h.userId === userId);
  if (alreadyHost)
    return NextResponse.json({ error: "ALREADY_HOST" }, { status: 400 });

  // Cancel any existing pending invite for this stream+user
  await prisma.coHostInvite.updateMany({
    where: { streamId: id, invitedUserId: userId, status: "PENDING" },
    data: { status: "CANCELED", respondedAt: new Date() },
  });

  const invite = await prisma.coHostInvite.create({
    data: {
      streamId: id,
      invitedById: me.id,
      invitedUserId: userId,
      status: "PENDING",
    },
    include: {
      invitedBy: {
        select: { id: true, username: true, displayName: true, avatarUrl: true },
      },
      stream: { select: { id: true, title: true, mode: true } },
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
        streamTitle: invite.stream.title,
        invitedBy: invite.invitedBy,
      },
    })
    .catch(() => {});

  return NextResponse.json({ invite });
}
