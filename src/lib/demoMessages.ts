// Direct-message fixtures, shown only while the viewer's demo switch is on.
//
// WHY THIS FILE EXISTS
// The DM surfaces (/messages, /messages/[id], the left-nav Messages badge)
// read exclusively from the database through /api/conversations. A fresh
// demo account has no Conversation rows, so all three render empty: an
// empty inbox, a "no chat selected" panel and no badge. The database is
// frozen, so the only way to populate them is a code-level fixture.
//
// EVERY EXPORT HERE IS DEAD WITH THE SWITCH OFF. Each function takes a
// REQUIRED `demo` (the viewer's switch: getDemoMode() on the server,
// useDemoMode() on the client), so a caller that forgets it is a compile
// error.
// `demoConversations()` and `demoThreadMessages()` return [] and
// `isDemoConversationId()` returns false unless `demo` is true, so with the
// switch off the inbox falls back to exactly the empty state it shows today
// and /messages/<anything> takes the normal Prisma path.
//
// COHERENCE: every participant is one of the eight canonical PERSONAS from
// src/lib/mock-content.ts (same avatar, same badges, same person as the
// feed / leaderboard / callout board), and every number quoted in the
// message bodies — BONK called at 94M and now 19×, WIF at 42× after nine
// days, FWOG's 83M cap — is the figure THE CALL LEDGER and
// FAKE_SIGMA_LAUNCHES publish elsewhere in the demo. Don't invent a new
// handle or a new multiple here; add it to mock-content.ts instead.

import { getPersonaByHandle } from "@/lib/mock-content";
import type { UserBadge } from "@/components/org/BadgeIcon";

/** Every fixture conversation id starts with this, which is how the thread
 *  page and the thread component tell a fixture thread from a real one. */
export const DEMO_CONVERSATION_PREFIX = "demo-dm-";

export interface DemoConvUser {
  id: string;
  username: string;
  displayName: string | null;
  avatarUrl: string | null;
  badges: UserBadge[];
}

/** Mirrors one row of GET /api/conversations' `conversations[]`. */
export interface DemoConversation {
  id: string;
  isGroup: boolean;
  title: string | null;
  others: DemoConvUser[];
  lastMessage: { body: string; createdAt: string; fromMe: boolean } | null;
  updatedAt: string;
  unread: boolean;
}

/** Mirrors one row of GET /api/conversations/[id]/messages' `messages[]`. */
export interface DemoMessage {
  id: string;
  body: string;
  attachment: null;
  createdAt: string;
  sender: {
    id: string;
    username: string;
    displayName: string | null;
    avatarUrl: string | null;
  };
}

/* ── The threads ──────────────────────────────────────────────────────
 *
 * ONE SOURCE, TWO SURFACES. The inbox row and the open thread are both
 * derived from the `messages` array below, so the preview line, its
 * timestamp and its "You: " prefix can never disagree with the last
 * bubble in the thread. Add a message and the inbox row follows it.
 *
 * `minutesAgo` is newest-last within a thread (the thread renders oldest
 * → newest); the inbox sorts on the LAST message of each thread.
 * `unread` may only be true when that last message is NOT from the viewer
 * — your own sent message can never leave your own thread unread, which
 * is the same rule /api/conversations applies.
 */
interface DemoLine {
  /** Persona handle, or omitted for a message from the viewer. */
  handle?: string;
  body: string;
  minutesAgo: number;
}
interface DemoThreadSpec {
  id: string;
  /** Group title, or null for a 1:1. */
  title: string | null;
  /** Participant handles. A single handle = 1:1; 2+ = group. */
  handles: string[];
  unread: boolean;
  messages: DemoLine[];
}

const DAY = 60 * 24;

