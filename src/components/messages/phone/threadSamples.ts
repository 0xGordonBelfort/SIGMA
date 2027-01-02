// DEVELOPMENT ONLY: the conversation of a practice run, /messages/practice?practice=1, and with
// &group=1 one of several people. It has one of everything that can stand in a conversation, and it
// is nowhere but on the screen. app/(app)/messages/[id]/page.tsx hands it out.

import { getPersonaByHandle } from "@/lib/mock-content";
import type { ThreadProps } from "./Thread";
import { inShort, nameOf, type ThreadMessage, type ThreadUser } from "./threadLines";

const HOUR = 60;
const DAY = 24 * HOUR;

interface Said extends Partial<Pick<ThreadMessage, "attachment" | "image" | "reactions" | "deleted" | "going" | "why">> {
  /** Who, by their place in the conversation. Absent: the reader. */
  by?: number;
  ago: number;
  body?: string;
  pinned?: boolean;
  /** Which one it answers, by its place in the list. */
  to?: number;
}

const LONG =
  "Here is the whole plan, so nobody has to scroll for it. We take the first third at 82M, the second only if it holds 78M for a day, and the last one goes in after the unlock on the 9th. Stops move up with every third. If volume dries up under 4M a day we are out, no arguing about it in here. I will post the levels again in the morning and pin them.";

const TWO: Said[] = [
  { by: 0, ago: 3 * DAY + 60, body: "you around? the $BONK bid is stacking again" },
  { ago: 3 * DAY + 55, body: "here. what are you seeing" },
  { by: 0, ago: 3 * DAY + 52, body: LONG, pinned: true, reactions: [{ emoji: "🔥", count: 2, mine: true }] },
  { ago: 3 * DAY + 40, body: "ok. that is a plan" },
  { ago: 3 * DAY + 39, body: "first third is in" },
  { by: 0, ago: 2 * DAY + 90, body: "morning. 78M held all night" },
  { by: 0, ago: 2 * DAY + 89, body: "second third is next" },
  { ago: 2 * DAY + 70, body: "saw it" },
  { ago: 2 * DAY + 69, body: "I'm a bit late with mine, filling now" },
  { by: 0, ago: 2 * DAY + 60, body: "no rush, it's going sideways for a while" },
  { ago: DAY + 6 * HOUR, body: "what did the unlock do in the end?" },
  { by: 0, ago: DAY + 5 * HOUR, image: "https://picsum.photos/seed/sigma-thread/960/720", body: "nothing. look at this" },
  { ago: DAY + 5 * HOUR - 2, body: "lol" },
  { ago: DAY + 5 * HOUR - 3, body: "a whole week of worrying for that", reactions: [{ emoji: "😂", count: 1, mine: false }] },
  { by: 0, ago: 5 * HOUR, body: "", deleted: true },
  { by: 0, ago: 5 * HOUR - 1, body: "wrong chat, sorry" },
  {
    ago: 4 * HOUR,
    attachment: { type: "pnl_card", variant: "token", title: "$BONK", primary: "+$2,418.20", secondary: "+34.1%", up: true, name: "You", username: "you", avatarUrl: null, url: "https://sigmadex.io/token" },
  },
  { by: 0, ago: 4 * HOUR - 4, to: 16, body: "told you", reactions: [{ emoji: "💎", count: 1, mine: true }, { emoji: "💯", count: 1, mine: true }] },
  { ago: 66, to: 2, body: "the stops move up today, right?" },
  { by: 0, ago: 62, body: "84.2M for the first two, 79M for the last", pinned: true },
  { by: 0, ago: 61, body: "I'll be off for an hour" },
  { ago: 12, body: "done, all three" },
  { ago: 3, body: "ping me when you're back", going: "failed", why: "Check your connection and try again." },
];

const SEVERAL: Said[] = [
  { by: 0, ago: 2 * DAY + 60, body: "new week, new list. who has what" },
  { by: 1, ago: 2 * DAY + 58, body: LONG, pinned: true, reactions: [{ emoji: "🔥", count: 3, mine: true }, { emoji: "👏", count: 1, mine: false }] },
  { by: 2, ago: 2 * DAY + 50, body: "I'm in for the first two" },
  { ago: 2 * DAY + 48, body: "same" },
  { by: 3, ago: DAY + 200, body: "volume looks thin today" },
  { by: 3, ago: DAY + 199, image: "https://picsum.photos/seed/sigma-room/720/960" },
  { by: 0, ago: DAY + 190, to: 5, body: "that is a Sunday for you" },
  { ago: DAY + 189, body: "give it until the open" },
  { by: 1, ago: 130, body: "levels for today: 84.2M and 79M", pinned: true },
  { by: 1, ago: 129, body: "stops are under both" },
  { by: 2, ago: 127, body: "set", reactions: [{ emoji: "👍", count: 2, mine: false }] },
  { ago: 124, to: 8, body: "set here too" },
  { by: 0, ago: 40, body: "", deleted: true },
  { by: 3, ago: 9, body: "first one filled" },
  { by: 3, ago: 8, body: "second is close" },
  { by: 0, ago: 2, body: "there it goes" },
];

export function practiceThread(me: string, group: boolean): Omit<ThreadProps, "me"> {
  const others = (group ? ["kirawave", "tobimakes", "junodelta", "ronanmint"] : ["kirawave"]).flatMap((handle): ThreadUser[] => {
    const p = getPersonaByHandle(handle);
    return p ? [{ id: p.id, username: p.username, displayName: p.displayName, avatarUrl: p.avatarUrl, badges: p.badges }] : [];
  });
  const now = Date.now();
  const list: ThreadMessage[] = [];
  (group ? SEVERAL : TWO).forEach(({ by, ago, body = "", pinned, to, ...rest }, i) => {
    const sender = by === undefined ? { id: me, username: "you", displayName: "You", avatarUrl: null } : others[by];
    const answers = to === undefined ? undefined : list[to];
    const at = new Date(now - ago * 60_000).toISOString();
    list.push({
      id: `practice-${i}`,
      body,
      createdAt: at,
      sender,
      pinnedAt: pinned ? at : null,
      replyTo: answers ? { id: answers.id, senderId: answers.sender.id, displayName: nameOf(answers.sender), text: inShort(answers), unavailable: false } : null,
      ...rest,
    });
  });
  return { id: "practice", isGroup: group, title: group ? "Trenches" : null, others, sample: list };
}
