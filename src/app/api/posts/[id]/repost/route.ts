// Toggle a repost on a post — sharing it without commentary on your timeline.
// Quote-posting (with commentary) goes through POST /api/posts with quotedPostId.
import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireUser } from "@/lib/auth";
import { createNotification } from "@/lib/notifications";
import { rateLimit, rateLimited, SOCIAL_LIMITS } from "@/lib/rateLimit";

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

  // Rate limit the repost ACTION (shared with DELETE) — bounds rapid
  // flip-flop, never 429s an honest single toggle.
  const gate = rateLimit(`repost:${me.id}`, SOCIAL_LIMITS.repost);
  if (!gate.ok) return rateLimited(gate.retryAfterMs);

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

  // Same action bucket as POST — un-repost is the other half of the toggle.
  const gate = rateLimit(`repost:${me.id}`, SOCIAL_LIMITS.repost);
  if (!gate.ok) return rateLimited(gate.retryAfterMs);

  await prisma.repost
    .delete({ where: { userId_postId: { userId: me.id, postId: id } } })
    .catch(() => {});
  const count = await prisma.repost.count({ where: { postId: id } });
  return NextResponse.json({ ok: true, reposted: false, count });
}
