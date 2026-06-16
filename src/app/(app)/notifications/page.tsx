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
import { DEMO_MODE } from "@/lib/demoMode";
import { Avatar } from "@/components/ui/Avatar";
import { DiamondGlyph } from "@/components/ui/DiamondGlyph";
import { formatRelative } from "@/lib/utils";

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
        select: { id: true, body: true, parentPostId: true },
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

  // Shape real DB rows into the shared row type, then (demo mode only)
  // concat mocks and sort newest-first so they interleave naturally
  // with any real notifications that exist.
  const dbRows: NotificationRowData[] = rows.map((n) => ({
    id: n.id,
    type: n.type,
    read: n.read,
    createdAt: n.createdAt.toISOString(),
    actor: n.actor,
    post: n.post,
    stream: n.stream,
    callout: n.callout,
  }));
  const withMocks = [...dbRows, ...(DEMO_MODE ? MOCK_NOTIFICATIONS : [])].sort(
    (a, b) =>
      new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
  );

  return (
    <div className="space-y-1">
      <h1 className="text-3xl font-extrabold tracking-tight flex items-center gap-2 mb-6">
        <Bell size={26} /> Notifications
      </h1>

      {withMocks.length === 0 ? (
        <div className="rounded-2xl border border-ink-600 px-6 py-16 text-center text-ink-400 text-sm">
          You're all caught up — no notifications yet.
        </div>
      ) : (
        <div className="rounded-2xl border border-ink-600 divide-y divide-ink-700 overflow-hidden">
          {withMocks.map((n) => (
            <NotificationRow key={n.id} n={n} />
          ))}
        </div>
      )}
    </div>
  );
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
}

function NotificationRow({ n }: NotificationRowProps) {
  const { Icon, color, summary, href } = decorate(n);
  const ago = formatRelative(new Date(n.createdAt));

  return (
    <Link
      href={href}
      className={
        "flex items-start gap-3 px-4 py-3 hover:bg-ink-800/50 transition " +
        (n.read ? "" : "bg-ink-900/40")
      }
    >
      <div className={"mt-0.5 " + color}>
        <Icon size={20} />
      </div>
      <Avatar
        src={n.actor.avatarUrl}
        alt={n.actor.username}
        size={36}
        className="!rounded-xl shrink-0"
      />
      <div className="flex-1 min-w-0">
        <div className="text-sm">
          <span className="font-bold">
            {n.actor.displayName ?? n.actor.username}
          </span>{" "}
          <span className="text-ink-300">{summary}</span>
        </div>
        {n.post?.body && (
          <div className="text-xs text-ink-400 truncate mt-0.5">
            &ldquo;{n.post.body.slice(0, 120)}
            {n.post.body.length > 120 ? "…" : ""}&rdquo;
          </div>
        )}
        {n.stream && (
          <div className="text-xs text-ink-400 truncate mt-0.5">
            {n.stream.title}
          </div>
        )}
        {n.callout?.subjectName && (
          <div className="text-xs text-ink-400 truncate mt-0.5">
            {n.callout.subjectName}
          </div>
        )}
        <div className="text-[11px] text-ink-500 mt-0.5">{ago}</div>
      </div>
      {!n.read && (
        <span
          className="mt-2 h-2 w-2 rounded-full bg-green-400 shrink-0"
          style={{
            boxShadow:
              "0 0 6px rgba(74, 222, 128, 0.85), 0 0 12px rgba(74, 222, 128, 0.5)",
          }}
        />
      )}
    </Link>
  );
}

function decorate(n: NotificationRowData) {
  switch (n.type) {
    case "LIKE":
      return {
        Icon: Heart,
        color: "text-pink-400",
        summary: "liked your post.",
        href: n.post ? `/posts/${n.post.id}` : "/feed",
      };
    case "REPLY":
      return {
        Icon: MessageCircle,
        color: "text-blue-400",
        summary: "replied to your post.",
        href: n.post ? `/posts/${n.post.id}` : "/feed",
      };
    case "REPOST":
      return {
        Icon: Repeat2,
        color: "text-green-400",
        summary: "reposted your post.",
        href: n.post ? `/posts/${n.post.id}` : "/feed",
      };
    case "QUOTE":
      return {
        Icon: Quote,
        color: "text-violet-400",
        summary: "quoted your post.",
        href: n.post ? `/posts/${n.post.id}` : "/feed",
      };
    case "SHARE":
      return {
        Icon: Share2,
        color: "text-cyan-400",
        summary: "shared your post.",
        href: n.post ? `/posts/${n.post.id}` : "/feed",
      };
    case "MENTION":
      return {
        Icon: AtSign,
        color: "text-amber-400",
        summary: "mentioned you.",
        href: n.post ? `/posts/${n.post.id}` : "/feed",
      };
    case "FOLLOW_LIVE":
      return {
        Icon: Radio,
        color: "text-red-400",
        summary: "started a live space.",
        href: n.stream ? `/streams/${n.stream.id}` : "/feed",
      };
    case "REMINDER_POST":
      return {
        Icon: Bell,
        color: "text-white",
        summary: "just posted — you have reminders on.",
        href: n.post ? `/posts/${n.post.id}` : `/profile/${n.actor.username}`,
      };
    case "NEW_FOLLOWER":
      return {
        Icon: UserPlus,
        color: "text-white",
        summary: "started following you.",
        href: `/profile/${n.actor.username}`,
      };
    case "CALLOUT":
      return {
        Icon: Megaphone,
        color: "text-green-400",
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
        color: "text-green-400",
        summary: n.meta?.amountUsd
          ? `sent a $${n.meta.amountUsd} super chat.`
          : "sent a super chat.",
        href: n.stream ? `/streams/${n.stream.id}` : "/feed",
      };
    case "TOKEN_BUY":
      return {
        Icon: Coins,
        color: "text-green-300",
        summary:
          n.meta?.tokenAmount && n.meta?.tokenTicker
            ? `bought ${n.meta.tokenAmount} $${n.meta.tokenTicker}.`
            : "bought your token.",
        href: "/launchpad",
      };
    case "MARKET_RESOLVED":
      return {
        Icon: CheckCircle2,
        color: "text-blue-300",
        summary: n.meta?.outcome
          ? `your market resolved ${n.meta.outcome}.`
          : "your market resolved.",
        href: "/prediction-markets",
      };
    case "POINTS_EARNED":
      return {
        Icon: ({ size }: { size?: number }) => (
          <DiamondGlyph size={size ?? 18} className="text-green-300" />
        ),
        color: "text-green-300",
        summary: n.meta?.pointsAmount
          ? `you earned ${n.meta.pointsAmount.toLocaleString()} diamonds.`
          : "you earned diamonds.",
        href: "/parlor",
      };
    case "SUBSCRIPTION_RENEWAL_DUE":
      return {
        Icon: Bell,
        color: "text-amber-300",
        summary:
          "your Sigma membership renews in 24h — confirm payment to keep access.",
        href: "/settings",
      };
    case "SUBSCRIPTION_PAYMENT_FAILED":
      return {
        Icon: Bell,
        color: "text-red-400",
        summary:
          "subscription payment failed — pay within 24h to avoid a freeze.",
        href: "/settings",
      };
    default:
      return {
        Icon: Bell,
        color: "text-ink-300",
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
