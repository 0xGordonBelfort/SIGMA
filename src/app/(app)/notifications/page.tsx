// Bell feed — every recent action targeting the viewer.
//
// Server-renders the latest 30 notifications and marks the unread ones as
// read on render so the badge resets when you visit. Client hydration is
// minimal — the rows themselves are static <Link>s.
import Link from "next/link";
import { Bell, Heart, Repeat2, Quote, MessageCircle, AtSign, Radio, UserPlus, Megaphone } from "lucide-react";
import { prisma } from "@/lib/prisma";
import { requireUser } from "@/lib/auth";
import { Avatar } from "@/components/ui/Avatar";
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

  return (
    <div className="space-y-1">
      <h1 className="text-3xl font-extrabold tracking-tight flex items-center gap-2 mb-6">
        <Bell size={26} /> Notifications
      </h1>

      {rows.length === 0 ? (
        <div className="rounded-2xl border border-ink-600 px-6 py-16 text-center text-ink-400 text-sm">
          You're all caught up — no notifications yet.
        </div>
      ) : (
        <div className="rounded-2xl border border-ink-600 divide-y divide-ink-700 overflow-hidden">
          {rows.map((n) => (
            <NotificationRow
              key={n.id}
              n={{
                id: n.id,
                type: n.type,
                read: n.read,
                createdAt: n.createdAt.toISOString(),
                actor: n.actor,
                post: n.post,
                stream: n.stream,
                callout: n.callout,
              }}
            />
          ))}
        </div>
      )}
    </div>
  );
}

interface NotificationRowProps {
  n: {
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
    post: { id: string; body: string | null; parentPostId: string | null } | null;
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
  };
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
            "{n.post.body.slice(0, 120)}
            {n.post.body.length > 120 ? "…" : ""}"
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

function decorate(n: NotificationRowProps["n"]) {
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
        summary: "is live now.",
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
        href: n.callout?.subjectKind === "MARKET" ? "/prediction-markets" : "/launchpad",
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
