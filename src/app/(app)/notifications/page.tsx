// Bell feed — every recent action targeting the viewer.
//
// Server-renders the latest 30 notifications and marks the unread ones as
// read on render so the badge resets when you visit. Client hydration is
// minimal — the rows themselves are static <Link>s.
//
// ⚠ TEMPORARY: fixtures from src/lib/demoNotifications.ts, for the viewer's
// demo switch only, are appended to the real DB rows below so the founder
// can see a rich variety of notification types render in the UI while the
// relevant event emitters are still being wired up (super chat, prediction
// resolution, token buys, points). To remove, delete that file, this
// import and the `withMocks` merge step in the render path. The fixture
// list returns [] with the switch off, so those viewers already see DB
// rows alone.
import { Bell, CheckCircle2 } from "lucide-react";
import { prisma } from "@/lib/prisma";
import { requireUser } from "@/lib/auth";
import { getBadgesForUsers } from "@/lib/badges";
import { getMaxAiAccess } from "@/lib/connected-apps/access";
import { likelyPhone } from "@/lib/likelyPhone";
import { AlertsPhone } from "@/components/alerts/phone/AlertsPhone";
import { TwoLayouts } from "@/components/rewards/phone/TwoLayouts";
import { resolvePostGates } from "@/lib/creatorSubs";
import { getDemoMode } from "@/lib/demoModeServer";
import { cachedFixtureCalloutIds } from "@/lib/callouts/fixtureSubject";
import {
  demoNotifications,
  type NotificationRowData,
} from "@/lib/demoNotifications";
import Link from "next/link";
import { NotificationRow } from "@/components/notifications/NotificationRow";
import { EmptyMark } from "@/components/ui/EmptyList";
import { ordersForNotifications } from "@/lib/orders/server/notificationOrders";

/** Rows per page. Older pages are server-rendered through `?before=<ISO>`
 *  (keyset on createdAt) — NotificationRow pulls in server-only modules, so
 *  the paging stays on the server instead of a client list. */
const PAGE_SIZE = 50;

export const dynamic = "force-dynamic";

/** A phone has its own page (components/alerts/phone), which reads the same rows through
 *  /api/notifications and marks them read itself; a desktop has the feed below. */
export default async function NotificationsPage({
  searchParams,
}: {
  searchParams: Promise<{ before?: string }>;
}) {
  const me = await requireUser();
  const onPhone = await likelyPhone();
  const [{ unlocked }, badges] = await Promise.all([getMaxAiAccess(me), getBadgesForUsers([me.id]).catch(() => null)]);
  const phone = (
    <AlertsPhone
      maxUnlocked={unlocked}
      me={{
        id: me.id,
        username: me.username,
        displayName: me.displayName,
        avatarUrl: me.avatarUrl,
        badges: badges?.get(me.id) ?? [],
        joinedAt: me.createdAt.getTime(),
      }}
    />
  );
  // A browser that calls itself a phone's has the phone's page at any width, and none of the
  // desktop's reads.
  return <TwoLayouts desktop={onPhone ? phone : <DesktopBell searchParams={searchParams} />} phone={phone} likelyPhone={onPhone} />;
}

