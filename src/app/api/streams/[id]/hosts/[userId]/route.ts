// Remove a co-host (creator only). Cannot remove the creator themself.
import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireUser } from "@/lib/auth";
import { supabaseAdmin } from "@/lib/supabase/server";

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

  await supabaseAdmin
    .channel(`stream:${id}:hosts`)
    .send({
      type: "broadcast",
      event: "host_removed",
      payload: { userId },
    })
    .catch(() => {});

  return NextResponse.json({ ok: true });
}
