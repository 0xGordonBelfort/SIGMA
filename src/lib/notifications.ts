// Notifications engine — every "the bell ringeth" event funnels through here.
//
// The single createNotification() entry point handles preference gating
// (per-recipient global toggles) and self-suppression (don't notify yourself
// for liking your own post). It silently no-ops when the recipient has the
// relevant pref turned off so callers can fire-and-forget.
//
// fanoutNewPost() and fanoutGoLive() are the two broadcast hooks — one per
// new top-level post (notifies people with reminders enabled), one per stream
// going live (notifies followers who opted in to FOLLOW_LIVE).
//
// SERVER-ONLY. We use the Supabase service-role client to broadcast
// realtime events; that client lives in `@/lib/supabase/server` which
// uses `next/headers`. The `import "server-only"` directive makes the
// build fail loud if any client component transitively pulls this in.
import "server-only";
import { prisma } from "@/lib/prisma";
import type { NotificationType, Prisma } from "@prisma/client";
import { supabaseAdmin } from "@/lib/supabase/server";

interface CreateNotificationInput {
  recipientId: string;
  actorId: string;
  type: NotificationType;
  postId?: string | null;
  streamId?: string | null;
  calloutId?: string | null;
  conversationId?: string | null;
}

/** Map a NotificationType to the User pref column that governs it. */
const PREF_COLUMN: Record<NotificationType, keyof PrefShape | null> = {
  LIKE: "notifLikes",
  REPLY: "notifComments",
  REPOST: "notifReposts",
  QUOTE: "notifQuotes",
  MENTION: "notifMentions",
  FOLLOW_LIVE: "notifFollowsLive",
  NEW_FOLLOWER: "notifNewFollower",
  // A user's OWN alert tripping has no global opt-out: they armed it
  // explicitly, and muting lives on the Alert row (status DISABLED),
  // not on a notification preference.
  PRICE_ALERT: null,
  // Direct messages always notify (no global pref) — mirror CALLOUT.
  MESSAGE: null,
  // REMINDER_POST is gated by Follow.notifyOn, not a global pref — always on
  // when the per-account reminder is set.
  REMINDER_POST: null,
  // Callout fan-out to followers — no global pref yet, always delivered.
  CALLOUT: null,
  // System/subscription notices — no global pref; created directly by
  // the subscription routes, listed here only to keep this map
  // exhaustive over NotificationType.
  SUBSCRIPTION_PAYMENT_FAILED: null,
  SUBSCRIPTION_RENEWAL_DUE: null,
};

type PrefShape = {
  notifLikes: boolean;
  notifComments: boolean;
  notifReposts: boolean;
  notifQuotes: boolean;
  notifMentions: boolean;
  notifFollowsLive: boolean;
  notifNewFollower: boolean;
};

/** Rows per fan-out page. Followers are streamed in pages and each page costs
 *  one preference query + one insert + one bounded burst of realtime sends —
 *  a 10k-follower creator must never open 10k concurrent queries. */
const FANOUT_PAGE = 500;

/** How many realtime sends are in flight at once. The badge channel is
 *  per-recipient, so a fan-out can't collapse into one send — but it can stay
 *  off the "thousands of concurrent HTTP posts" cliff. */
const BROADCAST_CONCURRENCY = 50;

/**
 * Ring one recipient's badge. `supabaseAdmin` is a module-level singleton, so
 * the channel MUST be removed after the send or the client accumulates a
 * RealtimeChannel per social write for the life of the process.
 */
export async function broadcastNotification(recipientId: string, notificationId: string) {
  const ch = supabaseAdmin.channel(`notifications:${recipientId}`);
  try {
    await ch.send({ type: "broadcast", event: "new", payload: { id: notificationId } });
  } catch {
    // Best-effort — the bell polls too, so a dropped bump self-heals.
  } finally {
    void supabaseAdmin.removeChannel(ch);
  }
}

async function broadcastNotifications(rows: { id: string; recipientId: string }[]) {
  for (let i = 0; i < rows.length; i += BROADCAST_CONCURRENCY) {
    await Promise.all(
      rows
        .slice(i, i + BROADCAST_CONCURRENCY)
        .map((r) => broadcastNotification(r.recipientId, r.id))
    );
  }
}

