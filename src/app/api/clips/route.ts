// POST /api/clips — create a clip AND its backing timeline Post.
//
// Every clip owns a real Post (type VIDEO, one PostMedia row for the video),
// and that post is the clip's ENGAGEMENT target: quote / repost / reply / like
// all run through the normal Post routes against Clip.postId. Clips therefore
// reuse the whole social stack instead of needing a parallel comment/repost
// world. The two rows are created in ONE transaction — a clip with a dangling
// half-created post (or vice versa) would strand engagement.
//
// Original note:
// POST /api/clips — create a clip. The video itself is supplied as a URL; recording a clip
// from a live stream's HLS is the gated piece (needs the egress pipeline), so this records the
// Clip row from a provided videoUrl. authorId = the caller. Shows up in the /streams "Trending
// clips" row + the /clips feed.
//
// GET /api/clips — list recent clips (most-viewed first), for lightweight clients.
import { NextResponse } from "next/server";
import { z } from "zod";
import type { Prisma } from "@prisma/client";
import { requireUser } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { fanoutNewPost } from "@/lib/notifications";

export const runtime = "nodejs";

// Only http(s) — reject javascript:/data:/file: etc. so a stored URL can't break out of a
// CSS url(...) or be an unsafe media src (the URL is rendered, never server-fetched).
const httpUrl = z
  .string()
  .url()
  .refine((u) => /^https?:\/\//i.test(u), { message: "Only http(s) URLs are allowed" });

const PostSchema = z.object({
  title: z.string().min(1).max(200),
  videoUrl: httpUrl,
  thumbnailUrl: httpUrl.nullish(),
  durationSec: z.number().int().positive().max(86_400).nullish(),
  description: z.string().max(2000).nullish(),
  // Source stream when clipped from one; optional.
  streamId: z.string().min(1).nullish(),
  // Clip Studio render job (StudioExportPayload) — stored as-is on
  // Clip.editPayload for the encode worker. Shape is intentionally loose
  // here (the studio's TypeScript owns it); size is the only server-side
  // concern, bounded below alongside the JSON body parse.
  editPayload: z.record(z.unknown()).nullish(),
});

// editPayload ceiling — a StudioExportPayload is a few KB; anything near
// this is abuse, not an editor state.
const EDIT_PAYLOAD_MAX_BYTES = 64 * 1024;

// Per-author creation cap (mirrors the callouts cooldown / hearts batch-clamp abuse-control
// patterns) — bounds spam. Creation is authed + attributable, so a modest hourly cap suffices.
const CREATE_LIMIT_PER_HOUR = 20;

export async function GET() {
  // ── THE REEL ANSWERS TO THE SAME PROTECTED-ACCOUNT RULE AS THE FEEDS ──
  // This route is anonymous and had no `where` at all, so a protected
  // account's clip — video, title, description, and its author's handle and
  // avatar — was served to everyone, while the SAME clip's backing Post is
  // filtered out of the Clips tab by visibleAuthorWhere. Clip carries its own
  // authorId, so the rule is applied directly here rather than through the
  // post relation (a clip's postId is nullable).
  //
  // Strict form, and no viewer: this is an unauthenticated discovery surface,
  // exactly like the Clips tab's own anonymous case.
  const clips = await prisma.clip.findMany({
    where: { author: { isPrivate: false } },
    // Explicit select — a bare findMany would ship every scalar to any
    // client, including editPayload render jobs (up to 64KB per clip).
    select: {
      id: true,
      title: true,
      description: true,
      videoUrl: true,
      thumbnailUrl: true,
      durationSec: true,
      views: true,
      createdAt: true,
      // Render lifecycle (PENDING → RENDERING → READY | FAILED; null =
      // plain upload) — until READY, videoUrl is still the un-encoded
      // master, so clients badge the clip as still rendering.
      renderStatus: true,
      // Backing Post — the client gates quote/repost/reply on this id.
      postId: true,
      author: { select: { username: true, displayName: true, avatarUrl: true } },
    },
    orderBy: [{ views: "desc" }, { createdAt: "desc" }],
    take: 30,
  });
  return NextResponse.json({ clips });
}

export async function POST(req: Request) {
  let me;
  try {
    me = await requireUser();
  } catch {
    return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });
  }

  let body: z.infer<typeof PostSchema>;
  try {
    body = PostSchema.parse(await req.json());
  } catch (e) {
    return NextResponse.json(
      { error: e instanceof z.ZodError ? e.issues[0]?.message ?? "Invalid request" : "Invalid request" },
      { status: 400 }
    );
  }

  // Anti-spam: cap clips created per author per hour.
  const recentCount = await prisma.clip.count({
    where: { authorId: me.id, createdAt: { gt: new Date(Date.now() - 60 * 60 * 1000) } },
  });
  if (recentCount >= CREATE_LIMIT_PER_HOUR) {
    return NextResponse.json({ error: "RATE_LIMITED", retryAfterMinutes: 60 }, { status: 429 });
  }

  // If linked to a stream, require it to exist (the FK is SetNull, so this is a friendly 404
  // rather than a silent orphan).
  if (body.streamId) {
    const stream = await prisma.stream.findUnique({ where: { id: body.streamId }, select: { id: true } });
    if (!stream) return NextResponse.json({ error: "STREAM_NOT_FOUND" }, { status: 404 });
  }

  if (
    body.editPayload &&
    JSON.stringify(body.editPayload).length > EDIT_PAYLOAD_MAX_BYTES
  ) {
    return NextResponse.json({ error: "EDIT_PAYLOAD_TOO_LARGE" }, { status: 400 });
  }

  const { clip, postId } = await prisma.$transaction(async (tx) => {
    // The backing timeline post. Body mirrors what the reel shows (title +
    // optional description) so the timeline card and the clip read the same.
    const post = await tx.post.create({
      data: {
        authorId: me.id,
        body: [body.title, body.description].filter(Boolean).join("\n\n") || null,
        type: "VIDEO",
        streamId: body.streamId ?? null,
        media: {
          create: [
            {
              url: body.videoUrl,
              kind: "video",
              thumbnailUrl: body.thumbnailUrl ?? null,
              durationSec: body.durationSec ?? null,
              position: 0,
            },
          ],
        },
      },
      select: { id: true },
    });
    const created = await tx.clip.create({
    data: {
      postId: post.id,
      title: body.title,
      videoUrl: body.videoUrl,
      thumbnailUrl: body.thumbnailUrl ?? null,
      durationSec: body.durationSec ?? null,
      description: body.description ?? null,
      streamId: body.streamId ?? null,
      // Render job for the encode worker (Clip Studio posts); null for
      // plain uploads. videoUrl is the un-encoded master until it runs.
      editPayload: (body.editPayload ?? undefined) as
        | Prisma.InputJsonValue
        | undefined,
      // Queue the render (scripts/encode-clips.ts): studio posts carry an
      // edit payload and start PENDING; the clip stays playable off its
      // master in the meantime. Plain uploads have nothing to render.
      renderStatus: body.editPayload ? "PENDING" : null,
      authorId: me.id,
    },
    select: {
      id: true,
      title: true,
      videoUrl: true,
      thumbnailUrl: true,
      views: true,
      createdAt: true,
      renderStatus: true,
      postId: true,
    },
    });
    return { clip: created, postId: post.id };
  });

  // Follower fan-out for the backing post — same call the composer makes, so
  // a clip reaches followers exactly like any other video post.
  fanoutNewPost({ authorId: me.id, postId, isReply: false }).catch(() => {});

  return NextResponse.json({ ok: true, clip }, { status: 201 });
}
