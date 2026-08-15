// Remove a co-host (creator only). Cannot remove the creator themself.
import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireUser } from "@/lib/auth";
import { supabaseAdmin } from "@/lib/supabase/server";
import { projectHostPublishPermission } from "@/lib/streams/hostPermissions";

export async function DELETE(
  _: Request,
  { params }: { params: Promise<{ id: string; userId: string }> }
) {
  let me;
  try {
    me = await requireUser();
  } catch {
    return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });
  }

  const { id, userId } = await params;
  const stream = await prisma.stream.findUnique({ where: { id } });
  if (!stream) return NextResponse.json({ error: "NOT_FOUND" }, { status: 404 });
  if (stream.creatorId !== me.id)
    return NextResponse.json({ error: "FORBIDDEN" }, { status: 403 });
  if (userId === stream.creatorId)
    return NextResponse.json(
      { error: "Cannot remove the creator" },
      { status: 400 }
    );

  await prisma.streamHost.deleteMany({ where: { streamId: id, userId } });

  // THE SECURITY HALF. The row is gone, which shuts the durable gate — they
  // cannot rejoin as a publisher. But LiveKit latched their grants at connect,
  // so without this they keep broadcasting for the rest of the session. This
  // pulls canPublish AND force-mutes whatever is already on air.
  //
  // Deliberately AFTER the delete, never before: if the delete had failed
  // after a successful revoke we would have someone silenced live who is still
  // a host in the database, and who gets their mic back on the next rejoin.
  // Committing first means the worst case is a revoke that is durable but not
  // yet live — and `live` below says so rather than pretending otherwise.
  const live = await projectHostPublishPermission({
    streamId: id,
    roomName: stream.roomName,
    creatorId: stream.creatorId,
    userId,
    scope: "hosts/remove",
  });

  await supabaseAdmin
    .channel(`stream:${id}:hosts`)
    .send({
      type: "broadcast",
      event: "host_removed",
      payload: { userId },
    })
    .catch(() => {});

  return NextResponse.json({ ok: true, live });
}
