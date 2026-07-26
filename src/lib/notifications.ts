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
import type { NotificationType } from "@prisma/client";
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

export async function createNotification(input: CreateNotificationInput) {
  // Don't notify yourself.
  if (input.recipientId === input.actorId) return null;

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
  supabaseAdmin
    .channel(`notifications:${input.recipientId}`)
    .send({ type: "broadcast", event: "new", payload: { id: row.id } })
    .catch(() => {});

  return row;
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

  const reminders = await prisma.follow.findMany({
    where: {
      followingId: args.authorId,
      notifyOn: { in: ["POSTS", "POSTS_AND_REPLIES"] },
    },
    select: { followerId: true },
  });

  await Promise.all(
    reminders.map((f) =>
      createNotification({
        recipientId: f.followerId,
        actorId: args.authorId,
        type: "REMINDER_POST",
        postId: args.postId,
      })
    )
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
  const followers = await prisma.follow.findMany({
    where: { followingId: args.creatorId },
    select: { followerId: true },
  });

  await Promise.all(
    followers.map((f) =>
      createNotification({
        recipientId: f.followerId,
        actorId: args.creatorId,
        type: "FOLLOW_LIVE",
        streamId: args.streamId,
      })
    )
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
  const followers = await prisma.follow.findMany({
    where: { followingId: args.callerId },
    select: { followerId: true },
  });

  await Promise.all(
    followers.map((f) =>
      createNotification({
        recipientId: f.followerId,
        actorId: args.callerId,
        type: "CALLOUT",
        calloutId: args.calloutId,
      })
    )
  );
}
