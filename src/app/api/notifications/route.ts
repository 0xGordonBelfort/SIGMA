// GET /api/notifications — paginated bell feed for the current viewer.
// Each row includes the actor (id/username/avatarUrl), the linked post body
// (truncated), and the linked stream title so the UI can render rich one-liner
// summaries without N+1 lookups.
import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireUser } from "@/lib/auth";

export async function GET(req: Request) {
  let me;
  try {
    me = await requireUser();
  } catch {
    return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });
  }

  const url = new URL(req.url);
  const cursor = url.searchParams.get("cursor");
  const limit = Math.min(50, Number(url.searchParams.get("limit") ?? 30));

  const where: any = { recipientId: me.id };
  if (cursor) where.createdAt = { lt: new Date(cursor) };

  const rows = await prisma.notification.findMany({
    where,
    orderBy: { createdAt: "desc" },
    take: limit,
    include: {
      actor: {
        select: {
          id: true,
          username: true,
          displayName: true,
          avatarUrl: true,
        },
      },
      post: {
        select: { id: true, body: true, parentPostId: true },
      },
      stream: {
        select: {
          id: true,
          title: true,
          status: true,
          backgroundUrl: true,
          scheduledFor: true,
        },
      },
      callout: {
        select: { id: true, subjectKind: true, subjectName: true },
      },
    },
  });

  return NextResponse.json({
    notifications: rows.map((n) => ({
      id: n.id,
      type: n.type,
      read: n.read,
      createdAt: n.createdAt.toISOString(),
      actor: n.actor,
      post: n.post
        ? {
            id: n.post.id,
            body: n.post.body
              ? n.post.body.slice(0, 140) +
                (n.post.body.length > 140 ? "…" : "")
              : null,
            isReply: !!n.post.parentPostId,
          }
        : null,
      stream: n.stream
        ? {
            id: n.stream.id,
            title: n.stream.title,
            status: n.stream.status,
            backgroundUrl: n.stream.backgroundUrl,
            scheduledFor: n.stream.scheduledFor?.toISOString() ?? null,
          }
        : null,
      callout: n.callout
        ? {
            id: n.callout.id,
            subjectKind: n.callout.subjectKind,
            subjectName: n.callout.subjectName,
          }
        : null,
    })),
  });
}
