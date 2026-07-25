// Per-stream reminder. POST creates a timeline post on the viewer's
// behalf (so their followers see the upcoming/live space) and pins the
// reminder row. DELETE removes both. GET reports whether the viewer
// already has a reminder set, used by clients that need to hydrate
// state without going through shapePosts.
import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireUser, getCurrentUser } from "@/lib/auth";

/**
 * Returns the Prisma model accessor for StreamReminder, or null if the
 * generated client doesn't know about it yet (i.e. `prisma generate` hasn't
 * been rerun). Lets callers degrade gracefully rather than 500ing.
 */
function reminderModel() {
  const m = (prisma as any).streamReminder;
  return m && typeof m.findUnique === "function" ? m : null;
}

export async function GET(
  _: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const me = await getCurrentUser();
  const { id } = await params;
  if (!me) return NextResponse.json({ reminded: false });
  const m = reminderModel();
  if (!m) return NextResponse.json({ reminded: false });
  const row = await m.findUnique({
    where: { userId_streamId: { userId: me.id, streamId: id } },
  });
  return NextResponse.json({ reminded: !!row });
}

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
  const { id: streamId } = await params;
  const stream = await prisma.stream.findUnique({
    where: { id: streamId },
    select: { id: true, status: true, title: true },
  });
  if (!stream) {
    return NextResponse.json({ error: "STREAM_NOT_FOUND" }, { status: 404 });
  }
  // Reminders are for upcoming spaces only — a LIVE space is already
  // happening (use Join Live), and an ENDED space can't be reminded for.
  if (stream.status !== "SCHEDULED") {
    return NextResponse.json(
      { error: "REMINDERS_ONLY_FOR_SCHEDULED" },
      { status: 409 }
    );
  }

  const m = reminderModel();
  if (!m) {
    return NextResponse.json(
      { error: "REMINDERS_NOT_AVAILABLE" },
      { status: 503 }
    );
  }

  // Idempotent — return the existing reminder if it's already set.
  const existing = await m.findUnique({
    where: { userId_streamId: { userId: me.id, streamId } },
  });
  if (existing) {
    return NextResponse.json({ reminded: true, postId: existing.postId });
  }

  // Stream is guaranteed SCHEDULED at this point (the early-return above
  // rejects every other status), so the post copy can be specific.
  const body = "🔔 Reminder set — see you there";

  // Create the timeline post first; the reminder row references it.
  const post = await prisma.post.create({
    data: {
      authorId: me.id,
      body,
      type: "TEXT",
      streamId,
    },
  });
  const reminder = await m.create({
    data: {
      userId: me.id,
      streamId,
      postId: post.id,
    },
  });

  return NextResponse.json({
    reminded: true,
    postId: post.id,
    reminderId: reminder.id,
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
  const { id: streamId } = await params;
  const m = reminderModel();
  if (!m) return NextResponse.json({ reminded: false, deletedPostId: null });
  const existing = await m.findUnique({
    where: { userId_streamId: { userId: me.id, streamId } },
  });
  if (!existing) {
    return NextResponse.json({ reminded: false, deletedPostId: null });
  }
  // Delete the reminder row + the post it spawned. We do them in a
  // transaction so neither survives a partial failure.
  await prisma.$transaction(async (tx) => {
    if (existing.postId) {
      await tx.post.delete({ where: { id: existing.postId } }).catch(() => {});
    }
    await (tx as any).streamReminder.delete({ where: { id: existing.id } });
  });
  // Report WHICH post went away so a client rendering that bubble can drop
  // it (the row is gone — ♥ / bookmark / Reply on it would hit a deleted
  // post). Clients that don't care simply ignore the extra field.
  return NextResponse.json({
    reminded: false,
    deletedPostId: existing.postId ?? null,
  });
}
