// A conversation on the phone, as data: what the server gives and what is still on its way, put
// together. Same routes, same rules and same words as the desktop's (messages/ConversationThread);
// useThread.ts keeps it and Thread.tsx draws it.

import type { ChatLine, ChatReaction } from "@/components/chat/phone/lines";
import type { UserBadge } from "@/components/org/BadgeIcon";
import type { DMAttachment } from "@/lib/dmAttachment";
import type { DmReplyQuote } from "@/lib/messages/shapeDm";

export interface ThreadUser {
  id: string;
  username: string;
  displayName: string | null;
  avatarUrl: string | null;
  badges?: UserBadge[];
}

export interface ThreadMessage {
  id: string;
  body: string;
  attachment?: DMAttachment | null;
  createdAt: string;
  sender: Omit<ThreadUser, "badges">;
  replyTo?: DmReplyQuote | null;
  pinnedAt?: string | null;
  deleted?: boolean;
  reactions?: ChatReaction[];
  /** A picture: the server takes none in a conversation today, a practice run shows one. */
  image?: string;
  /** The reader's own, not with the server yet. */
  going?: "sending" | "failed";
  /** Why it did not go. */
  why?: string;
  /** What it was called on its way: on the screen it stays the same bubble. */
  key?: string;
}

/** GET /api/conversations/[id]/messages hands out as many at a time. */
export const PAGE = 50;
/** The longest message it takes. */
export const MOST = 2_000;

export const nameOf = (u: Pick<ThreadUser, "username" | "displayName">): string => u.displayName?.trim() || u.username;

/** A message in one line: over its answer, and where it is pinned. */
export const inShort = (m: Pick<ThreadMessage, "body" | "attachment" | "image">): string => m.body.trim() || (m.attachment ? "Shared card" : m.image ? "Picture" : "");

/** What a group is called: its title, or who is in it. */
export const groupName = (title: string | null, others: readonly ThreadUser[]): string => title?.trim() || others.map(nameOf).join(", ") || "Group";

// ── What the server says ──

/** Oldest first. What is still on its way is under everything else, as it was written. */
function inOrder(list: readonly ThreadMessage[]): ThreadMessage[] {
  const there = list.filter((m) => !m.going);
  const own = list.filter((m) => m.going);
  return [...there.sort((a, b) => a.createdAt.localeCompare(b.createdAt)), ...own];
}

/** That message is another one now: pinned, taken away, answered with a heart. */
export function replaced(list: readonly ThreadMessage[], next: ThreadMessage): ThreadMessage[] {
  return list.map((m) => {
    if (m.id === next.id) return { ...next, key: m.key };
    // What answered a message that is gone says so, as the server has it on a reload.
    if (next.deleted && m.replyTo?.id === next.id && !m.replyTo.unavailable) return { ...m, replyTo: { ...m.replyTo, text: "Message unavailable", unavailable: true } };
    return m;
  });
}

/** An older page over what is there. */
export function withOlder(list: readonly ThreadMessage[], page: readonly ThreadMessage[]): ThreadMessage[] {
  const has = new Set(list.map((m) => m.id));
  return [...page.filter((m) => !has.has(m.id)), ...list];
}

/** The reader's own message is there. Its tick can be here before the answer to sending it was. */
export function settled(list: readonly ThreadMessage[], own: string, there: ThreadMessage): ThreadMessage[] {
  const rest = list.filter((m) => m.id !== own);
  return rest.some((m) => m.id === there.id) ? rest : inOrder([...rest, { ...there, key: own }]);
}

/** Not a message with the same words from earlier. The phone's clock is a few minutes off at most. */
const sinceThen = (there: ThreadMessage, own: ThreadMessage): boolean => Date.parse(there.createdAt) > Date.parse(own.createdAt) - 10 * 60_000;

/** One more message. The reader's own takes the place of the bubble that was on its way with the
 *  same words, so it never stands there twice. */
export function arrived(list: readonly ThreadMessage[], m: ThreadMessage, me: string): ThreadMessage[] {
  if (list.some((x) => x.id === m.id)) return replaced(list, m);
  const own = m.sender.id === me ? list.find((x) => x.going && x.body === m.body && sinceThen(m, x)) : undefined;
  return own ? settled(list, own.id, m) : inOrder([...list, m]);
}

