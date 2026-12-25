// Notification fixtures for the bell feed, shown only while the viewer's
// demo switch is on.
//
// WHY THIS FILE EXISTS
// /notifications reads Notification rows for the signed-in user. Several of
// the types the renderer knows how to draw (super chat, token buy, market
// resolution, points earned) have no emitter wired yet, and a demo account
// has no rows at all, so the page renders "You're all caught up" and the nav
// badge sits at zero. The database is frozen, so these are code-level
// fixtures merged into the query result at render time.
//
// This block used to live inline in src/app/(app)/notifications/page.tsx
// with a cast of its own (@alphavega, @degenpriest, @chartwitch…) that
// appears nowhere else in the product. It now uses the canonical PERSONAS
// from src/lib/mock-content.ts, so the same @handle is the same person on
// the feed, the leaderboard, the callout board and the inbox — and the
// events reference the same tokens, rooms and calls those surfaces show.
//
// EVERYTHING HERE IS DEAD WITH THE SWITCH OFF: both functions take a
// REQUIRED `demo` (the viewer's switch), and demoNotifications() returns []
// and demoUnreadNotificationCount() returns 0 unless it is true, leaving the
// page's honest empty state and a hidden badge. The two MESSAGE rows deep-link
// into the fixture DM threads (src/lib/demoMessages.ts), which follow the
// same switch — so the rows and the threads they open appear together or not
// at all.

import { getPersonaByHandle } from "@/lib/mock-content";
import { DEMO_CONVERSATION_PREFIX } from "@/lib/demoMessages";
import type { OrderNotice } from "@/lib/orders/notice";

/** The row shape /notifications renders — shared by the real DB rows and
 *  the fixtures below. */
export interface NotificationRowData {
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
  /** Set for PRICE_ALERT rows — the Alert that tripped. Without it the bell
   *  had nothing to say: the row rendered through the `default` branch as
   *  "<your own name> did something." linking to /feed, because actorId and
   *  recipientId are both the alert's owner. Decimals cross the wire as
   *  strings, same rule as /api/alerts. */
  alert?: {
    subjectId: string;
    subjectLabel: string;
    metric: string;
    direction: string;
    threshold: string;
    triggeredValue: string | null;
  } | null;
  /** Set for SPOT_ORDER rows — the spot order whose level was reached, as it
   *  is when the row is read (src/lib/orders/notice.ts). The Notification
   *  table has no order column: the readers look it up through the order's
   *  own history (orders/server/notificationOrders.ts). Null or absent when
   *  there is no order to name; the row then says only what is known. */
  order?: OrderNotice | null;
  /** Optional carrier for amounts/labels that mock-only types
   *  (super chat, token buy, points earned, market resolved) need
   *  to render. Real DB notifications don't set this. */
  meta?: {
    amountUsd?: number;
    tokenTicker?: string;
    tokenAmount?: string;
    /** The bought token's mint — lets TOKEN_BUY rows deep-link to the token
     *  page instead of the bare board. */
    tokenMint?: string;
    pointsAmount?: number;
    outcome?: string;
    streamTitle?: string;
  };
  /**
   * DEMO ROWS ONLY — replaces the destination `decorate()` derives.
   *
   * The fixtures reference posts, profiles and streams that have no row in
   * the frozen database, so every natural href (/posts/mock-…,
   * /profile/kirawave, /streams/ls_…) is a guaranteed notFound(). A 404
   * clicked in front of an audience is worse than a row that lands on a
   * populated hub, so demo rows carry an override to a real route. Real DB
   * rows never set this and keep decorate()'s href exactly as before.
   */
  hrefOverride?: string;
}

/* ── Helpers ─────────────────────────────────────────────────────────── */

function minutesAgo(m: number): string {
  return new Date(Date.now() - m * 60_000).toISOString();
}
function hoursAgo(h: number): string {
  return minutesAgo(h * 60);
}
function daysAgo(d: number): string {
  return minutesAgo(d * 60 * 24);
}

/** Persona → notification actor. Unknown handles are dropped by the caller
 *  rather than rendered as a stranger. */
function actorOf(handle: string): NotificationRowData["actor"] | null {
  const p = getPersonaByHandle(handle);
  return p
    ? {
        id: p.id,
        username: p.username,
        displayName: p.displayName,
        avatarUrl: p.avatarUrl,
      }
    : null;
}