async function DesktopBell({
  searchParams,
}: {
  searchParams: Promise<{ before?: string }>;
}) {
  const me = await requireUser();
  const demo = await getDemoMode();
  // Older page: everything strictly before this instant. An unparseable
  // value is ignored (first page) rather than 500ing the bell.
  const { before: beforeRaw } = await searchParams;
  const beforeAt = beforeRaw ? new Date(beforeRaw) : null;
  const before = beforeAt && !Number.isNaN(beforeAt.getTime()) ? beforeAt : null;
  // With the switch off, CALLOUT rows about a FIXTURE subject (a call an
  // admin made on demo content — src/lib/callouts/fixtureSubject.ts) stay
  // out: that token or market does not exist for this viewer. POST
  // /api/callouts no longer fans those out; this covers rows written before.
  // The `calloutId: null` arm keeps every non-callout row (a bare `notIn`
  // never matches NULL). A failed fixture read leaves the feed as it was.
  const fixtureIds = demo
    ? []
    : await cachedFixtureCalloutIds().catch(() => [] as string[]);

  const rows = await prisma.notification.findMany({
    where: {
      recipientId: me.id,
      ...(before ? { createdAt: { lt: before } } : {}),
      ...(fixtureIds.length > 0
        ? { OR: [{ calloutId: null }, { calloutId: { notIn: fixtureIds } }] }
        : {}),
    },
    orderBy: { createdAt: "desc" },
    take: PAGE_SIZE,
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
          scheduledFor: true,
        },
      },
      callout: {
        select: { id: true, subjectKind: true, subjectName: true },
      },
      // Same reason as /api/notifications: a PRICE_ALERT row carries only
      // alertId, so without this the bell cannot name the token or the
      // threshold and the row renders as "did something."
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

  // Same reason, and the same call, as /api/notifications: a SPOT_ORDER row
  // names a spot order through the order's own history
  // (SpotOrderEvent.notificationId), because the Notification table has no
  // order column and the read above is exactly what it was. Never throws:
  // with no orders tables yet the map is empty and the row says only what it
  // knows.
  const orderNotices = await ordersForNotifications(
    rows.filter((n) => n.type === "SPOT_ORDER").map((n) => n.id)
  );

  // Mark all unread as read on view. Fire-and-forget — the badge will catch
  // up via its 30s poll if this fails for any reason.
  prisma.notification
    .updateMany({
      where: { recipientId: me.id, read: false },
      data: { read: true },
    })
    .catch(() => {});

  // Subscriber-only redaction (P4 security sweep) — a MENTION/QUOTE
  // notification can reference someone ELSE's gated post; the preview
  // line must not leak its body to a non-subscribing recipient.
  const { locked } = await resolvePostGates({
    viewerId: me.id,
    posts: rows
      .filter((n) => n.post)
      .map((n) => ({ id: n.post!.id, authorId: n.post!.authorId })),
  });

  // Shape real DB rows into the shared row type, then (demo mode only)
  // concat mocks and sort newest-first so they interleave naturally
  // with any real notifications that exist.
  const dbRows: NotificationRowData[] = rows.map((n) => ({
    id: n.id,
    type: n.type,
    read: n.read,
    createdAt: n.createdAt.toISOString(),
    actor: n.actor,
    post:
      n.post && locked.has(n.post.id) ? { ...n.post, body: null } : n.post,
    stream: n.stream,
    callout: n.callout,
    conversationId: n.conversationId,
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
    order: orderNotices.get(n.id) ?? null,
  }));
  const withMocks = [
    ...dbRows,
    // Fixture rows — [] with the viewer's demo switch off. `me` is threaded
    // in because the SIGMA-BADGE renewal fixture must be self-actored
    // (actorId === recipientId) to land on the badge branch, exactly like
    // its real emitter.
    // (First page only — fixtures are not history to page through.)
    ...(before ? [] : demoNotifications(me, demo)),
  ].sort(
    (a, b) =>
      new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
  );

  const unreadCount = withMocks.filter((n) => !n.read).length;
  const groups = groupByTime(withMocks);

  return (
    <div className="mx-auto max-w-[680px]">
      {/* Header — same grammar as the Portfolio / Communities pages: a green
          rounded glyph tile + black wordmark, with a live unread pill. */}
      <div className="mb-6 flex items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <span className="grid h-9 w-9 place-items-center rounded-2xl bg-green-400/15 text-green-300">
            <Bell size={19} />
          </span>
          <h1 className="text-[22px] font-black tracking-[0.04em] text-white">
            Notifications
          </h1>
        </div>
        {unreadCount > 0 ? (
          <span className="inline-flex items-center gap-1.5 rounded-full bg-green-400/12 px-3 py-1 text-[12px] font-bold text-green-300 ring-1 ring-inset ring-green-400/25">
            <span
              className="h-1.5 w-1.5 rounded-full bg-green-400"
              style={{ boxShadow: "0 0 6px rgba(74,222,128,0.9)" }}
            />
            {unreadCount} new
          </span>
        ) : (
          <span className="inline-flex items-center gap-1.5 rounded-full bg-ink-800 px-3 py-1 text-[12px] font-semibold text-ink-400 ring-1 ring-inset ring-white/5">
            <CheckCircle2 size={13} /> All caught up
          </span>
        )}
      </div>

      {withMocks.length === 0 ? (
        <div className="rounded-2xl border border-ink-700 bg-ink-900/40 px-6 py-20 text-center">
          <EmptyMark className="mb-6 lg:hidden" />
          <span className="mx-auto mb-3 grid h-12 w-12 place-items-center rounded-2xl bg-ink-800 text-ink-500 max-lg:hidden">
            <Bell size={22} />
          </span>
          <p className="text-sm font-semibold text-white">You&rsquo;re all caught up</p>
          <p className="mt-1 text-[13px] text-ink-500">
            New likes, replies, super chats and rewards will show up here.
          </p>
        </div>
      ) : (
        <div className="space-y-6">
          {GROUP_ORDER.map((g) =>
            groups[g].length ? (
              <section key={g}>
                <h2 className="mb-2 px-1 text-[11px] font-bold uppercase tracking-[0.18em] text-ink-500">
                  {GROUP_LABEL[g]}
                </h2>
                <div className="overflow-hidden rounded-2xl border border-ink-700/70 bg-ink-800">
                  <div className="divide-y divide-ink-700/60">
                    {groups[g].map((n) => (
                      <NotificationRow key={n.id} n={n} viewerId={me.id} />
                    ))}
                  </div>
                </div>
              </section>
            ) : null
          )}
        </div>
      )}
      {/* Anything older than the newest page used to be unreachable. */}
      {(rows.length === PAGE_SIZE || before) && (
        <div className="mt-4 flex items-center justify-between gap-3">
          {before ? (
            <Link
              href="/notifications"
              className="rounded-2xl border border-ink-700 px-4 py-2 text-[13px] font-bold text-ink-300 transition hover:bg-white/5 hover:text-white"
            >
              Back to latest
            </Link>
          ) : (
            <span />
          )}
          {rows.length === PAGE_SIZE && (
            <Link
              href={`/notifications?before=${encodeURIComponent(rows[rows.length - 1].createdAt.toISOString())}`}
              className="rounded-2xl border border-ink-700 px-4 py-2 text-[13px] font-bold text-ink-300 transition hover:bg-white/5 hover:text-white"
            >
              Older notifications
            </Link>
          )}
        </div>
      )}
    </div>
  );
}

type TimeGroup = "today" | "week" | "earlier";
const GROUP_ORDER: TimeGroup[] = ["today", "week", "earlier"];
const GROUP_LABEL: Record<TimeGroup, string> = {
  today: "Today",
  week: "This week",
  earlier: "Earlier",
};
function groupByTime(
  rows: NotificationRowData[]
): Record<TimeGroup, NotificationRowData[]> {
  const now = Date.now();
  const dayMs = 86_400_000;
  const out: Record<TimeGroup, NotificationRowData[]> = {
    today: [],
    week: [],
    earlier: [],
  };
  for (const n of rows) {
    const age = now - new Date(n.createdAt).getTime();
    if (age < dayMs) out.today.push(n);
    else if (age < 7 * dayMs) out.week.push(n);
    else out.earlier.push(n);
  }
  return out;
}

// NotificationRowData now lives in src/lib/demoNotifications.ts and the row
// renderer (with `decorate`, including the SUBSCRIPTION_RENEWAL_DUE
// actor-vs-recipient branch) in src/components/notifications/NotificationRow.tsx.
