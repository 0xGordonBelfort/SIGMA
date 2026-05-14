// Lists everyone who engaged with a post — likes + reposts + repliers in
// three labeled buckets so the interactions page can filter without re-querying.
import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireUser } from "@/lib/auth";

export async function GET(
  _: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  let user;
  try {
    user = await requireUser();
  } catch {
    return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });
  }
  const { id } = await params;
  const post = await prisma.post.findUnique({ where: { id } });
  if (!post) return NextResponse.json({ error: "NOT_FOUND" }, { status: 404 });
  // Only the author sees the interactions list.
  if (post.authorId !== user.id) {
    return NextResponse.json({ error: "FORBIDDEN" }, { status: 403 });
  }

  const [likes, reposts, replies] = await Promise.all([
    prisma.like.findMany({
      where: { postId: id },
      orderBy: { createdAt: "desc" },
      take: 200,
      include: {
        user: {
          select: {
            id: true,
            username: true,
            displayName: true,
            avatarUrl: true,
          },
        },
      },
    }),
    prisma.repost.findMany({
      where: { postId: id },
      orderBy: { createdAt: "desc" },
      take: 200,
      include: {
        user: {
          select: {
            id: true,
            username: true,
            displayName: true,
            avatarUrl: true,
          },
        },
      },
    }),
    prisma.post.findMany({
      where: { parentPostId: id },
      orderBy: { createdAt: "desc" },
      take: 200,
      include: {
        author: {
          select: {
            id: true,
            username: true,
            displayName: true,
            avatarUrl: true,
          },
        },
      },
    }),
  ]);

  return NextResponse.json({
    likes: likes.map((l) => l.user),
    reposts: reposts.map((r) => r.user),
    repliers: replies.map((p) => p.author),
  });
}
