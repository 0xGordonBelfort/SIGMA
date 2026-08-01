// Bell feed — every recent action targeting the viewer.
//
// Server-renders the latest 30 notifications and marks the unread ones as
// read on render so the badge resets when you visit. Client hydration is
// minimal — the rows themselves are static <Link>s.
//
// ⚠ TEMPORARY: a hardcoded `MOCK_NOTIFICATIONS` array is appended to
// the real DB rows below (DEMO_MODE only) so the founder can see a rich
// variety of notification types render in the UI while the relevant
// event emitters are still being wired up (super chat, prediction
// resolution, token buys, points). To remove, delete MOCK_NOTIFICATIONS
// + the `withMocks` merge step in the render path.
import Link from "next/link";
import {
  AtSign,
  Award,
  Bell,
  CheckCircle2,
  Coins,
  Heart,
  Mail,
  Megaphone,
  MessageCircle,
  Quote,
  Radio,
  Repeat2,
  Share2,
  UserPlus,
} from "lucide-react";
import { prisma } from "@/lib/prisma";
import { requireUser } from "@/lib/auth";
import { resolvePostGates } from "@/lib/creatorSubs";
import { DEMO_MODE } from "@/lib/demoMode";
import { Avatar } from "@/components/ui/Avatar";
import { DiamondGlyph } from "@/components/ui/DiamondGlyph";
import { cn, formatRelative } from "@/lib/utils";

export const dynamic = "force-dynamic";

