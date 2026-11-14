// Respond to a co-host invitation: accept or decline.
// On accept, creates a StreamHost row (if a slot is available) and broadcasts
// to all participants in the stream so the host panel can refresh.
import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { requireUser } from "@/lib/auth";
import { supabaseAdmin } from "@/lib/supabase/server";
import { projectHostPublishPermission } from "@/lib/streams/hostPermissions";

const Schema = z.object({
  action: z.enum(["accept", "decline"]),
});

export async function POST(
  req: Request,
  { params }: { params: Promise<{ id: string; inviteId: string }> }
) {
  let me;
  try {
    me = await requireUser();
  } catch {
    return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });
  }

  const { id, inviteId } = await params;
  // Malformed or invalid bodies are the client's fault — surface a 400
  // instead of letting the ZodError bubble up as an opaque 500.
  let action: z.infer<typeof Schema>["action"];
  try {
    ({ action } = Schema.parse(await req.json()));
  } catch {
    return NextResponse.json({ error: "INVALID_BODY" }, { status: 400 });
  }

  const invite = await prisma.coHostInvite.findUnique({
    where: { id: inviteId },
    include: { stream: { include: { hosts: true } } },
  });
  if (!invite) return NextResponse.json({ error: "NOT_FOUND" }, { status: 404 });
  if (invite.streamId !== id)
    return NextResponse.json({ error: "BAD_REQUEST" }, { status: 400 });
  if (invite.invitedUserId !== me.id)
    return NextResponse.json({ error: "FORBIDDEN" }, { status: 403 });
  if (invite.status !== "PENDING")
    return NextResponse.json({ error: "ALREADY_RESPONDED" }, { status: 400 });

  if (action === "decline") {
    await prisma.coHostInvite.update({
      where: { id: inviteId },
      data: { status: "DECLINED", respondedAt: new Date() },
    });
    return NextResponse.json({ ok: true, accepted: false });
  }

  // Accept path. An invite is only as good as the room it was issued for:
  // a ban after the invite (the moderation ban deletes the StreamHost row but
  // never touched the invite) or an ended space voids it. Without this a
  // banned user could accept the stale invite and be back on stage with
  // co-host powers (kick, ban list, pins, Co-Pilot) in the room that banned
  // them. Voided invites are settled EXPIRED so they stop showing as pending.
  const banned = await prisma.streamBan.findFirst({
    where: { streamId: id, userId: me.id },
    select: { id: true },
  });
  if (banned || invite.stream.status === "ENDED") {
    await prisma.coHostInvite.update({
      where: { id: inviteId },
      data: { status: "EXPIRED", respondedAt: new Date() },
    });
    return NextResponse.json(
      { error: banned ? "BANNED" : "STREAM_ENDED" },
      { status: banned ? 403 : 409 }
    );
  }

  // Ensure capacity, then add host
  const hosts = invite.stream.hosts;
  if (hosts.length >= 4) {
    await prisma.coHostInvite.update({
      where: { id: inviteId },
      data: { status: "EXPIRED", respondedAt: new Date() },
    });
    return NextResponse.json({ error: "MAX_HOSTS_REACHED" }, { status: 400 });
  }

  // Already on stage? create() below would violate the streamId+userId
  // unique and 500, leaving the invite PENDING forever — the invitee could
  // never clear it and the host saw a stale outstanding invite. Treat it as
  // success and just settle the invite.
  // Going on stage settles every speak request they still have open, or
  // the host's Requests tab would show their hand again the moment they are
  // taken off stage. PROMOTED (not CANCELED): in a private space SPEAK +
  // PROMOTED is the access grant, and only PENDING rows are touched.
  const settleOpenRequests = () =>
    prisma.speakRequest.updateMany({
      where: { streamId: id, userId: me.id, status: "PENDING" },
      data: { status: "PROMOTED", resolvedAt: new Date() },
    });

  if (hosts.some((h) => h.userId === me.id)) {
    await prisma.$transaction([
      prisma.coHostInvite.update({
        where: { id: inviteId },
        data: { status: "ACCEPTED", respondedAt: new Date() },
      }),
      settleOpenRequests(),
    ]);
    // They are already a host on paper but may have JOINED as a listener, so
    // the running room still has them at canPublish:false. Project anyway —
    // this is exactly the "I was promoted but my mic is dead" case.
    const live = await projectHostPublishPermission({
      streamId: id,
      roomName: invite.stream.roomName,
      creatorId: invite.stream.creatorId,
      userId: me.id,
      scope: "cohost-invite/accept(already-host)",
    });
    return NextResponse.json({ ok: true, alreadyHost: true, live });
  }

  // Find first empty slot 0..3
  const taken = new Set(hosts.map((h) => h.slot));
  let slot = 0;
  while (slot < 4 && taken.has(slot)) slot += 1;

  // No free slot — the stage is full. Say so instead of writing slot=4 and
  // violating the slot constraint with an unhandled 500.
  if (slot >= 4) {
    return NextResponse.json({ error: "STAGE_FULL" }, { status: 409 });
  }

  await prisma.$transaction([
    prisma.streamHost.create({
      data: { streamId: id, userId: me.id, slot },
    }),
    prisma.coHostInvite.update({
      where: { id: inviteId },
      data: { status: "ACCEPTED", respondedAt: new Date() },
    }),
    settleOpenRequests(),
  ]);

  // Row is committed — grant publish on the running room so the new co-host
  // can speak immediately instead of reloading. Never fails the accept.
  const live = await projectHostPublishPermission({
    streamId: id,
    roomName: invite.stream.roomName,
    creatorId: invite.stream.creatorId,
    userId: me.id,
    scope: "cohost-invite/accept",
  });

  // Notify the room so all clients refresh their host list
  await supabaseAdmin
    .channel(`stream:${id}:hosts`)
    .send({
      type: "broadcast",
      event: "host_added",
      payload: { userId: me.id },
    })
    .catch(() => {});

  return NextResponse.json({ ok: true, accepted: true, live });
}