/** The platform itself, for the events no person triggers (points, market
 *  resolution). avatarUrl is null on purpose — the Avatar fallback draws a
 *  Σ-ish initial tile, where a stock photo would put a stranger's face on a
 *  row signed "Sigma". */
const SIGMA_SYSTEM_ACTOR: NotificationRowData["actor"] = {
  id: "sigma-system",
  username: "sigma",
  displayName: "Sigma",
  avatarUrl: null,
};

/** Posts the VIEWER wrote — what a like / reply / repost / share is about. */
const MY_POSTS = {
  cueCards: {
    id: "demo-post-cue-cards",
    body: "Cue cards are live everywhere now — the terminal, the rail and the live-room drawer all speak the same grammar.",
    parentPostId: null,
  },
  encoder: {
    id: "demo-post-encoder",
    body: "The encode worker renders a clip end to end now. Upload → edit payload → final MP4, no hands.",
    parentPostId: null,
  },
  dock: {
    id: "demo-post-dock",
    body: "Docking station ships this week. Every module gets its own trade ticket, right there in the card.",
    parentPostId: null,
  },
  bounties: {
    id: "demo-post-bounties",
    body: "Bag Work bounties are funded through escrow now — post one, fund it, approve, paid.",
    parentPostId: null,
  },
} as const;

interface DemoRowSpec {
  id: string;
  type: string;
  /** Persona handle, "sigma" for the platform, or "viewer" for the rows
   *  whose emitter sets actor === recipient (see SUBSCRIPTION_RENEWAL_DUE). */
  actor: string;
  read: boolean;
  createdAt: string;
  post?: NotificationRowData["post"];
  stream?: NotificationRowData["stream"];
  callout?: NotificationRowData["callout"];
  conversationId?: string;
  meta?: NotificationRowData["meta"];
  hrefOverride?: string;
}

/* ── The feed ─────────────────────────────────────────────────────────
 *
 * Newest first. 12 unread, which is exactly what the nav badge shows
 * (demoUnreadNotificationCount() below feeds it) and what the page's own
 * "N new" pill counts.
 *
 * COHERENCE NOTES — every figure below already exists somewhere else in
 * the demo, so nothing here can contradict another surface:
 *   • the two MESSAGE rows point at the fixture DM threads and carry the
 *     same handle + timestamp as those threads' newest unread message;
 *   • Kira's $BONK call is the call THE CALL LEDGER records (94M → 19×);
 *   • $FWOG's 62% presale fill and $WIF's $1.84B cap come from
 *     FAKE_SIGMA_LAUNCHES;
 *   • the live-space titles are MOCK_LIVE_SPACES rooms.
 */
