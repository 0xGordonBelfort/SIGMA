// Mutate a single speak request:
//  - Listener can DELETE their own (cancel it)
//  - Creator can DELETE any (dismiss it)
//  - PATCH { action: 'promote' } promotes the requester into a co-host slot
//  - PATCH { action: 'admit' } lets a requester into a request-access room
//    to listen, without a stage slot (see PatchSchema)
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

// promote — put the requester on stage (StreamHost row + publish).
// admit   — request-access rooms only: let the requester IN to listen. Writes
//           the durable access grant (kind SPEAK, status PROMOTED — what the
//           token route reads) WITHOUT a StreamHost row, so admitting a
//           listener neither needs a free stage slot nor hands them a mic.
//           Admission used to be possible only via promote, which capped a
//           private space at three admitted people and put each one on stage.
//           A "promote" sent for someone a private room has NOT admitted yet
//           is answered as an admit: they can't hear the room, so the first
//           Accept is their entry ticket; a later raise from inside is the
//           stage request.
const PatchSchema = z.object({ action: z.enum(["promote", "admit"]) });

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
  let action: z.infer<typeof PatchSchema>["action"];
  try {
    ({ action } = PatchSchema.parse(await req.json()));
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

  // Only a PENDING request can be promoted. A second Accept (a double tap, or
  // a stale Requests row on a slow screen) used to run the create below
  // again and hit StreamHost's (streamId, userId) unique as an opaque 500 —
  // telling the host it failed when the first one had worked.
  if (reqRow.status !== "PENDING")
    return NextResponse.json({ error: "ALREADY_RESOLVED" }, { status: 409 });

  // Every request this person still has open is settled by the same act.
  // PROMOTED, never CANCELED/DISMISSED: in a private space a SPEAK + PROMOTED
  // row is the durable access grant (token route), so an admitted speaker
  // must keep it after leaving the stage. Only PENDING rows are touched, so
  // nothing already PROMOTED can be downgraded.
  const settleOpenRequests = prisma.speakRequest.updateMany({
    where: { streamId: id, userId: reqRow.userId, status: "PENDING" },
    data: { status: "PROMOTED", resolvedAt: new Date() },
  });

  // ── ADMIT (request-access rooms) ──
  if (reqRow.stream.requestAccessRequired) {
    const isStageMember = reqRow.stream.hosts.some(
      (h) => h.userId === reqRow.userId
    );
    const alreadyAdmitted =
      isStageMember ||
      (await prisma.speakRequest.findFirst({
        where: {
          streamId: id,
          userId: reqRow.userId,
          kind: "SPEAK",
          status: "PROMOTED",
        },
        select: { id: true },
      })) !== null;
    if (action === "admit" || !alreadyAdmitted) {
      if (!alreadyAdmitted) {
        await prisma.$transaction([
          // The grant itself — the same (stream, user, SPEAK) row the token
          // route checks. Upsert: the pending request may be a HAND row.
          prisma.speakRequest.upsert({
            where: {
              streamId_userId_kind: {
                streamId: id,
                userId: reqRow.userId,
                kind: "SPEAK",
              },
            },
            create: {
              streamId: id,
              userId: reqRow.userId,
              kind: "SPEAK",
              status: "PROMOTED",
              resolvedAt: new Date(),
            },
            update: { status: "PROMOTED", resolvedAt: new Date() },
          }),
          settleOpenRequests,
        ]);
      } else {
        await settleOpenRequests;
      }
      await supabaseAdmin
        .channel(`stream:${id}:requests`)
        .send({
          type: "broadcast",
          event: "request_resolved",
          payload: { id: reqId, admittedUserId: reqRow.userId },
        })
        .catch(() => {});
      return NextResponse.json({ ok: true, admitted: true });
    }
  } else if (action === "admit") {
    return NextResponse.json(
      { error: "NOT_REQUEST_ACCESS_ROOM" },
      { status: 400 }
    );
  }

  // Already on stage (accepted an invite meanwhile, or promoted from another
  // request row): settle the requests and make sure the running room lets
  // them publish — the same answer the invite-accept route gives.
  if (reqRow.stream.hosts.some((h) => h.userId === reqRow.userId)) {
    await settleOpenRequests;
    const live = await projectHostPublishPermission({
      streamId: id,
      roomName: reqRow.stream.roomName,
      creatorId: reqRow.stream.creatorId,
      userId: reqRow.userId,
      scope: "requests/promote(already-host)",
    });
    await supabaseAdmin
      .channel(`stream:${id}:requests`)
      .send({
        type: "broadcast",
        event: "request_resolved",
        payload: { id: reqId },
      })
      .catch(() => {});
    return NextResponse.json({ ok: true, alreadyHost: true, live });
  }

  if (reqRow.stream.hosts.length >= 4)
    return NextResponse.json({ error: "MAX_HOSTS_REACHED" }, { status: 400 });

  // Find first empty slot
  const taken = new Set(reqRow.stream.hosts.map((h) => h.slot));
  let slot = 0;
  while (slot < 4 && taken.has(slot)) slot += 1;

  try {
    await prisma.$transaction([
      prisma.streamHost.create({
        data: { streamId: id, userId: reqRow.userId, slot },
      }),
      settleOpenRequests,
    ]);
  } catch (e) {
    // P2002 is a clean conflict, not a server error — but StreamHost has TWO
    // uniques and they mean different things. (streamId, userId): a
    // concurrent Accept or invite accept seated this person first.
    // (streamId, slot): someone else took the seat this read computed, and
    // this person is NOT on stage — the host should simply try again.
    const err = e as { code?: string; meta?: { target?: unknown } };
    if (err.code === "P2002") {
      const onSlot = String(err.meta?.target ?? "").includes("slot");
      return NextResponse.json(
        { error: onSlot ? "STAGE_CHANGED" : "ALREADY_HOST" },
        { status: 409 }
      );
    }
    throw e;
  }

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
