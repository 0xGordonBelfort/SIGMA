// Toggle a repost on a post — sharing it without commentary on your timeline.
// Quote-posting (with commentary) goes through POST /api/posts with quotedPostId.
import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireUser } from "@/lib/auth";
import { createNotification } from "@/lib/notifications";
import { rateLimit, rateLimited, SOCIAL_LIMITS } from "@/lib/rateLimit";
import { viewerMaySeePostsOf } from "@/lib/posts";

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
  const gate = await rateLimit(`repost:${me.id}`, SOCIAL_LIMITS.repost);
  if (!gate.ok) return rateLimited(gate.retryAfterMs);

  // Repost.postId is a required FK. The lookup below used to run AFTER this
  // upsert (only to pick a notification recipient), so a post deleted while
  // the viewer had the feed open raised P2003 here and 500'd — PostCard then
  // rolled the state back and the repost silently un-did itself. Check first.
  const target = await prisma.post.findUnique({
    where: { id },
    select: { authorId: true },
  });
  if (!target) {
    return NextResponse.json({ error: "NOT_FOUND" }, { status: 404 });
  }
  // ── AND EXISTENCE IS NOT PERMISSION ──
  // Existence was the only check, so anyone holding a post id could repost a
  // PROTECTED account's post — the same id GET /api/posts/[id] refuses them
  // with a 404 — and the 200-vs-404 split doubled as an existence oracle. Same
  // guard and the same not-found shape as bookmarks and quote creation, so a
  // refusal stays indistinguishable from a deleted row.
  if (!(await viewerMaySeePostsOf(target.authorId, me.id))) {
    return NextResponse.json({ error: "NOT_FOUND" }, { status: 404 });
  }
  if (target.authorId !== me.id) {
    // Blocks refuse reposts in BOTH directions, same as likes / replies /
    // follows / DMs: a repost republishes the author's post onto the
    // reposter's timeline, which a block in either direction forbids.
    // DELETE stays open — undoing an existing repost must never be trapped
    // by a later block.
    const blocked = await prisma.block.findFirst({
      where: {
        OR: [
          { blockerId: target.authorId, blockedId: me.id },
          { blockerId: me.id, blockedId: target.authorId },
        ],
      },
      select: { id: true },
    });
    if (blocked) {
      return NextResponse.json({ error: "BLOCKED" }, { status: 403 });
    }
  }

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
    const post = target; // already fetched above
    if (post) {
      // Awaited: an un-awaited bell can be dropped when the serverless
      // function freezes after the response (see follow/route.ts).
      await createNotification({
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
  const gate = await rateLimit(`repost:${me.id}`, SOCIAL_LIMITS.repost);
  if (!gate.ok) return rateLimited(gate.retryAfterMs);

  await prisma.repost
    .delete({ where: { userId_postId: { userId: me.id, postId: id } } })
    .catch(() => {});
  const count = await prisma.repost.count({ where: { postId: id } });
  return NextResponse.json({ ok: true, reposted: false, count });
}
