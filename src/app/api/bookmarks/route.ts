// Add / remove a bookmark, list current user's bookmarks
import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { requireUser } from "@/lib/auth";
import { rateLimit, rateLimited, SOCIAL_LIMITS } from "@/lib/rateLimit";
import {
  feedPostInclude,
  shapePosts,
  viewerMaySeePostsOf,
  savedPostsWhere,
} from "@/lib/posts";
import { getDemoMode } from "@/lib/demoModeServer";

const BodySchema = z.object({ postId: z.string().min(1) });

export async function GET() {
  let user;
  try {
    user = await requireUser();
  } catch {
    return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });
  }

  // A bookmark saved while an account was public must not keep serving its
  // content after the author turns protection on — the saved row is a
  // reference, not a licence. Same filter the feeds use, with the viewer's own
  // posts still visible.
  const bookmarks = await prisma.bookmark.findMany({
    where: { userId: user.id, post: await savedPostsWhere(user.id) },
    orderBy: { createdAt: "desc" },
    // Bookmarks page renders at most 50; 100 leaves headroom while
    // keeping the query bounded for heavy bookmarkers.
    take: 100,
    include: { post: { include: feedPostInclude(user.id) } },
  });

  // shapePosts — the canonical serializer: real engagement counts,
  // viewer state (liked/bookmarked/reposted), badges, quoted embeds,
  // AND the subscriber-only redaction (a lapsed subscriber's saved
  // posts re-lock). The bespoke shape here used to zero every count
  // and lose the viewer's liked state.
  const posts = await shapePosts(
    bookmarks.map((b) => b.post),
    user,
    // The viewer's switch: only the fixture Q-card fallback reads it.
    await getDemoMode()
  );

  return NextResponse.json({ posts });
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
  const gate = await rateLimit(`bookmark:${user.id}`, SOCIAL_LIMITS.bookmark);
  if (!gate.ok) return rateLimited(gate.retryAfterMs);

  // Bookmark.postId is a required FK. If the post was deleted while the
  // viewer had the feed open, the create half of this upsert raised P2003 and
  // the route 500'd (PostCard then silently rolled the icon back, so the
  // bookmark just refused to stick). Same guard the like route already has.
  const target = await prisma.post.findUnique({
    where: { id: postId },
    select: { id: true, authorId: true },
  });
  if (!target) {
    return NextResponse.json({ error: "NOT_FOUND" }, { status: 404 });
  }
  // ── AND EXISTENCE IS NOT PERMISSION ──
  // Bookmarking only required the post to exist, so anyone holding an id could
  // save a PROTECTED account's post and then read its body and media back out
  // of their own bookmarks list — the same id GET /api/posts/[id] refuses them
  // with a 404. Same guard and the same not-found shape as quote creation.
  if (!(await viewerMaySeePostsOf(target.authorId, user.id))) {
    return NextResponse.json({ error: "NOT_FOUND" }, { status: 404 });
  }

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
  const gate = await rateLimit(`bookmark:${user.id}`, SOCIAL_LIMITS.bookmark);
  if (!gate.ok) return rateLimited(gate.retryAfterMs);

  await prisma.bookmark
    .delete({ where: { userId_postId: { userId: user.id, postId } } })
    .catch(() => {});
  return NextResponse.json({ ok: true });
}
