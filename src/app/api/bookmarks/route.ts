// Add / remove a bookmark, list current user's bookmarks
import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { requireUser } from "@/lib/auth";
import { rateLimit, rateLimited, SOCIAL_LIMITS } from "@/lib/rateLimit";

const BodySchema = z.object({ postId: z.string().min(1) });

export async function GET() {
  let user;
  try {
    user = await requireUser();
  } catch {
    return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });
  }

  const bookmarks = await prisma.bookmark.findMany({
    where: { userId: user.id },
    orderBy: { createdAt: "desc" },
    // Bookmarks page renders at most 50; 100 leaves headroom while
    // keeping the query bounded for heavy bookmarkers.
    take: 100,
    include: {
      post: {
        include: {
          author: {
            select: { id: true, username: true, displayName: true, avatarUrl: true },
          },
          media: { orderBy: { position: "asc" } },
        },
      },
    },
  });

  return NextResponse.json({
    posts: bookmarks.map((b) => ({
      id: b.post.id,
      body: b.post.body,
      type: b.post.type,
      createdAt: b.post.createdAt.toISOString(),
      bookmarked: true,
      author: b.post.author,
      media: b.post.media,
    })),
  });
}

export async function POST(req: Request) {
  let user;
  try {
    user = await requireUser();
  } catch {
    return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });
  }
  // Malformed or invalid bodies are the client's fault — surface a 400
  // instead of letting the ZodError bubble up as an opaque 500.
  let postId: string;
  try {
    ({ postId } = BodySchema.parse(await req.json()));
  } catch {
    return NextResponse.json({ error: "INVALID_BODY" }, { status: 400 });
  }
  // Rate limit the bookmark ACTION (shared with DELETE) — bounds rapid
  // flip-flop, never 429s an honest single toggle.
  const gate = rateLimit(`bookmark:${user.id}`, SOCIAL_LIMITS.bookmark);
  if (!gate.ok) return rateLimited(gate.retryAfterMs);

  await prisma.bookmark.upsert({
    where: { userId_postId: { userId: user.id, postId } },
    update: {},
    create: { userId: user.id, postId },
  });
  return NextResponse.json({ ok: true });
}

export async function DELETE(req: Request) {
  let user;
  try {
    user = await requireUser();
  } catch {
    return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });
  }
  // Malformed or invalid bodies are the client's fault — surface a 400
  // instead of letting the ZodError bubble up as an opaque 500.
  let postId: string;
  try {
    ({ postId } = BodySchema.parse(await req.json()));
  } catch {
    return NextResponse.json({ error: "INVALID_BODY" }, { status: 400 });
  }
  // Same action bucket as POST — un-bookmark is the other half of the toggle.
  const gate = rateLimit(`bookmark:${user.id}`, SOCIAL_LIMITS.bookmark);
  if (!gate.ok) return rateLimited(gate.retryAfterMs);

  await prisma.bookmark
    .delete({ where: { userId_postId: { userId: user.id, postId } } })
    .catch(() => {});
  return NextResponse.json({ ok: true });
}
