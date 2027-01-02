// One row of the bell feed — the type glyph, the actor, the preview line and
// the dopamine value chip. Extracted from src/app/(app)/notifications/page.tsx
// so the renderer can also be mounted outside the auth wall (the dev-only
// /inbox-preview route) without duplicating a single branch of `decorate`.
//
// Server-renderable: no hooks, no client state — the page renders these
// directly and they hydrate as plain <Link>s.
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
import { Avatar } from "@/components/ui/Avatar";
import { DiamondGlyph } from "@/components/ui/DiamondGlyph";
import { cn, formatRelative } from "@/lib/utils";
import type { NotificationRowData } from "@/lib/demoNotifications";
import {
  describeAlert,
  type AlertDirection,
  type AlertMetric,
} from "@/lib/alerts";
import { orderNoticeHref, orderNoticeLine } from "@/lib/orders/notice";

interface NotificationRowProps {
  n: NotificationRowData;
  /** The signed-in user's id — every row above is queried with
   *  `recipientId: me.id`, so this IS the row's recipientId. `decorate`
   *  compares it against `actor.id` to tell a CREATOR subscription
   *  notice apart from a Sigma-badge/org one (see the
   *  SUBSCRIPTION_RENEWAL_DUE case). */
  viewerId: string;
}

export function NotificationRow({ n, viewerId }: NotificationRowProps) {
  const { Icon, rgb, summary, href: decoratedHref, chip } = decorate(n, viewerId);
  // DEMO ROWS ONLY: decorate()'s destination points at a post / profile /
  // stream id that the frozen database has no row for, so a fixture row
  // carries its own real-route href. Real rows never set hrefOverride and
  // keep decorate()'s href untouched.
  const href = n.hrefOverride ?? decoratedHref;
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
        // Deep-link the token itself when the row carries its mint; the bare
        // board is only the no-mint fallback (legacy rows).
        href: n.meta?.tokenMint
          ? `/trade-view-v2/${encodeURIComponent(n.meta.tokenMint)}`
          : "/launchpad",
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
    // Every creator-sub emitter honours that rule, including
    // runCreatorSubLifecycle's grace-rollover nudge (src/lib/creatorSubs.ts
    // — `actorId: r.creatorId`), which used to send the SUBSCRIBER as
    // actor and so landed a creator-sub row in the badge branch below.
    // Any NEW emitter of this type must pick its actor deliberately:
    // there is no other field that could tell the two products apart.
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
        // Only the USDC payment-failed route emits this, and only for a
        // personal SOLANA sub — so it is always about the badge, never an org.
        href: "/renew?kind=matrix",
      };
    case "PRICE_ALERT": {
      // The alerts sweep (every 5 minutes) delivers its ONLY user-facing
      // output through this row, and it had no case here — so a fired alert
      // rendered through `default` as "<your own name> did something." linking
      // to /feed, because a PRICE_ALERT is self-actored (actorId ===
      // recipientId, like the badge-renewal row). Nothing named the token, the
      // threshold or the value that tripped it.
      const a = n.alert;
      if (!a) {
        // A row written before the relation was selected by the read paths.
        return {
          Icon: Bell,
          rgb: "250,204,21",
          summary: "— a price alert you set was triggered.",
          href: "/feed",
        };
      }
      // describeAlert is THE phrasing, so the bell and the alerts panel can
      // never describe the same alert differently — which is what its own
      // docblock always claimed, while having no callers at all.
      const now =
        a.triggeredValue !== null ? ` (now ${a.triggeredValue})` : "";
      return {
        Icon: Bell,
        rgb: "250,204,21",
        summary: `— ${describeAlert({
          subjectLabel: a.subjectLabel,
          metric: a.metric as AlertMetric,
          direction: a.direction as AlertDirection,
          threshold: a.threshold,
        })}${now}.`,
        // The alert's subject IS the mint, so this deep-links the token the
        // same way TOKEN_BUY does rather than dropping the user on the feed.
        href: `/trade-view-v2/${encodeURIComponent(a.subjectId)}`,
      };
    }
    case "SPOT_ORDER": {
      // A spot order's level was reached (src/lib/orders). Self-actored like
      // PRICE_ALERT (actorId === recipientId: the owner), so the line opens
      // with a dash after the owner's own name. The wording is the order's
      // state WHEN THE ROW IS READ, not when it was written: only an order
      // that is still ready invites a slide, and only by its newest row
      // (orders/notice.ts).
      const o = n.order;
      if (!o) {
        // No order to name: the orders tables are not there yet, the lookup
        // failed, or the order is gone. The row does not know WHAT happened (a
        // price reached, an end date passed), so it does not say.
        return {
          Icon: Bell,
          rgb: "250,204,21",
          summary: "— there is news on an order you placed.",
          href: "/feed",
        };
      }
      return {
        Icon: Bell,
        rgb: "250,204,21",
        summary: orderNoticeLine(o),
        // The token's page, naming the order, the way PRICE_ALERT and
        // TOKEN_BUY deep-link their token.
        href: orderNoticeHref(o),
      };
    }
    default:
      return {
        Icon: Bell,
        rgb: "148,163,184",
        summary: "did something.",
        href: "/feed",
      };
  }
}
