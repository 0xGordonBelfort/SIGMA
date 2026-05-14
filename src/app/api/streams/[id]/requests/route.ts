// Listener-side: create a speak request (raise hand or request to speak).
// Hosts/creator-side: list pending requests.
import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { requireUser } from "@/lib/auth";
import { supabaseAdmin } from "@/lib/supabase/server";

const PostSchema = z.object({
  kind: z.enum(["HAND", "SPEAK"]),
});

export async function GET(
  _: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params;
  const requests = await prisma.speakRequest.findMany({
    where: { streamId: id, status: "PENDING" },
    include: {
      user: {
        select: { id: true, username: true, displayName: true, avatarUrl: true },
      },
    },
    orderBy: { createdAt: "desc" },
  });
  return NextResponse.json({ requests });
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

  const { id } = await params;
  const { kind } = PostSchema.parse(await req.json());

  // Cancel any prior pending of this kind first (idempotency)
  await prisma.speakRequest.updateMany({
    where: { streamId: id, userId: me.id, kind, status: "PENDING" },
    data: { status: "CANCELED", resolvedAt: new Date() },
  });

  const request = await prisma.speakRequest.create({
    data: {
      streamId: id,
      userId: me.id,
      kind,
      status: "PENDING",
    },
    include: {
      user: {
        select: { id: true, username: true, displayName: true, avatarUrl: true },
      },
    },
  });

  // Tell the room (hosts especially) about the new request
  await supabaseAdmin
    .channel(`stream:${id}:requests`)
    .send({
      type: "broadcast",
      event: "request_created",
      payload: {
        id: request.id,
        kind: request.kind,
        user: request.user,
      },
    })
    .catch(() => {});

  return NextResponse.json({ request });
}