export async function createNotification(input: CreateNotificationInput) {
  // Don't notify yourself.
  if (input.recipientId === input.actorId) return null;

  // ══════════════════════════════════════════════════════════════════════════
  //  A BLOCK STOPS EVERY NOTIFICATION, NOT THE FOUR THAT REMEMBERED TO CHECK.
  // ══════════════════════════════════════════════════════════════════════════
  // The block gate was enforced per-route, and only some routes enforced it:
  // replies, likes, follows and DMs each ran their own bidirectional
  // prisma.block lookup, while reposts (api/posts/[id]/repost), quote-posts
  // (api/posts) and @-mention fan-out did not. A blocked account could
  // therefore keep ringing the blocker's bell indefinitely — repost, un-repost,
  // repost again — with its live handle and avatar rendered in the victim's
  // notifications, and the only remedy was a global preference switch that
  // mutes everyone.
  //
  // Enforcing it HERE rather than adding three more per-route checks is the
  // point: this is the single funnel every notification passes through, so a
  // route added next month inherits the rule instead of being the fourth one
  // that forgot. It costs one indexed lookup per notification, on a path that
  // already does a preference read and a write.
  //
  // Bidirectional, matching the sibling routes: neither party's block lets the
  // other reach them. Degrades CLOSED — a lookup failure suppresses the
  // notification rather than delivering one the block should have stopped;
  // losing a bell row is recoverable, a harassment vector is what this exists
  // to prevent.
  if (input.actorId) {
    const actorId = input.actorId;
    try {
      const blocked = await prisma.block.findFirst({
        where: {
          OR: [
            { blockerId: input.recipientId, blockedId: actorId },
            { blockerId: actorId, blockedId: input.recipientId },
          ],
        },
        select: { id: true },
      });
      if (blocked) return null;
    } catch (e) {
      console.error(
        `[notifications] block lookup failed for ${input.type} ` +
          `${actorId} -> ${input.recipientId}; suppressing the notification`,
        e
      );
      return null;
    }
  }

  const col = PREF_COLUMN[input.type];
  if (col) {
    const prefs = await prisma.user.findUnique({
      where: { id: input.recipientId },
      select: { [col]: true } as any,
    });
    if (!prefs || (prefs as any)[col] === false) return null;
  }

  const row = await prisma.notification.create({
    data: {
      recipientId: input.recipientId,
      actorId: input.actorId,
      type: input.type,
      postId: input.postId ?? null,
      streamId: input.streamId ?? null,
      calloutId: input.calloutId ?? null,
      conversationId: input.conversationId ?? null,
    },
  });

  // Realtime broadcast so the bell badge bumps without a poll round-trip.
  // Fire-and-forget — broadcastNotification swallows its own failures.
  void broadcastNotification(input.recipientId, row.id);

  return row;
}

/**
 * Insert one notification per recipient in a single statement and bump every
 * recipient's badge. Applies the same gates createNotification applies, but
 * set-wise: one preference query and one insert for the whole page instead of
 * one of each per recipient.
 */
async function createNotificationsBatch(args: {
  recipientIds: string[];
  actorId: string;
  type: NotificationType;
  postId?: string | null;
  streamId?: string | null;
  calloutId?: string | null;
}) {
  // Don't notify yourself; don't write two rows if a caller hands us a dupe.
  const ids = [...new Set(args.recipientIds)].filter((id) => id !== args.actorId);
  if (ids.length === 0) return;

  // Same rule as createNotification, set-wise: one indexed lookup per page
  // rather than one per recipient. A block severs follows in both directions,
  // so this is belt-and-braces for the follower fan-outs — but fanoutCallout
  // and any future set-wise caller do not necessarily start from a follow edge,
  // and the whole point of the sibling change is that the gate lives with the
  // write rather than with whoever remembered it. Degrades CLOSED.
  let recipients = ids;
  try {
    const blocks = await prisma.block.findMany({
      where: {
        OR: [
          { blockerId: { in: ids }, blockedId: args.actorId },
          { blockerId: args.actorId, blockedId: { in: ids } },
        ],
      },
      select: { blockerId: true, blockedId: true },
    });
    if (blocks.length > 0) {
      const barred = new Set<string>();
      for (const b of blocks) {
        barred.add(b.blockerId === args.actorId ? b.blockedId : b.blockerId);
      }
      recipients = recipients.filter((id) => !barred.has(id));
      if (recipients.length === 0) return;
    }
  } catch (e) {
    console.error(
      `[notifications] block lookup failed for a ${args.type} fan-out of ` +
        `${ids.length} recipient(s); suppressing the batch`,
      e
    );
    return;
  }

  const col = PREF_COLUMN[args.type];
  if (col) {
    // Pref columns are non-nullable booleans, so "opted in" is `true` — the
    // same test createNotification makes one recipient at a time.
    const optedIn = await prisma.user.findMany({
      where: { id: { in: recipients }, [col]: true } as any,
      select: { id: true },
    });
    recipients = optedIn.map((u) => u.id);
  }
  if (recipients.length === 0) return;

  const rows = await prisma.notification.createManyAndReturn({
    data: recipients.map((recipientId) => ({
      recipientId,
      actorId: args.actorId,
      type: args.type,
      postId: args.postId ?? null,
      streamId: args.streamId ?? null,
      calloutId: args.calloutId ?? null,
    })),
    select: { id: true, recipientId: true },
  });

  await broadcastNotifications(rows);
}

