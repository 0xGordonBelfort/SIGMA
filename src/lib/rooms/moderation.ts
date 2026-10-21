// Room moderation — the pure halves of the rooms API's moderation PATCH and
// of the send's client id: the request grammar, the target guards, and the
// notice text. No database and no request, so scripts/verify-room-moderation.ts
// executes every branch.
//
// ── WHO, AND AGAINST WHOM ──
// Only the room's OWNER moderates (community = launch creator, frat =
// creator, collection = creator; market and pre-sale comments have no owner).
// That is decided by resolveAccess in the route, never here. The TARGET of
// Warn / Kick / Ban is the author of the message it is addressed by, read on
// the server from RoomMessage.senderId — never a handle or id the client
// sends (handles are renameable). Unban is the one verb that takes a userId:
// it is owner-only and it can only ever LIFT a ban.

import type { RoomRef } from "./roomKey";

/** The verbs addressed by a MESSAGE — Warn / Kick / Ban its author. */
export const USER_ACTIONS = ["warn", "kick", "ban"] as const;
export type UserAction = (typeof USER_ACTIONS)[number];

export function isUserAction(v: unknown): v is UserAction {
  return typeof v === "string" && (USER_ACTIONS as readonly string[]).includes(v);
}

/** RoomMessage.kind: null = an ordinary message; these = a moderation notice
 *  (only the moderation PATCH ever writes one; the send POST never accepts
 *  a kind). "unban" is the notice an Unban writes: it is how every open copy
 *  of the room learns, on the poll it already runs, that this person's
 *  history is back (the GET stops leaving their rows out the moment the ban
 *  is lifted). RoomMessage.kind is free TEXT — a new kind needs no SQL. */
export const NOTICE_KINDS = [...USER_ACTIONS, "unban"] as const;
export type NoticeKind = (typeof NOTICE_KINDS)[number];

export function isNoticeKind(v: unknown): v is NoticeKind {
  return typeof v === "string" && (NOTICE_KINDS as readonly string[]).includes(v);
}

/** The line every viewer — the target included — sees in the room. */
export function noticeBody(kind: NoticeKind, handle: string): string {
  switch (kind) {
    case "warn":
      return `@${handle} was warned by an admin`;
    case "kick":
      return `@${handle} was removed from the chat`;
    case "ban":
      return `@${handle} was banned from the chat`;
    case "unban":
      return `@${handle} was unbanned`;
  }
}

export const REASON_MAX = 280;
const MESSAGE_ID_MAX = 64;
const USER_ID_MAX = 64;

// ── THE SEND'S CLIENT ID ──
// The sending device's id for one message, so a retried POST lands on the
// row the first one wrote instead of writing a second (the POST is
// idempotent per roomKey + sender + clientId). Optional: a send without one
// behaves exactly as before. A malformed one is refused (400 INVALID_BODY)
// rather than dropped, so a client never believes it has an idempotent send
// that it does not.
export const CLIENT_ID_RE = /^[A-Za-z0-9_-]{8,64}$/;

export function parseClientId(
  v: unknown
): { ok: true; clientId: string | null } | { ok: false } {
  if (v === undefined || v === null) return { ok: true, clientId: null };
  if (typeof v === "string" && CLIENT_ID_RE.test(v)) return { ok: true, clientId: v };
  return { ok: false };
}

export type ModerationRequest =
  /** The message verbs that predate people moderation — unchanged. */
  | { verb: "message"; action: "pin" | "unpin" | "delete"; messageId: string }
  /** Warn / Kick / Ban the author of `messageId`. */
  | { verb: "user"; action: UserAction; messageId: string; reason: string | null }
  /** Lift a live ban. */
  | { verb: "unban"; userId: string };

/** The PATCH body, parsed. Error codes: BAD_USER_ID (unban), BAD_MESSAGE_ID,
 *  BAD_ACTION, BAD_REASON — in that order, so a pin / unpin / delete body is
 *  refused with exactly the code it always was. */
export function parseModerationRequest(
  raw: unknown
): { ok: true; req: ModerationRequest } | { ok: false; error: string } {
  const body =
    raw && typeof raw === "object" && !Array.isArray(raw)
      ? (raw as Record<string, unknown>)
      : {};
  const action = body.action;

  if (action === "unban") {
    const userId =
      typeof body.userId === "string" &&
      body.userId.length > 0 &&
      body.userId.length <= USER_ID_MAX
        ? body.userId
        : null;
    if (!userId) return { ok: false, error: "BAD_USER_ID" };
    return { ok: true, req: { verb: "unban", userId } };
  }

  const messageId =
    typeof body.messageId === "string" && body.messageId.length <= MESSAGE_ID_MAX
      ? body.messageId
      : null;
  if (!messageId) return { ok: false, error: "BAD_MESSAGE_ID" };

  if (action === "pin" || action === "unpin" || action === "delete") {
    return { ok: true, req: { verb: "message", action, messageId } };
  }
  if (!isUserAction(action)) return { ok: false, error: "BAD_ACTION" };

  let reason: string | null = null;
  if (body.reason !== undefined && body.reason !== null) {
    if (typeof body.reason !== "string") return { ok: false, error: "BAD_REASON" };
    const t = body.reason.trim();
    if (t.length > REASON_MAX) return { ok: false, error: "BAD_REASON" };
    reason = t || null;
  }
  return { ok: true, req: { verb: "user", action, messageId, reason } };
}

export type ModerationRefusal =
  | "CANNOT_MODERATE_NOTICE"
  | "CANNOT_MODERATE_SELF"
  | "CANNOT_MODERATE_OWNER"
  | "KICK_NOT_APPLICABLE";

/** Why Warn / Kick / Ban may not touch this message's author, or null.
 *  Mirrors the stream moderation route's target guards: a notice is nobody's
 *  speech (its sender is the moderator), nobody moderates themselves, the
 *  owner is never a target, and an open collection room has no membership
 *  for a Kick to remove (Ban is its only removal). */
export function moderationRefusal(args: {
  action: UserAction;
  roomKind: RoomRef["kind"];
  actorId: string;
  ownerId: string | null;
  targetId: string;
  messageKind: string | null;
}): ModerationRefusal | null {
  if (args.messageKind !== null) return "CANNOT_MODERATE_NOTICE";
  if (args.targetId === args.actorId) return "CANNOT_MODERATE_SELF";
  if (args.ownerId !== null && args.targetId === args.ownerId) {
    return "CANNOT_MODERATE_OWNER";
  }
  if (args.action === "kick" && args.roomKind === "collection") {
    return "KICK_NOT_APPLICABLE";
  }
  return null;
}
