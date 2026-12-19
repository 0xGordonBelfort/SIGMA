// Follow / unfollow a user by username + per-follow notification preference.
import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { requireUser } from "@/lib/auth";
import { createNotification } from "@/lib/notifications";
import { rateLimit, rateLimited, SOCIAL_LIMITS } from "@/lib/rateLimit";

async function resolveTarget(username: string) {
  return prisma.user.findUnique({
    where: { username: username.toLowerCase() },
    select: { id: true },
  });
}

/** The VIEWER's own edge to this user — so a Follow button outside the
 *  profile page (the live room's Host Info) can open in the true state
 *  instead of guessing "Follow". Read-only and session-scoped: the follower
 *  is always the signed-in caller, never an id from the request, so it
 *  answers "do I follow X" and nothing about anyone else. No rate-limit
 *  bucket, matching the other GETs; signed out is a 401, mirroring POST. */
export async function GET(
  _: Request,
  { params }: { params: Promise<{ username: string }> }
) {
  let me;
  try {
    me = await requireUser();
  } catch {
    return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });
  }

  const { username } = await params;
  const target = await resolveTarget(username);
  if (!target) return NextResponse.json({ error: "USER_NOT_FOUND" }, { status: 404 });
  // You can't follow yourself (POST 400s), so there is no button to seed.
  if (target.id === me.id)
    return NextResponse.json({ following: false, self: true });

  const row = await prisma.follow.findUnique({
    where: {
      followerId_followingId: { followerId: me.id, followingId: target.id },
    },
    select: { notifyOn: true },
  });
  return NextResponse.json({
    following: !!row,
    notifyOn: row?.notifyOn ?? "NONE",
  });
}

export async function POST(
  _: Request,
  { params }: { params: Promise<{ username: string }> }
) {
  let me;
  try {
    me = await requireUser();
  } catch {
    return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });
  }

  const { username } = await params;
  const target = await resolveTarget(username);
  if (!target) return NextResponse.json({ error: "USER_NOT_FOUND" }, { status: 404 });
  if (target.id === me.id)
    return NextResponse.json({ error: "Cannot follow yourself" }, { status: 400 });

  // Rate limit the follow ACTION (shared with DELETE) — bounds rapid
  // follow/unfollow flip-flop, never 429s an honest single toggle.
  // After auth + cheap validation (target exists, not self), before writes.
  const gate = await rateLimit(`follow:${me.id}`, SOCIAL_LIMITS.follow);
  if (!gate.ok) return rateLimited(gate.retryAfterMs);

  // Blocks refuse follows in BOTH directions.
  const blocked = await prisma.block.findFirst({
    where: {
      OR: [
        { blockerId: me.id, blockedId: target.id },
        { blockerId: target.id, blockedId: me.id },
      ],
    },
    select: { id: true },
  });
  if (blocked) return NextResponse.json({ error: "BLOCKED" }, { status: 403 });

  // Detect first-time-follow so we only fire NEW_FOLLOWER once.
  const existing = await prisma.follow.findUnique({
    where: {
      followerId_followingId: { followerId: me.id, followingId: target.id },
    },
  });

  // Private profiles reject new follow rows. Existing followers pass
  // through unchanged (we don't yank historical follows when the toggle
  // flips on). The Prisma client may not yet know about `isPrivate` if
  // generate is pending, so we read it through `as any` defensively.
  if (!existing) {
    const privacy = (await prisma.user.findUnique({
      where: { id: target.id },
      select: { isPrivate: true } as any,
    })) as { isPrivate?: boolean } | null;
    if (privacy?.isPrivate) {
      return NextResponse.json(
        { error: "PROFILE_PRIVATE" },
        { status: 403 }
      );
    }
  }
  const follow = await prisma.follow.upsert({
    where: {
      followerId_followingId: { followerId: me.id, followingId: target.id },
    },
    update: {},
    create: { followerId: me.id, followingId: target.id },
  });

  // AWAITED (beta item 4, founder 2026-10-23: "Follow alerts missing from
  // notifications"). This used to be fire-and-forget: on a serverless
  // runtime the function can be frozen the moment the response is sent,
  // before the block lookup, the preference read and the insert complete —
  // the follow landed, the bell row did not. Awaiting costs the follower
  // one indexed lookup and one insert of latency; a bell failure still
  // never fails the follow (logged, not thrown).
  if (!existing) {
    try {
      await createNotification({
        recipientId: target.id,
        actorId: me.id,
        type: "NEW_FOLLOWER",
      });
    } catch (e) {
      console.error(
        `[follow] NEW_FOLLOWER bell failed for ${me.id} -> ${target.id}:`,
        e instanceof Error ? e.message : e
      );
    }
  }

  return NextResponse.json({
    ok: true,
    following: true,
    notifyOn: follow.notifyOn,
  });
}

export async function DELETE(
  _: Request,
  { params }: { params: Promise<{ username: string }> }
) {
  let me;
  try {
    me = await requireUser();
  } catch {
    return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });
  }

  const { username } = await params;
  const target = await resolveTarget(username);
  if (!target) return NextResponse.json({ error: "USER_NOT_FOUND" }, { status: 404 });

  // Same action bucket as POST — unfollow is the other half of the toggle.
  const gate = await rateLimit(`follow:${me.id}`, SOCIAL_LIMITS.follow);
  if (!gate.ok) return rateLimited(gate.retryAfterMs);

  // deleteMany, never delete().catch(): a missing edge is count 0 (already
  // unfollowed — the same 200), while a real DB failure (pooler, timeout)
  // must answer 5xx. The client paints this answer as the server's word, so
  // a swallowed error would show a confirmed "Follow" over a live edge.
  try {
    await prisma.follow.deleteMany({
      where: { followerId: me.id, followingId: target.id },
    });
  } catch {
    return NextResponse.json({ error: "UNFOLLOW_FAILED" }, { status: 500 });
  }

  return NextResponse.json({ ok: true, following: false });
}

const PatchSchema = z.object({
  notifyOn: z.enum(["NONE", "POSTS", "POSTS_AND_REPLIES"]),
});

/** Update notification preference for an existing follow */
export async function PATCH(
  req: Request,
  { params }: { params: Promise<{ username: string }> }
) {
  let me;
  try {
    me = await requireUser();
  } catch {
    return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });
  }
  const { username } = await params;
  const target = await resolveTarget(username);
  if (!target)
    return NextResponse.json({ error: "USER_NOT_FOUND" }, { status: 404 });

  // Malformed or invalid bodies are the client's fault — surface a 400
  // instead of letting the ZodError bubble up as an opaque 500.
  let notifyOn: z.infer<typeof PatchSchema>["notifyOn"];
  try {
    ({ notifyOn } = PatchSchema.parse(await req.json()));
  } catch {
    return NextResponse.json({ error: "INVALID_BODY" }, { status: 400 });
  }
  const updated = await prisma.follow
    .update({
      where: {
        followerId_followingId: { followerId: me.id, followingId: target.id },
      },
      data: { notifyOn },
    })
    .catch(() => null);
  if (!updated)
    return NextResponse.json({ error: "NOT_FOLLOWING" }, { status: 404 });

  return NextResponse.json({ ok: true, notifyOn: updated.notifyOn });
}