const THREADS: DemoThreadSpec[] = [
  // ── 1:1 · a trade call (Kira, Pump Collective) ──────────────────────
  {
    id: `${DEMO_CONVERSATION_PREFIX}kira`,
    title: null,
    handles: ["kirawave"],
    unread: true,
    messages: [
      { handle: "kirawave", body: "you around? the $BONK bid is stacking again", minutesAgo: 132 },
      { body: "here. what are you seeing", minutesAgo: 128 },
      {
        handle: "kirawave",
        body: "same wall that broke at 94M when I called it. 19x later and it still hasn't cooled off",
        minutesAgo: 126,
      },
      { handle: "kirawave", body: "I'm adding on this dip", minutesAgo: 125 },
      { body: "send me the ladder and I'll size in behind you", minutesAgo: 110 },
      { handle: "kirawave", body: "ok I'm in. avg 1.79B, 40% of the book", minutesAgo: 8 },
      {
        handle: "kirawave",
        body: "receipt's on the BONK card if anyone doubts it — header still reads 19.3×",
        minutesAgo: 4,
      },
    ],
  },

  // ── Group · the alpha room ──────────────────────────────────────────
  {
    id: `${DEMO_CONVERSATION_PREFIX}trenches`,
    title: "Trenches Alpha 🔥",
    handles: ["kirawave", "tobimakes", "junodelta", "ronanmint"],
    unread: true,
    messages: [
      // Opens with the viewer's own line on purpose: the thread renderer
      // suppresses the sender label on the first bubble under a day
      // divider, and a right-aligned "you" bubble needs no label anyway —
      // so every persona message in the group still gets its name.
      { body: "receipts thread. who's actually up this week?", minutesAgo: 186 },
      { handle: "tobimakes", body: "WIF header just ticked over 42× on my call. nine days.", minutesAgo: 180 },
      { handle: "junodelta", body: "mine's 12×. I'll take it.", minutesAgo: 176 },
      { handle: "ronanmint", body: "late entry gang checking in 🫠 2×", minutesAgo: 170 },
      { handle: "kirawave", body: "$FWOG is the one nobody in here is watching. 83M cap.", minutesAgo: 48 },
      { body: "pinning it to the trenches rail this afternoon", minutesAgo: 40 },
      { handle: "tobimakes", body: "if it clears 100M before Friday I'm calling it publicly", minutesAgo: 13 },
      { handle: "kirawave", body: "room's up at 9. bring charts.", minutesAgo: 11 },
    ],
  },

  // ── 1:1 · a collab ask (Tobi) ───────────────────────────────────────
  {
    id: `${DEMO_CONVERSATION_PREFIX}tobi`,
    title: null,
    handles: ["tobimakes"],
    unread: true,
    messages: [
      {
        handle: "tobimakes",
        body: "hey — want to co-host Design crit Friday? bring your worst shot",
        minutesAgo: 300,
      },
      { body: "I'm in. audio or video?", minutesAgo: 290 },
      { handle: "tobimakes", body: "video. I want to screen-share the cue cards", minutesAgo: 285 },
      { body: "I'll pull the before/after set together", minutesAgo: 240 },
      {
        handle: "tobimakes",
        body: "one more thing — can we pin the room token in the drawer? I want the trade ticket on screen while we talk",
        minutesAgo: 40,
      },
      { handle: "tobimakes", body: "no pressure. say the word and I'll set it up", minutesAgo: 38 },
    ],
  },

  // ── 1:1 · the VC scout (Aria) ───────────────────────────────────────
  {
    id: `${DEMO_CONVERSATION_PREFIX}aria`,
    title: null,
    handles: ["ariascout"],
    unread: true,
    messages: [
      {
        handle: "ariascout",
        body: "office hours Tuesday — want the 8:40 slot? 12 minutes, no deck needed 🎤",
        minutesAgo: DAY + 240,
      },
      { body: "yes please. who's in the room?", minutesAgo: DAY + 200 },
      { handle: "ariascout", body: "Juno's sitting in and Tobi's giving rapid feedback", minutesAgo: DAY + 190 },
      { handle: "ariascout", body: "slot's yours. 2.4k listened last week so come warm.", minutesAgo: 70 },
    ],
  },

  // ── 1:1 · read, ends with my own message (Maya) ─────────────────────
  {
    id: `${DEMO_CONVERSATION_PREFIX}maya`,
    title: null,
    handles: ["shippingdaily"],
    unread: false,
    messages: [
      { handle: "shippingdaily", body: "the encode worker rendered a clip end to end on its own 🎉", minutesAgo: 320 },
      { body: "no way. straight from the studio takes?", minutesAgo: 300 },
      { handle: "shippingdaily", body: "upload → edit payload → final mp4, no hands", minutesAgo: 295 },
      { body: "that's going in Thursday's build log. congrats 🙌", minutesAgo: 180 },
    ],
  },

  // ── 1:1 · read (Leo) ────────────────────────────────────────────────
  {
    id: `${DEMO_CONVERSATION_PREFIX}leo`,
    title: null,
    handles: ["leofounder"],
    unread: false,
    messages: [
      { handle: "leofounder", body: "referral payouts went out. $7 flat, manual claim, no drama", minutesAgo: 480 },
      { body: "how many claimed?", minutesAgo: 420 },
      { handle: "leofounder", body: "31 of 44. the rest are sitting unclaimed", minutesAgo: 360 },
    ],
  },

  // ── Group · a launch room ───────────────────────────────────────────
  {
    id: `${DEMO_CONVERSATION_PREFIX}fwog`,
    title: "$FWOG launch room",
    handles: ["ashbuilds", "shippingdaily", "leofounder"],
    unread: false,
    messages: [
      // Viewer's line first — same reason as the Trenches thread above.
      { body: "where are we on the $FWOG presale?", minutesAgo: DAY + 250 },
      { handle: "ashbuilds", body: "presale fill is at 62%. curve looks healthy", minutesAgo: DAY + 240 },
      { handle: "shippingdaily", body: "banner's in the drive — 1500×500, gif version too", minutesAgo: DAY + 180 },
      { body: "wiring the cue card now", minutesAgo: DAY + 120 },
      { handle: "leofounder", body: "let's not launch into the Friday chop. Monday 9am PT?", minutesAgo: DAY },
    ],
  },

  // ── 1:1 · older, read (Ronan) ───────────────────────────────────────
  {
    id: `${DEMO_CONVERSATION_PREFIX}ronan`,
    title: null,
    handles: ["ronanmint"],
    unread: false,
    messages: [
      { handle: "ronanmint", body: "wallet review room tonight — come through", minutesAgo: 2 * DAY + 60 },
      { body: "can't tonight. the cold plunge is a hard no from me 😅", minutesAgo: 2 * DAY + 30 },
      { handle: "ronanmint", body: "coward. saving you a seat anyway", minutesAgo: 2 * DAY },
    ],
  },
];

