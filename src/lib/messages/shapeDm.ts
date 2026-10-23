// The wire shape of a direct message, in one place (beta item 2).
//
// Pure: the routes hand rows in, the gate executes it. Three rules live
// here and nowhere else:
//   · a deleted message is blanked on the way OUT (body "", attachment
//     null, deleted: true) — the row keeps its text, exactly like
//     RoomMessage's serializeMessage
//   · reactions are summarised per emoji: count + whether the viewer is
//     among them (userIds never leave the server)
//   · a reply quote carries the parent's sender name and a short text, or
//     "unavailable" when the parent is gone / deleted (replyToId is not an
//     FK, so a deleted parent never cascades)

import { REACTION_EMOJIS } from "@/lib/reactionEmojis";
import { parseDMAttachment, type DMAttachment } from "@/lib/dmAttachment";

/** The emoji a DM reaction may carry — the feed's picker plus the diamond,
 *  the same grid the room chat shows. */
export const DM_REACTION_EMOJIS: readonly string[] = [...REACTION_EMOJIS, "💎"];

export const DM_REPLY_PREVIEW_CHARS = 80;

export interface DmSender {
  id: string;
  username: string;
  displayName: string | null;
  avatarUrl: string | null;
}

export interface DmReactionSummary {
  emoji: string;
  count: number;
  mine: boolean;
}

export interface DmReplyQuote {
  id: string;
  senderId: string;
  displayName: string;
  text: string;
  /** The parent is gone or deleted — render "Message unavailable". */
  unavailable: boolean;
}

export interface ShapedDm {
  id: string;
  body: string;
  attachment: DMAttachment | null;
  createdAt: string;
  sender: DmSender;
  replyToId: string | null;
  replyTo: DmReplyQuote | null;
  pinnedAt: string | null;
  deleted: boolean;
  reactions: DmReactionSummary[];
}

export interface DmRowLike {
  id: string;
  body: string;
  attachment: unknown;
  createdAt: Date;
  sender: DmSender;
  replyToId: string | null;
  pinnedAt: Date | null;
  deletedAt: Date | null;
  reactions?: { userId: string; emoji: string }[];
}

/** A parent row as the reply quote needs it. */
export interface DmParentLike {
  id: string;
  body: string;
  attachment: unknown;
  deletedAt: Date | null;
  sender: Pick<DmSender, "id" | "username" | "displayName">;
}

export function summarizeReactions(
  rows: { userId: string; emoji: string }[] | undefined,
  viewerId: string
): DmReactionSummary[] {
  const byEmoji = new Map<string, DmReactionSummary>();
  for (const r of rows ?? []) {
    const cur = byEmoji.get(r.emoji) ?? { emoji: r.emoji, count: 0, mine: false };
    cur.count += 1;
    if (r.userId === viewerId) cur.mine = true;
    byEmoji.set(r.emoji, cur);
  }
  // Most-used first, then the picker's order for ties, so chips are stable.
  const order = (e: string) => {
    const i = DM_REACTION_EMOJIS.indexOf(e);
    return i < 0 ? DM_REACTION_EMOJIS.length : i;
  };
  return [...byEmoji.values()].sort((a, b) => b.count - a.count || order(a.emoji) - order(b.emoji));
}

export function replyPreviewText(body: string, attachment: unknown): string {
  const text = body.trim();
  if (text) return text.length > DM_REPLY_PREVIEW_CHARS ? `${text.slice(0, DM_REPLY_PREVIEW_CHARS - 1)}…` : text;
  return parseDMAttachment(attachment) ? "📈 Shared card" : "";
}

export function shapeReplyQuote(replyToId: string | null, parent: DmParentLike | null | undefined): DmReplyQuote | null {
  if (!replyToId) return null;
  if (!parent || parent.deletedAt) {
    return {
      id: replyToId,
      senderId: parent?.sender.id ?? "",
      displayName: parent?.sender.displayName ?? parent?.sender.username ?? "",
      text: "Message unavailable",
      unavailable: true,
    };
  }
  return {
    id: parent.id,
    senderId: parent.sender.id,
    displayName: parent.sender.displayName ?? parent.sender.username,
    text: replyPreviewText(parent.body, parent.attachment),
    unavailable: false,
  };
}

export function shapeDirectMessage(
  m: DmRowLike,
  viewerId: string,
  parents: ReadonlyMap<string, DmParentLike> | null = null
): ShapedDm {
  const deleted = m.deletedAt != null;
  return {
    id: m.id,
    body: deleted ? "" : m.body,
    attachment: deleted ? null : parseDMAttachment(m.attachment),
    createdAt: m.createdAt.toISOString(),
    sender: m.sender,
    replyToId: m.replyToId,
    replyTo: shapeReplyQuote(m.replyToId, m.replyToId ? parents?.get(m.replyToId) : null),
    pinnedAt: m.pinnedAt ? m.pinnedAt.toISOString() : null,
    deleted,
    reactions: deleted ? [] : summarizeReactions(m.reactions, viewerId),
  };
}

/** What a PATCH may do to a message, and who may do it. */
export type DmMessageAction = "pin" | "unpin" | "delete";

export function dmActionAllowed(input: {
  action: DmMessageAction;
  viewerId: string;
  senderId: string;
  deleted: boolean;
}): { ok: true } | { ok: false; error: "NOT_SENDER" | "DELETED"; status: 403 | 409 } {
  // A deleted message is inert: it cannot be pinned, and deleting it again
  // is a no-op the client never needs.
  if (input.deleted) return { ok: false, error: "DELETED", status: 409 };
  // Delete is the sender's alone; pin and unpin belong to every participant
  // (a DM has no admin — the room's canManage rule has no equivalent here).
  if (input.action === "delete" && input.senderId !== input.viewerId) {
    return { ok: false, error: "NOT_SENDER", status: 403 };
  }
  return { ok: true };
}