const ROWS: DemoRowSpec[] = [
  /* ── unread (12) ─────────────────────────────────────────────────── */
  {
    id: "demo-n-like-cue",
    type: "LIKE",
    actor: "kirawave",
    read: false,
    createdAt: minutesAgo(3),
    post: MY_POSTS.cueCards,
    hrefOverride: "/feed",
  },
  {
    // Same event the inbox shows as Kira's unread thread.
    id: "demo-n-message-kira",
    type: "MESSAGE",
    actor: "kirawave",
    read: false,
    createdAt: minutesAgo(4),
    conversationId: `${DEMO_CONVERSATION_PREFIX}kira`,
  },
  {
    id: "demo-n-follow-aria",
    type: "NEW_FOLLOWER",
    actor: "ariascout",
    read: false,
    createdAt: minutesAgo(9),
    hrefOverride: "/feed",
  },
  {
    id: "demo-n-superchat-tobi",
    type: "SUPER_CHAT",
    actor: "tobimakes",
    read: false,
    createdAt: minutesAgo(14),
    stream: {
      id: "demo-stream-build-log",
      title: "Build log #14 — docking station, live",
      status: "LIVE",
      scheduledFor: null,
    },
    meta: { amountUsd: 25 },
    hrefOverride: "/streams",
  },
  {
    id: "demo-n-reply-maya",
    type: "REPLY",
    actor: "shippingdaily",
    read: false,
    createdAt: minutesAgo(26),
    post: {
      id: "demo-post-encoder-reply",
      body: "no hands is the whole unlock. how long does a 60s take run?",
      parentPostId: MY_POSTS.encoder.id,
    },
    hrefOverride: "/feed",
  },
  {
    // Same event the inbox shows as Tobi's unread thread.
    id: "demo-n-message-tobi",
    type: "MESSAGE",
    actor: "tobimakes",
    read: false,
    createdAt: minutesAgo(38),
    conversationId: `${DEMO_CONVERSATION_PREFIX}tobi`,
  },
  {
    id: "demo-n-tokenbuy-juno",
    type: "TOKEN_BUY",
    actor: "junodelta",
    read: false,
    createdAt: minutesAgo(41),
    callout: {
      id: "demo-callout-fwog",
      subjectKind: "TOKEN",
      subjectName: "$FWOG · presale 62% filled",
    },
    meta: {
      tokenTicker: "FWOG",
      tokenAmount: "1.2M",
      tokenMint: "FwOg7Q8KGNFsT2PXjwMmKR5jL3VqHbpJaXkY1Apsigma",
    },
    // Straight to the token that was bought (the fixture mint renders on the
    // no-404 TV2 route) — the bare board made the user hunt for it.
    hrefOverride: "/trade-view-v2/FwOg7Q8KGNFsT2PXjwMmKR5jL3VqHbpJaXkY1Apsigma",
  },
  {
    id: "demo-n-mention-ash",
    type: "MENTION",
    actor: "ashbuilds",
    read: false,
    createdAt: minutesAgo(55),
    post: {
      id: "demo-post-mention-ash",
      body: "@you the $FWOG presale just crossed 62% — the cue card is already showing the new fill",
      parentPostId: null,
    },
    hrefOverride: "/feed",
  },
  {
    // CALLOUT keeps decorate()'s own href (/launchpad) — a real page.
    id: "demo-n-callout-kira",
    type: "CALLOUT",
    actor: "kirawave",
    read: false,
    createdAt: minutesAgo(70),
    callout: {
      id: "demo-callout-bonk",
      subjectKind: "TOKEN",
      subjectName: "$BONK",
    },
  },
  {
    // POINTS_EARNED keeps decorate()'s href (/leaderboard) — a real page.
    id: "demo-n-points",
    type: "POINTS_EARNED",
    actor: "sigma",
    read: false,
    createdAt: minutesAgo(100),
    callout: {
      id: "demo-callout-points",
      subjectKind: "TOKEN",
      subjectName: "Live attendance bonus · 5 hours hosted",
    },
    meta: { pointsAmount: 1_250 },
  },
  {
    id: "demo-n-repost-leo",
    type: "REPOST",
    actor: "leofounder",
    read: false,
    createdAt: minutesAgo(140),
    post: MY_POSTS.dock,
    hrefOverride: "/feed",
  },
  {
    // MARKET_RESOLVED keeps decorate()'s href (/prediction-markets).
    // $WIF's fixture cap is $1.84B, so YES is the honest outcome here.
    id: "demo-n-market",
    type: "MARKET_RESOLVED",
    actor: "sigma",
    read: false,
    createdAt: hoursAgo(3),
    callout: {
      id: "demo-callout-market",
      subjectKind: "MARKET",
      subjectName: "Will $WIF hold above a $1.5B cap through the month?",
    },
    meta: { outcome: "YES" },
  },

  /* ── read ────────────────────────────────────────────────────────── */
  {
    id: "demo-n-quote-ronan",
    type: "QUOTE",
    actor: "ronanmint",
    read: true,
    createdAt: hoursAgo(5),
    post: {
      id: "demo-post-quote-ronan",
      body: "this is the part nobody copies — the trade ticket living inside the card",
      parentPostId: null,
    },
    hrefOverride: "/feed",
  },
  {
    id: "demo-n-live-aria",
    type: "FOLLOW_LIVE",
    actor: "ariascout",
    read: true,
    createdAt: hoursAgo(7),
    stream: {
      id: "ls_aria_office_hours",
      title: "Tuesday office hours · pitch your seed round",
      status: "LIVE",
      scheduledFor: null,
    },
    hrefOverride: "/streams",
  },
  {
    id: "demo-n-share-juno",
    type: "SHARE",
    actor: "junodelta",
    read: true,
    createdAt: hoursAgo(11),
    post: MY_POSTS.bounties,
    hrefOverride: "/feed",
  },
  {
    id: "demo-n-reminder-maya",
    type: "REMINDER_POST",
    actor: "shippingdaily",
    read: true,
    createdAt: hoursAgo(19),
    post: {
      id: "demo-post-reminder-maya",
      body: "shipping ai notes for OBS today. third rewrite, first one I'd demo.",
      parentPostId: null,
    },
    hrefOverride: "/feed",
  },
  {
    // CREATOR-subscription renewal — actor is the CREATOR, never the
    // recipient, which is what routes the row to the "manage it on their
    // profile" copy instead of the $18 Sigma-badge checkout. See the
    // SUBSCRIPTION_RENEWAL_DUE case in the page's decorate().
    id: "demo-n-creator-renewal",
    type: "SUBSCRIPTION_RENEWAL_DUE",
    actor: "kirawave",
    read: true,
    createdAt: daysAgo(1.2),
    // Kira has no User row, so her profile 404s; the copy still names the
    // right product and the right price story.
    hrefOverride: "/feed",
  },
  {
    id: "demo-n-live-kira",
    type: "FOLLOW_LIVE",
    actor: "kirawave",
    read: true,
    createdAt: daysAgo(1.4),
    stream: {
      id: "ls_kira_meme",
      title: "Memecoin morning · live trades + chart talk",
      status: "ENDED",
      scheduledFor: null,
    },
    hrefOverride: "/streams",
  },
  {
    id: "demo-n-follow-ronan",
    type: "NEW_FOLLOWER",
    actor: "ronanmint",
    read: true,
    createdAt: daysAgo(2),
    hrefOverride: "/feed",
  },
  {
    // SIGMA-BADGE renewal — the OTHER side of the same type. Both real
    // emitters (subscriptions cron PASS A and PASS C1) set actorId ===
    // recipientId, so the fixture does too: `actor: "viewer"` is replaced
    // with the signed-in user below. That is what routes it to the badge
    // copy + /renew, and it must stay self-actored.
    id: "demo-n-badge-renewal",
    type: "SUBSCRIPTION_RENEWAL_DUE",
    actor: "viewer",
    read: true,
    createdAt: daysAgo(2.3),
  },
  {
    id: "demo-n-follow-leo",
    type: "NEW_FOLLOWER",
    actor: "leofounder",
    read: true,
    createdAt: daysAgo(8),
    hrefOverride: "/feed",
  },
  {
    id: "demo-n-like-bounties",
    type: "LIKE",
    actor: "ashbuilds",
    read: true,
    createdAt: daysAgo(9),
    post: MY_POSTS.bounties,
    hrefOverride: "/feed",
  },
];