/* ── Builders ────────────────────────────────────────────────────────── */

function iso(minutesAgo: number): string {
  return new Date(Date.now() - minutesAgo * 60_000).toISOString();
}

function participants(spec: DemoThreadSpec): DemoConvUser[] {
  return spec.handles.flatMap((h) => {
    const p = getPersonaByHandle(h);
    return p
      ? [
          {
            id: p.id,
            username: p.username,
            displayName: p.displayName,
            avatarUrl: p.avatarUrl,
            badges: p.badges,
          },
        ]
      : [];
  });
}

/** The viewer's own sender identity inside a fixture thread. The id is the
 *  REAL signed-in user's id so ConversationThread's `fromMe` test
 *  (sender.id === currentUserId) right-aligns these bubbles. */
function meSender(viewerId: string) {
  return {
    id: viewerId,
    username: "you",
    displayName: "You",
    avatarUrl: null,
  };
}

function specById(id: string): DemoThreadSpec | null {
  return THREADS.find((t) => t.id === id) ?? null;
}

/** True for a fixture conversation id — ALWAYS false with the demo switch
 *  off, so a real conversation whose id somehow started with the prefix
 *  would still take the database path. */
export function isDemoConversationId(
  id: string | null | undefined,
  demo: boolean
): boolean {
  return !!id && demo && id.startsWith(DEMO_CONVERSATION_PREFIX);
}

/**
 * The fixture inbox, newest thread first — same shape as
 * GET /api/conversations' `conversations[]`.
 *
 * EMPTY unless `demo`.
 */
export function demoConversations(demo: boolean): DemoConversation[] {
  if (!demo) return [];
  return THREADS.map((spec) => {
    const last = spec.messages[spec.messages.length - 1];
    const others = participants(spec);
    return {
      id: spec.id,
      isGroup: spec.handles.length > 1,
      title: spec.title,
      others,
      lastMessage: last
        ? {
            body: last.body,
            createdAt: iso(last.minutesAgo),
            fromMe: !last.handle,
          }
        : null,
      updatedAt: iso(last?.minutesAgo ?? 0),
      // A thread whose newest message is your own can never be unread.
      unread: spec.unread && !!last?.handle,
    };
  }).sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt));
}

/**
 * How many fixture threads are unread. This is what the left-nav Messages
 * badge adds to the real API count, so the badge and the list always agree.
 *
 * 0 unless `demo`.
 */
export function demoUnreadConversationCount(demo: boolean): number {
  if (!demo) return 0;
  return THREADS.filter(
    (t) => t.unread && !!t.messages[t.messages.length - 1]?.handle
  ).length;
}

/** Header data for one fixture thread (participants + group title). */
export function demoConversationById(
  id: string,
  demo: boolean
): DemoConversation | null {
  if (!isDemoConversationId(id, demo)) return null;
  return demoConversations(demo).find((c) => c.id === id) ?? null;
}

/**
 * The messages of one fixture thread, oldest first — same shape as
 * GET /api/conversations/[id]/messages' `messages[]`.
 *
 * EMPTY unless `demo` (and for any non-fixture id), which is exactly
 * what makes ConversationThread fall back to its normal fetch.
 */
export function demoThreadMessages(
  conversationId: string,
  viewerId: string,
  demo: boolean
): DemoMessage[] {
  if (!isDemoConversationId(conversationId, demo)) return [];
  const spec = specById(conversationId);
  if (!spec) return [];
  const byHandle = new Map(participants(spec).map((p) => [p.username, p]));
  const me = meSender(viewerId);
  return spec.messages.flatMap((line, i) => {
    const persona = line.handle ? byHandle.get(line.handle) : null;
    if (line.handle && !persona) return [];
    return [
      {
        id: `${spec.id}-m${i}`,
        body: line.body,
        attachment: null,
        createdAt: iso(line.minutesAgo),
        sender: persona
          ? {
              id: persona.id,
              username: persona.username,
              displayName: persona.displayName,
              avatarUrl: persona.avatarUrl,
            }
          : me,
      } satisfies DemoMessage,
    ];
  });
}
