// Toggle / set a reaction on a post.
//
// POST  { emoji?: string } → upsert a Like row with that emoji (or ❤️
//                            by default). Re-POSTing with a new emoji
//                            swaps the existing row's emoji in place
//                            (one reaction per user per post).
// DELETE                   → clear the row.
//
// Points: any reaction = 1 like. The points engine still counts rows in
// the Like table without caring which emoji is set, so swapping a heart
// for a thumbs-down doesn't double-count.
import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { requireUser } from "@/lib/auth";
import { createNotification } from "@/lib/notifications";
import { rateLimit, rateLimited, SOCIAL_LIMITS } from "@/lib/rateLimit";
import { viewerMaySeePostsOf } from "@/lib/posts";

// 11-emoji whitelist — same set the long-press picker shows on mobile
// (REACTION_EMOJIS in src/components/post/ReactionButton.tsx — keep the
// two lists in sync, or a picked emoji silently reconciles to ❤️).
// Anything outside this list falls back to ❤️ so a malformed client
// can't poison the row with arbitrary text.
const ALLOWED_EMOJIS = [
  "❤️",
  "😂",
  "🔥",
  "💯",
  "😢",
  "😡",
  "💀",
  "👍",
  "👎",
  "👏",
  "⭕",
] as const;
type ReactionEmoji = (typeof ALLOWED_EMOJIS)[number];

const PostSchema = z.object({
  emoji: z.string().optional(),
});

function normalizeEmoji(raw: string | undefined): ReactionEmoji {
  if (!raw) return "❤️";
  const trimmed = raw.trim();
  return (ALLOWED_EMOJIS as readonly string[]).includes(trimmed)
    ? (trimmed as ReactionEmoji)
    : "❤️";
}

/**
 * Aggregate count of every emoji used on a given post. Returned with
 * each toggle so the client can refresh the chip row without an extra
 * round-trip. Defensive against missing `emoji` column on Prisma
 * client (pre-`prisma generate`) — falls back to `count`.
 */
async function readBreakdown(postId: string) {
  try {
    const grouped = (await (prisma as any).like.groupBy?.({
      by: ["emoji"],
      where: { postId },
      _count: { _all: true },
    })) as { emoji: string; _count: { _all: number } }[] | undefined;
    if (Array.isArray(grouped)) {
      return grouped
        .map((g) => ({ emoji: g.emoji, count: g._count._all }))
        .sort((a, b) => b.count - a.count);
    }
  } catch {
    /* fall through */
  }
  return null;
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

  // Body is optional — a plain POST with no body lights a heart.
  let parsed: { emoji?: string } = {};
  try {
    parsed = PostSchema.parse(await req.json());
  } catch {
    /* empty body — defaults to heart */
  }
  const emoji = normalizeEmoji(parsed.emoji);

  // Rate limit the like ACTION (not net state) — a rapid unlike/relike
  // flip-flop shares this generous per-minute bucket with DELETE, so an
  // honest single toggle never 429s. After auth + cheap validation,
  // before the DB write.
  const gate = await rateLimit(`like:${me.id}`, SOCIAL_LIMITS.like);
  if (!gate.ok) return rateLimited(gate.retryAfterMs);

  // The post must exist: Like.postId is a FK, so upserting against a
  // missing row throws P2003 and 500s — which the client can only read as
  // "something broke", so it silently reverts the heart. Fixture ids and
  // posts deleted between page load and tap both land here. Answer 404 so
  // the caller can tell "gone" from "server error".
  const target = await prisma.post.findUnique({
    where: { id },
    select: { authorId: true },
  });
  if (!target) {
    return NextResponse.json({ error: "NOT_FOUND" }, { status: 404 });
  }
  // Protected-account read gate, same as repost / bookmark / quote / reply:
  // a post the viewer may not read answers exactly like a deleted one, so the
  // like route is no longer an existence oracle (200 vs 404), never leaks the
  // per-emoji breakdown, and never rings a protected author's bell.
  if (!(await viewerMaySeePostsOf(target.authorId, me.id))) {
    return NextResponse.json({ error: "NOT_FOUND" }, { status: 404 });
  }

  if (target.authorId !== me.id) {
    // Blocks refuse reactions in BOTH directions, same as replies / follows /
    // DMs. createNotification only does preference-gating, so without this a
    // blocked account could keep ringing the author's bell with LIKE
    // notifications forever by re-toggling. DELETE stays open — clearing an
    // existing reaction must never be trapped by a later block.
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

  // Detect first-time-like so we only notify once per (liker, post)
  // pair, regardless of how many times they swap emoji.
  const existing = await prisma.like.findUnique({
    where: { userId_postId: { userId: me.id, postId: id } },
  });
  await prisma.like.upsert({
    where: { userId_postId: { userId: me.id, postId: id } },
    update: { emoji } as any,
    create: { userId: me.id, postId: id, emoji } as any,
  });
  const count = await prisma.like.count({ where: { postId: id } });
  const breakdown = await readBreakdown(id);
  if (!existing) {
    // Awaited, not fire-and-forget: on a serverless runtime the function can
    // be frozen the moment the response is sent, so an un-awaited bell row
    // (and its realtime broadcast) can silently never land. Same fix as
    // follow/route.ts. A notification failure still never fails the like.
    await createNotification({
      recipientId: target.authorId,
      actorId: me.id,
      type: "LIKE",
      postId: id,
    }).catch(() => {});
  }
  return NextResponse.json({
    ok: true,
    liked: true,
    emoji,
    count,
    breakdown,
  });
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

  // Same action bucket as POST — unlike is the other half of the toggle.
  const gate = await rateLimit(`like:${me.id}`, SOCIAL_LIMITS.like);
  if (!gate.ok) return rateLimited(gate.retryAfterMs);

  await prisma.like
    .delete({ where: { userId_postId: { userId: me.id, postId: id } } })
    .catch(() => {});
  const count = await prisma.like.count({ where: { postId: id } });
  const breakdown = await readBreakdown(id);
  return NextResponse.json({
    ok: true,
    liked: false,
    emoji: null,
    count,
    breakdown,
  });
}
