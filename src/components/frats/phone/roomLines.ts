// A frat's messages as the phone's chat draws them (chat/phone/lines.ts): who wrote each and what
// they wear, what was given to it, and the room's own lines between them. Pure: roomLines.check.ts.

import type { ChatLine, ChatReaction } from "@/components/chat/phone/lines";
import type { UserBadge } from "@/components/org/BadgeIcon";
import type { ChatMessageVM } from "@/lib/chat/store";
import type { FratVM } from "@/lib/frats/demo";
import { marksOn } from "./frat";

export const HEART = "❤️";

/** What the reader gave. It is on their phone alone: the desktop's room keeps it so too
 *  (lib/chat/store), and the server has no place for it. */
export interface Given {
  hearts: Readonly<Record<string, number>>;
  reactions: Readonly<Record<string, Readonly<Record<string, number>>>>;
}
/** What others gave a message: in the rooms that are made up. */
export type Others = (id: string) => readonly { emoji: string; count: number }[];

export interface RoomLine extends ChatLine {
  message: ChatMessageVM;
}

/** A message that is on its way is the same one on the screen once it is the server's. */
export const keyOf = (line: RoomLine): string => line.message.clientId ?? line.id;

/** A message in one line: over its answer, and where it is pinned. */
export const inShort = (m: { text: string }): string => m.text.trim() || "Picture";

/** What somebody in the frat wears. An account goes by its id, whatever it is called by now. */
export function wornIn(frat: Pick<FratVM, "members">): (m: ChatMessageVM) => readonly UserBadge[] {
  const byId = new Map<string, readonly UserBadge[]>();
  const byName = new Map<string, readonly UserBadge[]>();
  for (const m of frat.members) {
    if (m.userId) byId.set(m.userId, marksOn(m));
    else byName.set(m.handle.toLowerCase(), marksOn(m));
  }
  return (m) => (m.userId ? byId.get(m.userId) : undefined) ?? byName.get(m.handle.toLowerCase()) ?? NONE;
}
const NONE: readonly never[] = [];

const STATES = { pending: "sending", failed: "failed", unknown: "unsure" } as const;

function reactionsOf(others: ReturnType<Others>, heart: number, own: Readonly<Record<string, number>> | undefined): ChatReaction[] {
  const all = new Map(others.map(({ emoji, count }) => [emoji, { emoji, count, mine: false }]));
  for (const emoji of [...(heart > 0 ? [HEART] : []), ...Object.keys(own ?? {})]) all.set(emoji, { emoji, count: (all.get(emoji)?.count ?? 0) + 1, mine: true });
  return [...all.values()];
}

/** Messages as lines. The same message with nothing new about it gives the same line again, so its
 *  bubble is not drawn anew with every look at the room. */
export function lineMaker(me: string, others: Others): (m: ChatMessageVM, about: { worn: ReturnType<typeof wornIn>; given: Given; why: Readonly<Record<string, string>> }) => RoomLine {
  const made = new WeakMap<ChatMessageVM, { from: readonly unknown[]; line: RoomLine }>();
  return (m, { worn, given, why }) => {
    const wears = m.system || m.mine ? NONE : worn(m);
    const from = [wears, given.hearts[m.id], given.reactions[m.id], why[m.id]];
    const had = made.get(m);
    if (had?.from.every((x, i) => x === from[i])) return had.line;
    const line: RoomLine = {
      message: m,
      id: m.id,
      from: m.system ? "" : (m.userId ?? m.handle),
      mine: m.mine === true,
      name: m.mine ? "You" : m.displayName,
      username: m.handle,
      picture: m.avatarUrl,
      badges: wears,
      at: m.ts,
      text: m.text,
      image: m.imageUrl,
      quote: m.replyTo && { id: m.replyToId ?? undefined, name: m.replyTo.handle.toLowerCase() === me.toLowerCase() ? "You" : m.replyTo.displayName, words: inShort(m.replyTo) },
      reactions: reactionsOf(others(m.id), given.hearts[m.id] ?? 0, given.reactions[m.id]),
      pinned: m.pinned,
      state: m.status && STATES[m.status],
      note: why[m.id],
      notice: !m.system ? undefined : m.notice === "warn" ? "warn" : m.notice === "kick" || m.notice === "ban" ? "out" : "plain",
    };
    made.set(m, { from, line });
    return line;
  };
}

/** What is pinned in the room, the last one pinned first. `at`: when, as far as that is known. */
export const pinnedIn = (rows: readonly ChatMessageVM[], at: Readonly<Record<string, number>>): { m: ChatMessageVM; at: number }[] =>
  rows
    .filter((m) => m.pinned && !m.status)
    .map((m) => ({ m, at: at[m.id] || m.ts }))
    .sort((a, b) => b.at - a.at);
