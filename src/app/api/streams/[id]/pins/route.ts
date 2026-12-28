// The posts that hang beside a live room's video on a phone (liveroom/phone/RoomReel).
//
//   GET                 them, the newest first, as the feed shapes posts for whoever reads. One this
//                       reader may not open is not among them
//   POST {postId}       hangs one up
//   DELETE ?postId=     takes one down
//
// "Only a host/ co host or speaker can pin" (founder, 2026-12-27). A real room's server knows its
// host and those on stage beside them, so any of them does either, as with everything else that is
// put up in the room (../pinned-state).
//
// They have no table of their own: Stream.pinnedState keeps them (lib/streams/{layout,pins}).

import { NextResponse } from "next/server";
import { z } from "zod";
import { getCurrentUser, requireUser } from "@/lib/auth";
import { getDemoMode } from "@/lib/demoModeServer";
import { feedPostInclude, savedPostsWhere, shapePosts, viewerMayOpenPost, visibleAuthorWhere } from "@/lib/posts";
import { prisma } from "@/lib/prisma";
import { rateLimit, rateLimited } from "@/lib/rateLimit";
import { checkStreamAccess } from "@/lib/streams/access";
import { holdLayout, sayLayoutChanged } from "@/lib/streams/layout";
import { PINS, pinsOf, type KeptPin } from "@/lib/streams/pins";

export const dynamic = "force-dynamic";
export const maxDuration = 20;

type Params = { params: Promise<{ id: string }> };
const no = (error: string, status: number) => NextResponse.json({ error }, { status });

const PostId = z.string().regex(/^[\w-]{1,200}$/);
const READS = { max: 120, windowMs: 60_000 };
const CHANGES = { max: 30, windowMs: 60_000 };

export async function GET(req: Request, { params }: Params) {
  const { id } = await params;
  const viewer = await getCurrentUser().catch(() => null);
  const ip = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "unknown";
  const gate = await rateLimit(`stream:pins:read:${viewer?.id ?? ip}`, READS);
  if (!gate.ok) return rateLimited(gate.retryAfterMs);
  // What is up in a private room is as private as what is said there.
  const access = await checkStreamAccess(id, viewer);
  if (!access.ok) return NextResponse.json(access.body, { status: access.status });
  try {
    const stream = await prisma.stream.findUnique({ where: { id }, select: { pinnedState: true } });
    if (!stream) return no("NOT_FOUND", 404);
    const up = pinsOf(stream.pinnedState);
    if (up.length === 0) return answer([]);
    const rows = await prisma.post.findMany({
      where: { ...(viewer ? await savedPostsWhere(viewer.id) : visibleAuthorWhere(null)), id: { in: up.map((p) => p.postId) } },
      include: feedPostInclude(viewer?.id),
    });
    const people = await prisma.user.findMany({
      where: { id: { in: [...new Set(up.map((p) => p.by))] } },
      select: { id: true, username: true, displayName: true, avatarUrl: true },
    });
    const posts = await shapePosts(rows, viewer, await getDemoMode());
    return answer(
      up.flatMap(({ postId, by }) => {
        const post = posts.find((p) => p.id === postId);
        const who = people.find((p) => p.id === by);
        return post && who ? [{ post, by: who }] : [];
      })
    );
  } catch (e) {
    console.warn(`[/api/streams/${id}/pins]`, e instanceof Error ? e.message : e);
    return no("UNAVAILABLE", 503);
  }
}
const answer = (pins: object[]) => NextResponse.json({ pins }, { headers: { "cache-control": "private, no-store" } });

/** Whoever asks, once they may change what hangs in the room; or why they may not. */
async function onStage(id: string): Promise<{ user: { id: string } } | { refusal: Response }> {
  const user = await requireUser().catch(() => null);
  if (!user) return { refusal: no("UNAUTHORIZED", 401) };
  const gate = await rateLimit(`stream:pins:${user.id}`, CHANGES);
  if (!gate.ok) return { refusal: rateLimited(gate.retryAfterMs) };
  const stream = await prisma.stream.findUnique({
    where: { id },
    select: { status: true, creatorId: true, hosts: { where: { userId: user.id, leftAt: null }, select: { id: true } } },
  });
  if (!stream) return { refusal: no("NOT_FOUND", 404) };
  if (stream.creatorId !== user.id && stream.hosts.length === 0) return { refusal: no("NOT_ON_STAGE", 403) };
  if (stream.status !== "LIVE") return { refusal: no("STREAM_NOT_LIVE", 409) };
  return { user };
}

/** Changes the list as it stands at that moment. `to` gives null where it stays as it is. */
async function change(id: string, to: (up: KeptPin[]) => KeptPin[] | null): Promise<void> {
  const changed = await prisma.$transaction(async (tx) => {
    const layout = await holdLayout(tx, id);
    const pinnedPosts = to(pinsOf(layout));
    if (!pinnedPosts) return false;
    // Through JSON: what is up is plain data, and the column takes nothing else.
    await tx.stream.update({ where: { id }, data: { pinnedState: JSON.parse(JSON.stringify({ ...layout, pinnedPosts })) } });
    return true;
  });
  if (changed) await sayLayoutChanged(id);
}

export async function POST(req: Request, { params }: Params) {
  const { id } = await params;
  const asks = await onStage(id);
  if ("refusal" in asks) return asks.refusal;
  const { user } = asks;
  const body = z.object({ postId: PostId }).safeParse(await req.json().catch(() => null));
  if (!body.success) return no("BAD_REQUEST", 400);
  const { postId } = body.data;
  // Nobody hangs up what they may not open themselves.
  const post = await prisma.post.findUnique({ where: { id: postId }, select: { authorId: true } });
  if (!post || !(await viewerMayOpenPost(post.authorId, user.id))) return no("POST_NOT_FOUND", 404);
  // A post that has been deleted since takes up no place.
  const stream = await prisma.stream.findUnique({ where: { id }, select: { pinnedState: true } });
  const there = await prisma.post.findMany({ where: { id: { in: pinsOf(stream?.pinnedState).map((p) => p.postId) } }, select: { id: true } });
  const gone = new Set(pinsOf(stream?.pinnedState).flatMap((p) => (there.some((t) => t.id === p.postId) ? [] : [p.postId])));
  let full = false;
  await change(id, (up) => {
    if (up.some((p) => p.postId === postId)) return null;
    const still = up.filter((p) => !gone.has(p.postId));
    full = still.length >= PINS;
    return full ? null : [{ postId, by: user.id, at: Date.now() }, ...still];
  });
  return full ? no("PINS_FULL", 409) : NextResponse.json({ ok: true });
}

export async function DELETE(req: Request, { params }: Params) {
  const { id } = await params;
  const asks = await onStage(id);
  if ("refusal" in asks) return asks.refusal;
  const post = PostId.safeParse(new URL(req.url).searchParams.get("postId"));
  if (!post.success) return no("BAD_REQUEST", 400);
  await change(id, (up) => (up.some((p) => p.postId === post.data) ? up.filter((p) => p.postId !== post.data) : null));
  return NextResponse.json({ ok: true });
}
