// Toggle a repost on a post — sharing it without commentary on your timeline.
// Quote-posting (with commentary) goes through POST /api/posts with quotedPostId.
import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireUser } from "@/lib/auth";
import { createNotification } from "@/lib/notifications";

export async function POST(
  _: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  let me;
  try {
    me = await requireUser();
  } catch {
    return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });
  }
  const { id } = await params;
  const existing = await prisma.repost.findUnique({
    where: { userId_postId: { userId: me.id, postId: id } },
  });
  await prisma.repost.upsert({
    where: { userId_postId: { userId: me.id, postId: id } },
    update: {},
    create: { userId: me.id, postId: id },
  });
  const count = await prisma.repost.count({ where: { postId: id } });
  if (!existing) {
    const post = await prisma.post.findUnique({
      where: { id },
      select: { authorId: true },
    });
    if (post) {
      createNotification({
        recipientId: post.authorId,
        actorId: me.id,
        type: "REPOST",
        postId: id,
      }).catch(() => {});
    }
  }
  return NextResponse.json({ ok: true, reposted: true, count });
}

export async function DELETE(
  _: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  let me;
  try {
    me = await requireUser();
  } catch {
    return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });
  }
  const { id } = await params;
  await prisma.repost
    .delete({ where: { userId_postId: { userId: me.id, postId: id } } })
    .catch(() => {});
  const count = await prisma.repost.count({ where: { postId: id } });
  return NextResponse.json({ ok: true, reposted: false, count });
}