/**
 * Stream a fan-out audience in id-ordered pages, handing each page to `onPage`.
 * Cursor paging keeps a huge follower list off the heap and bounds how much
 * notification work is in flight at once.
 */
async function forEachFollowerPage(
  where: Prisma.FollowWhereInput,
  onPage: (followerIds: string[]) => Promise<void>
) {
  let cursor: string | undefined;
  for (;;) {
    const page = await prisma.follow.findMany({
      where,
      select: { id: true, followerId: true },
      orderBy: { id: "asc" },
      take: FANOUT_PAGE,
      cursor: cursor ? { id: cursor } : undefined,
      skip: cursor ? 1 : 0,
    });
    if (page.length === 0) return;
    await onPage(page.map((f) => f.followerId));
    if (page.length < FANOUT_PAGE) return;
    cursor = page[page.length - 1].id;
  }
}

/**
 * Fan out REMINDER_POST notifications when a user creates a top-level post.
 * Recipients = anyone who has Follow.notifyOn != NONE for this author.
 */
export async function fanoutNewPost(args: {
  authorId: string;
  postId: string;
  isReply: boolean;
}) {
  // Only fan out for top-level posts. Replies use REPLY notifications,
  // delivered separately to the parent author.
  if (args.isReply) return;

  await forEachFollowerPage(
    {
      followingId: args.authorId,
      notifyOn: { in: ["POSTS", "POSTS_AND_REPLIES"] },
    },
    (followerIds) =>
      createNotificationsBatch({
        recipientIds: followerIds,
        actorId: args.authorId,
        type: "REMINDER_POST",
        postId: args.postId,
      })
  );
}

/** Handle grammar for @-mention parsing. Usernames are stored lowercase,
 *  charset [a-z0-9_], max 20 chars (signup strips + slices in auth.ts;
 *  /api/me enforces 3–20 on handle changes — but signup-generated handles
 *  can be shorter, so no minimum here). Trailing (?![a-z0-9_]) stops the
 *  match at the first non-handle char so "@maya's" resolves "maya";
 *  non-existent handles are dropped by the DB lookup below. */
/** The ONE mention parser — fan-out and the "Only mentioned" reply gate must
 *  agree on what counts as a mention, or a user notified as mentioned could
 *  still be refused a reply. */
export const MENTION_RE = /@([a-z0-9_]{1,20})(?![a-z0-9_])/gi;

/**
 * Fan out MENTION notifications for every @handle named in a post or
 * comment body. Recipients resolve against real usernames (unknown
 * handles are silently dropped); per-recipient gating (notifMentions
 * pref + self-suppression) happens inside createNotification.
 */
export async function fanoutMentions(args: {
  actorId: string;
  /** The post/comment the mention lives in — what the bell row links to. */
  postId: string;
  body: string | null | undefined;
  /** Recipients already rung with a richer type for this same write
   *  (REPLY to the parent author, QUOTE to the quoted author) — skipped
   *  so one submit never double-notifies the same person. */
  excludeIds?: string[];
}) {
  if (!args.body) return;
  const handles = new Set<string>();
  for (const m of args.body.matchAll(MENTION_RE)) {
    handles.add(m[1].toLowerCase());
  }
  if (handles.size === 0) return;

  const mentioned = await prisma.user.findMany({
    where: { username: { in: [...handles] } },
    select: { id: true },
  });
  const exclude = new Set(args.excludeIds ?? []);

  await Promise.all(
    mentioned
      .filter((u) => !exclude.has(u.id))
      .map((u) =>
        createNotification({
          recipientId: u.id,
          actorId: args.actorId,
          type: "MENTION",
          postId: args.postId,
        })
      )
  );
}

/**
 * Fan out FOLLOW_LIVE notifications when a creator goes live. Recipients =
 * everyone following the creator who has notifFollowsLive on.
 */
export async function fanoutGoLive(args: {
  creatorId: string;
  streamId: string;
}) {
  await forEachFollowerPage({ followingId: args.creatorId }, (followerIds) =>
    createNotificationsBatch({
      recipientIds: followerIds,
      actorId: args.creatorId,
      type: "FOLLOW_LIVE",
      streamId: args.streamId,
    })
  );
}

/**
 * Fan out CALLOUT notifications when a user 📣 calls a token/market.
 * Recipients = everyone following the caller. The notification links
 * to the callout so the feed can render "<caller> just called
 * <subjectName>".
 */
export async function fanoutCallout(args: {
  callerId: string;
  calloutId: string;
}) {
  await forEachFollowerPage({ followingId: args.callerId }, (followerIds) =>
    createNotificationsBatch({
      recipientIds: followerIds,
      actorId: args.callerId,
      type: "CALLOUT",
      calloutId: args.calloutId,
    })
  );
}
