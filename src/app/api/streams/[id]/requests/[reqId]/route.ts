// Mutate a single speak request:
//  - Listener can DELETE their own (cancel it)
//  - Creator can DELETE any (dismiss it)
//  - PATCH { action: 'promote' } promotes the requester into a co-host slot
import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { requireUser } from "@/lib/auth";
import { supabaseAdmin } from "@/lib/supabase/server";
import { projectHostPublishPermission } from "@/lib/streams/hostPermissions";

export async function DELETE(
  _: Request,
  { params }: { params: Promise<{ id: string; reqId: string }> }
) {
  let me;
  try {
    me = await requireUser();
  } catch {
    return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });
  }

  const { id, reqId } = await params;
  const reqRow = await prisma.speakRequest.findUnique({
    where: { id: reqId },
    include: { stream: true },
  });
  if (!reqRow) return NextResponse.json({ error: "NOT_FOUND" }, { status: 404 });
  if (reqRow.streamId !== id)
    return NextResponse.json({ error: "BAD_REQUEST" }, { status: 400 });

  const isCreator = reqRow.stream.creatorId === me.id;
  const isOwner = reqRow.userId === me.id;
  if (!isCreator && !isOwner)
    return NextResponse.json({ error: "FORBIDDEN" }, { status: 403 });

  await prisma.speakRequest.update({
    where: { id: reqId },
    data: {
      status: isOwner ? "CANCELED" : "DISMISSED",
      resolvedAt: new Date(),
    },
  });

  await supabaseAdmin
    .channel(`stream:${id}:requests`)
    .send({
      type: "broadcast",
      event: "request_resolved",
      payload: { id: reqId },
    })
    .catch(() => {});

  return NextResponse.json({ ok: true });
}
// NOTE: the DELETE above resolves a request to CANCELED / DISMISSED. Neither
// ever granted publish rights, so there is nothing to revoke in the live room.

const PatchSchema = z.object({ action: z.enum(["promote"]) });

export async function PATCH(
  req: Request,
  { params }: { params: Promise<{ id: string; reqId: string }> }
) {
  let me;
  try {
    me = await requireUser();
  } catch {
    return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });
  }
  const { id, reqId } = await params;
  // Malformed or invalid bodies are the client's fault — surface a 400
  // instead of letting the ZodError bubble up as an opaque 500.
  try {
    PatchSchema.parse(await req.json());
  } catch {
    return NextResponse.json({ error: "INVALID_BODY" }, { status: 400 });
  }

  const reqRow = await prisma.speakRequest.findUnique({
    where: { id: reqId },
    include: {
      stream: { include: { hosts: true } },
    },
  });
  if (!reqRow) return NextResponse.json({ error: "NOT_FOUND" }, { status: 404 });
  if (reqRow.streamId !== id)
    return NextResponse.json({ error: "BAD_REQUEST" }, { status: 400 });
  if (reqRow.stream.creatorId !== me.id)
    return NextResponse.json({ error: "FORBIDDEN" }, { status: 403 });

  if (reqRow.stream.hosts.length >= 4)
    return NextResponse.json({ error: "MAX_HOSTS_REACHED" }, { status: 400 });

  // Find first empty slot
  const taken = new Set(reqRow.stream.hosts.map((h) => h.slot));
  let slot = 0;
  while (slot < 4 && taken.has(slot)) slot += 1;

  await prisma.$transaction([
    prisma.streamHost.create({
      data: { streamId: id, userId: reqRow.userId, slot },
    }),
    prisma.speakRequest.update({
      where: { id: reqId },
      data: { status: "PROMOTED", resolvedAt: new Date() },
    }),
  ]);

  // Row is committed — now make it true in the running room, so the promoted
  // listener's mic works without leaving and rejoining. Awaited (bounded by a
  // 5s LiveKit timeout) so the response can say whether it actually landed,
  // but its outcome never fails the promotion: the row above is the gate.
  const live = await projectHostPublishPermission({
    streamId: id,
    roomName: reqRow.stream.roomName,
    creatorId: reqRow.stream.creatorId,
    userId: reqRow.userId,
    scope: "requests/promote",
  });

  // Notify all clients in the room — host list changed
  await supabaseAdmin
    .channel(`stream:${id}:hosts`)
    .send({
      type: "broadcast",
      event: "host_added",
      payload: { userId: reqRow.userId },
    })
    .catch(() => {});
  await supabaseAdmin
    .channel(`stream:${id}:requests`)
    .send({
      type: "broadcast",
      event: "request_resolved",
      payload: { id: reqId },
    })
    .catch(() => {});

  return NextResponse.json({ ok: true, live });
}
