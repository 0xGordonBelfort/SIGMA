// GET /api/notifications — paginated bell feed for the current viewer.
// Each row includes the actor (id/username/avatarUrl), the linked post body
// (truncated), and the linked stream title so the UI can render rich one-liner
// summaries without N+1 lookups.
import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireUser } from "@/lib/auth";
import { resolvePostGates } from "@/lib/creatorSubs";
import { getDemoMode } from "@/lib/demoModeServer";
import { cachedFixtureCalloutIds } from "@/lib/callouts/fixtureSubject";
import { ordersForNotifications } from "@/lib/orders/server/notificationOrders";

export async function GET(req: Request) {
  let me;
  try {
    me = await requireUser();
  } catch {
    return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });
  }

  const url = new URL(req.url);
  const cursor = url.searchParams.get("cursor");
  // Clamp before Prisma sees it: `?limit=abc` reaches `take` as NaN (a
  // client-triggerable 500) and a negative one is read by Prisma as "from the
  // end", silently serving the last page as if it were the first. Same idiom
  // as posts/route.ts, where this was fixed and then never propagated.
  const rawLimit = Number(url.searchParams.get("limit") ?? 30);
  const limit = Math.min(
    50,
    Math.max(1, Number.isFinite(rawLimit) ? Math.trunc(rawLimit) : 30)
  );

  const where: any = { recipientId: me.id };
  // An unparseable cursor becomes an Invalid Date and throws inside the Prisma
  // filter. Reject it rather than dropping the filter and serving page one
  // dressed as page N — the INVALID_CURSOR rule from posts/route.ts.
  const cursorAt = cursor ? new Date(cursor) : null;
  if (cursorAt && Number.isNaN(cursorAt.getTime())) {
    return NextResponse.json({ error: "INVALID_CURSOR" }, { status: 400 });
  }
  if (cursorAt) where.createdAt = { lt: cursorAt };
  // Same filter as /notifications: with the viewer's demo switch off, CALLOUT
  // rows about a FIXTURE subject (src/lib/callouts/fixtureSubject.ts) are left
  // out. `calloutId: null` keeps every non-callout row (`notIn` never matches
  // NULL). A failed fixture read leaves the feed as it was.
  if (!(await getDemoMode())) {
    const fixtureIds = await cachedFixtureCalloutIds().catch(() => [] as string[]);
    if (fixtureIds.length > 0) {
      where.OR = [{ calloutId: null }, { calloutId: { notIn: fixtureIds } }];
    }
  }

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
        select: { id: true, body: true, parentPostId: true, authorId: true },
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
      // PRICE_ALERT rows carry alertId and nothing else usable — without this
      // the bell cannot name the token, the threshold or the tripped value,
      // so the row fell through to "did something."
      alert: {
        select: {
          subjectId: true,
          subjectLabel: true,
          metric: true,
          direction: true,
          threshold: true,
          triggeredValue: true,
        },
      },
    },
  });

  // SPOT_ORDER rows name a spot order, and the Notification table has no
  // order column (the link is SpotOrderEvent.notificationId), so the read
  // above is exactly what it was. The orders behind those rows are asked for
  // here, once. Never throws: with no orders tables yet, or on any failed
  // read, the map is empty and the row says only what it knows.
  const orderNotices = await ordersForNotifications(
    rows.filter((n) => n.type === "SPOT_ORDER").map((n) => n.id)
  );

  // Subscriber-only redaction (P4 security sweep) — a MENTION/QUOTE
  // notification can reference someone ELSE's gated post; the preview
  // snippet must not leak its body to a non-subscribing recipient.
  // (Like/comment notifications reference the RECIPIENT's own post,
  // which resolvePostGates lets the author read — unaffected.)
  const { locked } = await resolvePostGates({
    viewerId: me.id,
    posts: rows
      .filter((n) => n.post)
      .map((n) => ({ id: n.post!.id, authorId: n.post!.authorId })),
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
            body:
              n.post.body && !locked.has(n.post.id)
                ? n.post.body.slice(0, 140) +
                  (n.post.body.length > 140 ? "…" : "")
                : null,
            gated: locked.has(n.post.id),
            isReply: !!n.post.parentPostId,
            // The /notifications page's row shape (NotificationRowData)
            // reads parentPostId; its "Load older" pages come from here.
            parentPostId: n.post.parentPostId,
          }
        : null,
      conversationId: n.conversationId,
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
      // Decimal → string, the same rule /api/alerts states: a float here
      // would round a sub-cent threshold into a different number than the
      // one the user armed.
      alert: n.alert
        ? {
            subjectId: n.alert.subjectId,
            subjectLabel: n.alert.subjectLabel,
            metric: n.alert.metric,
            direction: n.alert.direction,
            threshold: n.alert.threshold.toString(),
            triggeredValue: n.alert.triggeredValue?.toString() ?? null,
          }
        : null,
      // The spot order behind a SPOT_ORDER row, as it is now. Null for
      // every other type, and where there is no order to name. The same
      // field the /notifications page puts on its rows.
      order: orderNotices.get(n.id) ?? null,
    })),
  });
}