/** The newest page once more, after the phone was away: what came meanwhile, and what changed.
 *  Nothing in it that was there before means a whole page and more has come, and what is between
 *  is not known: it starts again from that page. */
export function caughtUp(list: readonly ThreadMessage[], page: readonly ThreadMessage[], me: string): ThreadMessage[] {
  const meets = page.length < PAGE || list.some((m) => page.some((p) => p.id === m.id));
  const kept = meets ? [...list] : list.filter((m) => m.going);
  return page.reduce<ThreadMessage[]>((all, m) => arrived(all, m, me), kept);
}

/** The reader's own among the newest that the screen does not know yet: a message whose answer was
 *  lost on the way may be there all the same. */
export const sameWords = (page: readonly ThreadMessage[], list: readonly ThreadMessage[], own: ThreadMessage, me: string): ThreadMessage | undefined =>
  page.find((p) => p.sender.id === me && p.body === own.body && (p.replyTo?.id ?? null) === (own.replyTo?.id ?? null) && !p.deleted && sinceThen(p, own) && !list.some((m) => m.id === p.id));

// ── As it is drawn ──

export interface ThreadLine extends ChatLine {
  message: ThreadMessage;
}

/** Messages as the chat's lines. The same message gives the same line again, so a bubble is drawn
 *  anew only when something about it changed. */
export function lineMaker(me: string, badges: ReadonlyMap<string, UserBadge[]>): (m: ThreadMessage) => ThreadLine {
  const made = new WeakMap<ThreadMessage, ThreadLine>();
  return (m) => {
    const had = made.get(m);
    if (had) return had;
    const mine = m.sender.id === me;
    const quote = m.replyTo;
    const line: ThreadLine = {
      message: m,
      id: m.id,
      from: m.sender.id,
      mine,
      name: mine ? "You" : nameOf(m.sender),
      username: m.sender.username,
      picture: m.sender.avatarUrl,
      badges: badges.get(m.sender.id),
      at: Date.parse(m.createdAt),
      text: m.body,
      image: m.image,
      quote: quote
        ? { id: quote.id, name: quote.senderId === me ? "You" : quote.displayName, words: quote.text.replace(/^📈\s*/u, ""), gone: quote.unavailable }
        : null,
      reactions: m.reactions,
      pinned: Boolean(m.pinnedAt) && !m.deleted,
      // An attachment of a kind this app does not know: the desktop's words.
      gone: m.deleted ? "Message deleted" : inShort(m) ? null : "Unsupported attachment",
      state: m.going,
      note: m.why,
    };
    made.set(m, line);
    return line;
  };
}

/** What is pinned among the messages that are loaded, the last one pinned first. */
export const pinsOf = (list: readonly ThreadMessage[]): ThreadMessage[] => list.filter((m) => m.pinnedAt && !m.deleted && !m.going).sort((a, b) => (b.pinnedAt ?? "").localeCompare(a.pinnedAt ?? ""));

// ── Why not: the desktop's words ──

const OFFLINE = "Check your connection and try again.";

/** After "Not sent." */
export function sendRefused(status: number | null, code?: string): string {
  if (status === null) return OFFLINE;
  if (status === 429) return "Slow down, and try again in a moment.";
  if (status === 403) return code === "BLOCKED" ? "You can't message this person." : "You can't send messages in this conversation.";
  if (status === 401) return "You're signed out. Reload and sign in to send.";
  if (status === 404 && code === "REPLY_TARGET_NOT_FOUND") return "The message you were replying to was deleted.";
  if (status === 400) return "It couldn't be sent as written.";
  return "Try again.";
}

/** A pin, a reaction or taking a message away. */
export function actRefused(status: number | null, code?: string): string {
  if (status === null) return "Couldn't reach Sigma. Check your connection and try again.";
  if (status === 429) return "Slow down, and try again in a moment.";
  if (status === 403) return code === "NOT_SENDER" ? "Only the sender can delete a message." : "You can't do that in this conversation.";
  if (status === 409) return "That message was deleted.";
  if (status === 404) return "That message is gone.";
  if (status === 401) return "You're signed out. Reload and sign in.";
  return "Couldn't do that. Try again.";
}