/* ── Builders ────────────────────────────────────────────────────────── */

/** The signed-in user, for the rows whose real emitter sets the actor to
 *  the recipient. */
export interface DemoNotificationViewer {
  id: string;
  username: string;
  displayName: string | null;
  avatarUrl: string | null;
}

/**
 * The fixture bell feed, newest first.
 *
 * EMPTY unless `demo` — the page's
 * `[...dbRows, ...demoNotifications(me, demo)]` merge then degrades to the
 * real rows alone.
 */
export function demoNotifications(
  viewer: DemoNotificationViewer,
  demo: boolean
): NotificationRowData[] {
  if (!demo) return [];
  return ROWS.flatMap((r) => {
    const actor =
      r.actor === "viewer"
        ? {
            id: viewer.id,
            username: viewer.username,
            displayName: viewer.displayName,
            avatarUrl: viewer.avatarUrl,
          }
        : r.actor === "sigma"
          ? SIGMA_SYSTEM_ACTOR
          : actorOf(r.actor);
    if (!actor) return [];
    return [
      {
        id: r.id,
        type: r.type,
        read: r.read,
        createdAt: r.createdAt,
        actor,
        post: r.post ?? null,
        stream: r.stream ?? null,
        callout: r.callout ?? null,
        conversationId: r.conversationId ?? null,
        meta: r.meta,
        hrefOverride: r.hrefOverride,
      } satisfies NotificationRowData,
    ];
  });
}

/**
 * How many fixture notifications are unread — what the left-nav / mobile
 * bell badge adds to the real API count so the badge and the page's "N new"
 * pill can't disagree.
 *
 * 0 unless `demo`.
 */
export function demoUnreadNotificationCount(demo: boolean): number {
  if (!demo) return 0;
  return ROWS.filter((r) => !r.read).length;
}
