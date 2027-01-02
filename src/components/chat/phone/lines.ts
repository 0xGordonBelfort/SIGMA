// A chat on the phone, as data: one message, what stands together, and the days between. A
// conversation (messages/phone) and a frat's room hand their own messages over as these; the
// parts beside this file draw them.

import type { UserBadge } from "@/components/org/BadgeIcon";

export interface ChatReaction {
  emoji: string;
  count: number;
  /** The reader is one of them. */
  mine: boolean;
}

/** The message that was answered, over the answer. */
export interface ChatQuote {
  /** Its own id: a tap leads to it. */
  id?: string;
  name: string;
  words: string;
  /** It was taken away since. */
  gone?: boolean;
}

export interface ChatLine {
  id: string;
  /** Whose it is: what one person writes in one go stands together. */
  from: string;
  mine: boolean;
  name: string;
  /** Their handle: picture and name lead to them. */
  username?: string | null;
  picture?: string | null;
  badges?: readonly UserBadge[];
  /** When, in ms. */
  at: number;
  text: string;
  /** A photo or a GIF. */
  image?: string | null;
  quote?: ChatQuote | null;
  reactions?: readonly ChatReaction[];
  pinned?: boolean;
  edited?: boolean;
  /** It was taken away: the words that stand in its place. */
  gone?: string | null;
  /** On its way; not sent; or sent with no answer yet to say so. */
  state?: "sending" | "failed" | "unsure";
  /** Why it was not sent. */
  note?: string | null;
  /** Nobody's message but the room's own line, in the middle: a warning is amber, being put out
   *  red. */
  notice?: "plain" | "warn" | "out";
}

export type ChatRow<L extends ChatLine = ChatLine> =
  | { kind: "day"; key: string; words: string }
  /** `first` and `last` of what one person wrote in one go. */
  | { kind: "line"; line: L; first: boolean; last: boolean };

/** Closer than this, two messages of one person stand as one (the desktop's own, messages/ConversationThread). */
const TOGETHER_MS = 5 * 60_000;
const DAY_MS = 86_400_000;

const dayOf = (at: number): string => {
  const d = new Date(at);
  return `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`;
};

/** "Today", "Yesterday", "Mon, Dec 29", and with its year once that could be another one. */
export function dayWords(at: number, now: number): string {
  if (dayOf(at) === dayOf(now)) return "Today";
  const yesterday = new Date(now);
  yesterday.setDate(yesterday.getDate() - 1);
  if (dayOf(at) === dayOf(yesterday.getTime())) return "Yesterday";
  return new Date(at).toLocaleDateString("en-US", now - at > 300 * DAY_MS ? { month: "short", day: "numeric", year: "numeric" } : { weekday: "short", month: "short", day: "numeric" });
}

/** "3:04 PM" */
export const timeWords = (at: number): string => new Date(at).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });

const together = (a: ChatLine | undefined, b: ChatLine | undefined): boolean =>
  !!a && !!b && !a.notice && !b.notice && a.from === b.from && dayOf(a.at) === dayOf(b.at) && Math.abs(b.at - a.at) < TOGETHER_MS;

/** The messages as they are drawn, oldest first: the days between them, and who wrote several in
 *  one go. */
export function chatRows<L extends ChatLine>(lines: readonly L[], now: number): ChatRow<L>[] {
  const rows: ChatRow<L>[] = [];
  let day = "";
  lines.forEach((line, i) => {
    const on = dayOf(line.at);
    if (on !== day) {
      day = on;
      rows.push({ kind: "day", key: `day-${on}`, words: dayWords(line.at, now) });
    }
    rows.push({ kind: "line", line, first: !together(lines[i - 1], line), last: !together(line, lines[i + 1]) });
  });
  return rows;
}

/** The reactions once the reader has tapped this one: theirs is there, or it goes. */
export function tapped(reactions: readonly ChatReaction[], emoji: string): ChatReaction[] {
  const had = reactions.find((r) => r.emoji === emoji);
  if (!had) return [...reactions, { emoji, count: 1, mine: true }];
  return reactions.map((r) => (r === had ? { ...r, count: r.count + (r.mine ? -1 : 1), mine: !r.mine } : r)).filter((r) => r.count > 0);
}