export default async function NotificationsPage() {
  const me = await requireUser();

  const rows = await prisma.notification.findMany({
    where: { recipientId: me.id },
    orderBy: { createdAt: "desc" },
    take: 50,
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
    },
  });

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
  }));
  const withMocks = [...dbRows, ...(DEMO_MODE ? MOCK_NOTIFICATIONS : [])].sort(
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
          <span className="mx-auto mb-3 grid h-12 w-12 place-items-center rounded-2xl bg-ink-800 text-ink-500">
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

interface NotificationRowData {
  id: string;
  type: string;
  read: boolean;
  createdAt: string;
  actor: {
    id: string;
    username: string;
    displayName: string | null;
    avatarUrl: string | null;
  };
  post: {
    id: string;
    body: string | null;
    parentPostId: string | null;
  } | null;
  stream: {
    id: string;
    title: string;
    status: string;
    scheduledFor: Date | null;
  } | null;
  callout: {
    id: string;
    subjectKind: "TOKEN" | "MARKET";
    subjectName: string | null;
  } | null;
  /** Set for MESSAGE notifications — links to the DM thread. */
  conversationId?: string | null;
  /** Optional carrier for amounts/labels that mock-only types
   *  (super chat, token buy, points earned, market resolved) need
   *  to render. Real DB notifications don't set this. */
  meta?: {
    amountUsd?: number;
    tokenTicker?: string;
    tokenAmount?: string;
    pointsAmount?: number;
    outcome?: string;
    streamTitle?: string;
  };
}

interface NotificationRowProps {
  n: NotificationRowData;
  /** The signed-in user's id — every row above is queried with
   *  `recipientId: me.id`, so this IS the row's recipientId. `decorate`
   *  compares it against `actor.id` to tell a CREATOR subscription
   *  notice apart from a Sigma-badge/org one (see the
   *  SUBSCRIPTION_RENEWAL_DUE case). */
  viewerId: string;
}

function NotificationRow({ n, viewerId }: NotificationRowProps) {
  const { Icon, rgb, summary, href, chip } = decorate(n, viewerId);
  const ago = formatRelative(new Date(n.createdAt));
  const preview =
    n.post?.body ?? n.stream?.title ?? n.callout?.subjectName ?? null;

  return (
    <Link
      href={href}
      className={cn(
        "group relative flex items-start gap-3 px-4 py-3.5 transition-colors hover:bg-ink-700/40",
        !n.read && "bg-ink-900/45"
      )}
    >
      {/* Unread accent rail — tinted to the notification's own color. */}
      {!n.read && (
        <span
          aria-hidden
          className="absolute inset-y-1.5 left-0 w-[3px] rounded-full"
          style={{ background: `rgb(${rgb})`, boxShadow: `0 0 8px rgba(${rgb},0.6)` }}
        />
      )}

      {/* Type glyph in a tinted rounded tile (KPI-tile grammar). */}
      <span
        className="mt-0.5 grid h-9 w-9 shrink-0 place-items-center rounded-2xl"
        style={{ background: `rgba(${rgb},0.14)`, color: `rgb(${rgb})` }}
      >
        <Icon size={17} />
      </span>

      <Avatar
        src={n.actor.avatarUrl}
        alt={n.actor.username}
        size={38}
        className="!rounded-xl shrink-0"
      />

      <div className="min-w-0 flex-1">
        <div className="text-[13.5px] leading-snug">
          <span className="font-bold text-white">
            {n.actor.displayName ?? n.actor.username}
          </span>{" "}
          <span className="text-ink-300">{summary}</span>
        </div>
        {preview && (
          <div className="mt-0.5 truncate text-[12px] text-ink-500">
            {n.post?.body ? `“${preview.slice(0, 120)}${preview.length > 120 ? "…" : ""}”` : preview}
          </div>
        )}
        <div className="mt-1 text-[11px] font-medium text-ink-500">{ago}</div>
      </div>

      {/* Dopamine value chip (super chat / token buy / points / resolution). */}
      {chip ? (
        <div className="mt-0.5 shrink-0">{chip}</div>
      ) : (
        !n.read && (
          <span
            className="mt-2 h-2 w-2 shrink-0 rounded-full bg-green-400"
            style={{
              boxShadow:
                "0 0 6px rgba(74, 222, 128, 0.85), 0 0 12px rgba(74, 222, 128, 0.5)",
            }}
          />
        )
      )}
    </Link>
  );
}

/** Celebratory value pill for the high-dopamine events. */
function ValueChip({
  rgb,
  children,
  glyph,
}: {
  rgb: string;
  children: React.ReactNode;
  glyph?: React.ReactNode;
}) {
  return (
    <span
      className="inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[12px] font-extrabold tabular-nums"
      style={{
        background: `rgba(${rgb},0.15)`,
        color: `rgb(${rgb})`,
        boxShadow: `0 0 10px rgba(${rgb},0.28)`,
      }}
    >
      {glyph}
      {children}
    </span>
  );
}

interface Decorated {
  Icon: (props: { size?: number }) => React.ReactNode;
  /** Accent colour "r,g,b" — tints the glyph tile, unread rail + chips. */
  rgb: string;
  summary: string;
  href: string;
  /** Celebratory value pill for high-dopamine events. */
  chip?: React.ReactNode;
}

function decorate(n: NotificationRowData, viewerId: string): Decorated {
  switch (n.type) {
    case "LIKE":
      return {
        Icon: Heart,
        rgb: "244,114,182",
        summary: "liked your post.",
        href: n.post ? `/posts/${n.post.id}` : "/feed",
      };
    case "REPLY":
      return {
        Icon: MessageCircle,
        rgb: "96,165,250",
        summary: "replied to your post.",
        href: n.post ? `/posts/${n.post.id}` : "/feed",
      };
    case "REPOST":
      return {
        Icon: Repeat2,
        rgb: "74,222,128",
        summary: "reposted your post.",
        href: n.post ? `/posts/${n.post.id}` : "/feed",
      };
    case "QUOTE":
      return {
        Icon: Quote,
        rgb: "167,139,250",
        summary: "quoted your post.",
        href: n.post ? `/posts/${n.post.id}` : "/feed",
      };
    case "SHARE":
      return {
        Icon: Share2,
        rgb: "34,211,238",
        summary: "shared your post.",
        href: n.post ? `/posts/${n.post.id}` : "/feed",
      };
    case "MENTION":
      return {
        Icon: AtSign,
        rgb: "251,191,36",
        summary: "mentioned you.",
        href: n.post ? `/posts/${n.post.id}` : "/feed",
      };
    case "FOLLOW_LIVE":
      return {
        Icon: Radio,
        rgb: "248,113,113",
        summary: "started a live space.",
        href: n.stream ? `/streams/${n.stream.id}` : "/feed",
      };
    case "REMINDER_POST":
      return {
        Icon: Bell,
        rgb: "148,163,184",
        summary: "just posted — you have reminders on.",
        href: n.post ? `/posts/${n.post.id}` : `/profile/${n.actor.username}`,
      };
    case "NEW_FOLLOWER":
      return {
        Icon: UserPlus,
        rgb: "125,211,252",
        summary: "started following you.",
        href: `/profile/${n.actor.username}`,
      };
    case "MESSAGE":
      return {
        Icon: Mail,
        rgb: "74,222,128",
        summary: "sent you a message.",
        href: n.conversationId ? `/messages/${n.conversationId}` : "/messages",
      };
    case "CALLOUT":
      return {
        Icon: Megaphone,
        rgb: "74,222,128",
        summary: n.callout?.subjectName
          ? `just called ${n.callout.subjectName}.`
          : "just made a call.",
        href:
          n.callout?.subjectKind === "MARKET"
            ? "/prediction-markets"
            : "/launchpad",
      };
    case "SUPER_CHAT":
      return {
        Icon: Award,
        rgb: "74,222,128",
        summary: "sent you a super chat.",
        href: n.stream ? `/streams/${n.stream.id}` : "/feed",
        chip: n.meta?.amountUsd ? (
          <ValueChip rgb="74,222,128">${n.meta.amountUsd}</ValueChip>
        ) : undefined,
      };
    case "TOKEN_BUY":
      return {
        Icon: Coins,
        rgb: "134,239,172",
        summary: n.meta?.tokenTicker
          ? `aped your $${n.meta.tokenTicker}.`
          : "bought your token.",
        href: "/launchpad",
        chip: n.meta?.tokenAmount ? (
          <ValueChip rgb="134,239,172">+{n.meta.tokenAmount}</ValueChip>
        ) : undefined,
      };
    case "MARKET_RESOLVED": {
      const win = n.meta?.outcome?.toUpperCase() === "YES";
      return {
        Icon: CheckCircle2,
        rgb: win ? "74,222,128" : "96,165,250",
        summary: "your market resolved.",
        href: "/prediction-markets",
        chip: n.meta?.outcome ? (
          <ValueChip
            rgb={win ? "74,222,128" : "248,113,113"}
            glyph={<CheckCircle2 size={12} />}
          >
            {n.meta.outcome}
          </ValueChip>
        ) : undefined,
      };
    }
    case "POINTS_EARNED":
      return {
        Icon: ({ size }: { size?: number }) => (
          <DiamondGlyph size={size ?? 18} />
        ),
        rgb: "74,222,128",
        summary: "you earned diamonds.",
        href: "/leaderboard",
        chip: n.meta?.pointsAmount ? (
          <ValueChip
            rgb="74,222,128"
            glyph={<DiamondGlyph size={12} />}
          >
            +{n.meta.pointsAmount.toLocaleString()}
          </ValueChip>
        ) : undefined,
      };
    // Perk-only lapse copy (badge-billing phase 2): a lapse pauses the
    // badge + perks, it NEVER touches account access — the old "keep
    // access"/"avoid a freeze" wording described the retired gate.
    // /renew resolves what's due server-side (org dashboard vs the
    // Matrix pay modal) since notifications carry no payload.
    //
    // TWO DIFFERENT PRODUCTS SHARE THIS ONE TYPE, and the Notification
    // model has no payload/subscriptionId column to tell them apart, so
    // the discriminator is WHO THE ACTOR IS:
    //
    //   actorId === recipientId  → Sigma BADGE or ORG renewal. Both
    //     emitters set the actor to the recipient themselves:
    //     /api/subscriptions/cron/renewals PASS A (`recipientId:
    //     sub.userId, actorId: sub.userId`) and PASS C1 (`recipientId:
    //     org.ownerId, actorId: org.ownerId`). Copy + /renew below are
    //     LIVE today — do not change them.
    //
    //   actorId !== recipientId  → CREATOR subscription renewal. The
    //     creator-subs cron sets the actor to the CREATOR
    //     (`recipientId: sub.subscriberId, actorId: sub.creatorId` in
    //     sendCreatorSubRenewalPrompts) and skips self-subs outright,
    //     so it can never produce a self-actor row. Sending this fan to
    //     /renew would pitch them an $18 Matrix badge they never asked
    //     for — wrong product, wrong price. They belong on the
    //     creator's profile, where the "Subscribed ✓" chip opens the
    //     manage/cancel sheet.
    //
    // The shared createNotification() helper can never manufacture a
    // self-actor row (it early-returns when recipientId === actorId),
    // so every actor===recipient row here really is a direct-create
    // from a billing route.
    //
    // ⚠️ KNOWN GAP, NOT FIXABLE FROM THIS FILE: runCreatorSubLifecycle's
    // grace-rollover nudge (src/lib/creatorSubs.ts) sets `actorId:
    // r.subscriberId` — a creator-sub row wearing the badge shape. It
    // falls into the badge branch below and there is no field that
    // could tell it apart. The one-line fix is in that emitter (use
    // creatorId); until then that specific nudge still misroutes.
    case "SUBSCRIPTION_RENEWAL_DUE":
      if (n.actor.id !== viewerId) {
        return {
          Icon: Bell,
          rgb: "251,191,36",
          summary:
            "your monthly subscription renews in 24h — manage it on their profile.",
          href: `/profile/${n.actor.username}`,
        };
      }
      return {
        Icon: Bell,
        rgb: "251,191,36",
        summary:
          "your Sigma badge renews in 24h — renew to keep your badge & perks.",
        href: "/renew",
      };
    case "SUBSCRIPTION_PAYMENT_FAILED":
      return {
        Icon: Bell,
        rgb: "248,113,113",
        summary:
          "subscription payment failed — renew within 24h to keep your badge (your account stays active).",
        href: "/renew",
      };
    default:
      return {
        Icon: Bell,
        rgb: "148,163,184",
        summary: "did something.",
        href: "/feed",
      };
  }
}

/* ──────────────────────────────────────────────────────────────────
 * MOCK NOTIFICATIONS (TEMPORARY)
 *
 * Hardcoded variety used during dev so the notifications surface
 * always renders a full range of states — like, repost, mention,
 * super chat with amount, market resolution, token buy with amount,
 * live space started, points earned, etc. Delete this block (and
 * the `withMocks` merge above) once the real event emitters ship.
 *
 * Timestamps span "5m ago" → "2d ago" so the relative-time
 * formatter exercises every branch.
 * ─────────────────────────────────────────────────────────────────*/

function pravatar(seed: string, size = 96): string {
  return `https://i.pravatar.cc/${size}?u=${encodeURIComponent(seed)}`;
}
function minutesAgo(m: number): string {
  return new Date(Date.now() - m * 60_000).toISOString();
}
function hoursAgo(h: number): string {
  return new Date(Date.now() - h * 60 * 60_000).toISOString();
}
function daysAgo(d: number): string {
  return new Date(Date.now() - d * 24 * 60 * 60_000).toISOString();
}

const SIGMA_SYSTEM_ACTOR = {
  id: "sigma-system",
  username: "sigma",
  displayName: "Sigma",
  avatarUrl: pravatar("sigma-system"),
};

const MOCK_NOTIFICATIONS: NotificationRowData[] = [
  {
    id: "mock-1-like",
    type: "LIKE",
    read: false,
    createdAt: minutesAgo(5),
    actor: {
      id: "u-alphavega",
      username: "alphavega",
      displayName: "Alpha Vega",
      avatarUrl: pravatar("alphavega"),
    },
    post: {
      id: "mock-post-1",
      body: "Just shipped the new Trading View layout — feels insane to scroll through.",
      parentPostId: null,
    },
    stream: null,
    callout: null,
  },
  {
    id: "mock-2-reply",
    type: "REPLY",
    read: false,
    createdAt: minutesAgo(12),
    actor: {
      id: "u-degenpriest",
      username: "degenpriest",
      displayName: "Degen Priest",
      avatarUrl: pravatar("degenpriest"),
    },
    post: {
      id: "mock-post-1",
      body: "@you this is going to print — when's the next presale?",
      parentPostId: "mock-post-1",
    },
    stream: null,
    callout: null,
  },
  {
    id: "mock-3-repost",
    type: "REPOST",
    read: false,
    createdAt: minutesAgo(28),
    actor: {
      id: "u-chartwitch",
      username: "chartwitch",
      displayName: "Chart Witch",
      avatarUrl: pravatar("chartwitch"),
    },
    post: {
      id: "mock-post-1",
      body: "Just shipped the new Trading View layout — feels insane to scroll through.",
      parentPostId: null,
    },
    stream: null,
    callout: null,
  },
  {
    id: "mock-4-follower",
    type: "NEW_FOLLOWER",
    read: false,
    createdAt: minutesAgo(45),
    actor: {
      id: "u-lurkerlord",
      username: "lurkerlord",
      displayName: "Lurker Lord",
      avatarUrl: pravatar("lurkerlord"),
    },
    post: null,
    stream: null,
    callout: null,
  },
  {
    id: "mock-5-mention",
    type: "MENTION",
    read: false,
    createdAt: hoursAgo(1),
    actor: {
      id: "u-mevmoth",
      username: "mevmoth",
      displayName: "MEV Moth",
      avatarUrl: pravatar("mevmoth"),
    },
    post: {
      id: "mock-post-2",
      body: "@you the new dashboard looks unreal. is the points playbook live yet?",
      parentPostId: null,
    },
    stream: null,
    callout: null,
  },
  {
    id: "mock-6-superchat",
    type: "SUPER_CHAT",
    read: false,
    createdAt: hoursAgo(2),
    actor: {
      id: "u-alphavega",
      username: "alphavega",
      displayName: "Alpha Vega",
      avatarUrl: pravatar("alphavega"),
    },
    post: null,
    stream: {
      id: "mock-stream-1",
      title: "Token Launch Q&A — live commentary",
      status: "LIVE",
      scheduledFor: null,
    },
    callout: null,
    meta: { amountUsd: 25 },
  },
  {
    id: "mock-7-market-resolved",
    type: "MARKET_RESOLVED",
    read: false,
    createdAt: hoursAgo(3),
    actor: SIGMA_SYSTEM_ACTOR,
    post: null,
    stream: null,
    callout: {
      id: "mock-callout-1",
      subjectKind: "MARKET",
      subjectName: "Will $DOGE2 hit $1B FDV by Friday?",
    },
    meta: { outcome: "YES" },
  },
  {
    id: "mock-8-token-buy",
    type: "TOKEN_BUY",
    read: false,
    createdAt: hoursAgo(4),
    actor: {
      id: "u-degenpriest",
      username: "degenpriest",
      displayName: "Degen Priest",
      avatarUrl: pravatar("degenpriest"),
    },
    post: null,
    stream: null,
    callout: {
      id: "mock-callout-2",
      subjectKind: "TOKEN",
      subjectName: "$WINNERSHIP",
    },
    meta: { tokenAmount: "50,000", tokenTicker: "WINNERSHIP" },
  },
  {
    id: "mock-9-live-space",
    type: "FOLLOW_LIVE",
    read: true,
    createdAt: hoursAgo(6),
    actor: {
      id: "u-chartwitch",
      username: "chartwitch",
      displayName: "Chart Witch",
      avatarUrl: pravatar("chartwitch"),
    },
    post: null,
    stream: {
      id: "mock-stream-2",
      title: "Late-night chart breakdown — open mic",
      status: "LIVE",
      scheduledFor: null,
    },
    callout: null,
  },
  {
    id: "mock-10-share",
    type: "SHARE",
    read: true,
    createdAt: hoursAgo(9),
    actor: {
      id: "u-mevmoth",
      username: "mevmoth",
      displayName: "MEV Moth",
      avatarUrl: pravatar("mevmoth"),
    },
    post: {
      id: "mock-post-3",
      body: "Founder dashboard v6 is shipping today — Points Playbook editable inline.",
      parentPostId: null,
    },
    stream: null,
    callout: null,
  },
  {
    id: "mock-11-points",
    type: "POINTS_EARNED",
    read: true,
    createdAt: hoursAgo(14),
    actor: SIGMA_SYSTEM_ACTOR,
    post: null,
    stream: null,
    callout: {
      id: "mock-callout-3",
      subjectKind: "TOKEN",
      subjectName: "Live attendance bonus · 5 hours",
    },
    meta: { pointsAmount: 250 },
  },
  {
    id: "mock-12-like-2",
    type: "LIKE",
    read: true,
    createdAt: daysAgo(1),
    actor: {
      id: "u-lurkerlord",
      username: "lurkerlord",
      displayName: "Lurker Lord",
      avatarUrl: pravatar("lurkerlord"),
    },
    post: {
      id: "mock-post-4",
      body: "shipping max ai co-pilot tomorrow. it answers founder questions about platform metrics.",
      parentPostId: null,
    },
    stream: null,
    callout: null,
  },
  {
    id: "mock-13-follower-2",
    type: "NEW_FOLLOWER",
    read: true,
    createdAt: daysAgo(1),
    actor: {
      id: "u-newfan88",
      username: "newfan88",
      displayName: "New Fan",
      avatarUrl: pravatar("newfan88"),
    },
    post: null,
    stream: null,
    callout: null,
  },
  {
    id: "mock-14-live-space-2",
    type: "FOLLOW_LIVE",
    read: true,
    createdAt: daysAgo(2),
    actor: {
      id: "u-blockchainrebels",
      username: "blockchainrebels",
      displayName: "Blockchain Rebels",
      avatarUrl: pravatar("blockchainrebels"),
    },
    post: null,
    stream: {
      id: "mock-stream-3",
      title: "Founder AMA — what's coming Q3",
      status: "ENDED",
      scheduledFor: null,
    },
    callout: null,
  },
];
