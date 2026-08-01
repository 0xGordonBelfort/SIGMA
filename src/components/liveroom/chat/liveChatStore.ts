"use client";

// liveChatStore — a single shared live-chat log for the room, so the chat
// drawer's Live tab and the Kick-style Fast Chat overlay stay perfectly in
// sync. A message sent in the drawer appears in the overlay and vice-versa, and
// the ambient "other viewers" stream shows up in BOTH surfaces at once.
//
// Implemented as a tiny module-level external store consumed via
// useSyncExternalStore (no provider to thread through ContentSlot + ChatDrawer).
// The ambient stream runs only while something is subscribed (starts on the
// first subscriber, stops on the last) and uses deterministic counters (no
// Date.now / Math.random) so SSR + hydration stay stable.

import { useSyncExternalStore } from "react";
import { DEMO_MODE } from "@/lib/demoMode";
import { PERSONAS, EXTRA_AUDIENCE } from "@/lib/mock-content";
import type { UserBadge } from "@/components/org/BadgeIcon";

export type LiveChatMsg = {
  id: string;
  username: string;
  body: string;
  avatarUrl?: string | null;
  badges?: UserBadge[];
  replyTo?: { username: string; bodySnippet: string };
};

/* ── The room's chat cast ──────────────────────────────────────────────
 *
 * ONE CAST, ONE STORY. Every handle below is a canonical persona from
 * src/lib/mock-content.ts — the same eight heroes the feed, the leaderboard
 * and the live-space cards use, padded with that file's audience extras for
 * the ambient stream. The room used to run its own invented cohort (ivy /
 * kai / devon / degenmike / sol_sarah / ape_ant …), so opening a space
 * dropped the viewer into a chat full of people who existed nowhere else in
 * the app.
 *
 * The avatar comes from the persona record too, so chat rows render real
 * faces instead of letter tiles. Purely a data swap: message count, shape
 * (including the one replyTo row) and every DEMO_MODE gate below are
 * unchanged. */
const FACES: ReadonlyMap<string, string> = new Map(
  [...PERSONAS, ...EXTRA_AUDIENCE].map((p) => [p.username, p.avatarUrl])
);

/** Persona avatar for a canonical handle (null → the letter tile, same as
 *  before). Keeps every seed row honest about whose face it shows. */
function face(username: string): string | null {
  return FACES.get(username) ?? null;
}

const SEED: LiveChatMsg[] = [
  {
    id: "l1",
    username: "kirawave",
    avatarUrl: face("kirawave"),
    body: "gm degens ☀️",
  },
  {
    id: "l2",
    username: "nightcap",
    avatarUrl: face("nightcap"),
    body: "wen next milestone",
  },
  {
    id: "l3",
    username: "shippingdaily",
    avatarUrl: face("shippingdaily"),
    body: "$WIF chart looking clean ngl",
  },
  {
    id: "l4",
    username: "miradev",
    avatarUrl: face("miradev"),
    body: "this room is cooking 🔥",
    replyTo: {
      username: "shippingdaily",
      bodySnippet: "$WIF chart looking clean ngl",
    },
  },
  { id: "s0", username: "echofm", avatarUrl: face("echofm"), body: "LFG 🚀" },
  {
    id: "s1",
    username: "inescode",
    avatarUrl: face("inescode"),
    body: "best space of the week tbh",
  },
];

// Ambient "other viewers" chatter streamed into the shared log. Handles are
// mock-content's audience extras — background regulars who also pad the
// Diamond Points leaderboard, so nobody in the room is a stranger.
const AUTO_LINES: { username: string; body: string }[] = [
  { username: "jasperj", body: "wen moon ser" },
  { username: "wrenwrites", body: "chart is clean af" },
  { username: "liorx", body: "aped the dip 😤" },
  { username: "remyhandles", body: "gm gm ☀️" },
  { username: "sorashapes", body: "buyback incoming?" },
  { username: "kyokineticx", body: "adding LP now 💧" },
  { username: "veeverse", body: "up only from here" },
  { username: "hexnext", body: "🔥🔥🔥" },
  { username: "daltonbuilds", body: "who's the dev" },
  { username: "nikoreaper", body: "diamond hands 💎🙌" },
  { username: "piperlabs", body: "still bullish on $BONK tbh" },
  { username: "oakglyph", body: "sending it" },
  { username: "zaramints", body: "we so back" },
];

const CAP = 60;
const EMPTY: LiveChatMsg[] = [];

// SEED is a fabricated conversation between the canonical demo personas. It
// used to be the initial state of EVERY room, so a real room opened with a
// chat log nobody wrote — and, because this store is module-scoped, that log
// then persisted across rooms. Demo seam only.
let messages: LiveChatMsg[] = DEMO_MODE ? SEED : [];
const listeners = new Set<() => void>();
let timer: ReturnType<typeof setInterval> | null = null;
let autoIdx = 0;
let currentRoomId: string | null = null;
let seq = 0;

/**
 * Scope the log to a room. This store is module-scoped, so without this the
 * messages from the last room were still on screen after switching rooms
 * (LiveRoomController remounts the room via key={roomId}, but a module-level
 * array survives that). Call from an effect, never during render.
 */
export function resetLiveChatForRoom(roomId: string): void {
  if (currentRoomId === roomId) return;
  currentRoomId = roomId;
  messages = DEMO_MODE ? SEED : EMPTY;
  autoIdx = 0;
  seq = 0;
  emit();
}

function emit() {
  for (const l of listeners) l();
}

function push(msg: LiveChatMsg) {
  const next = [...messages, msg];
  messages = next.length > CAP ? next.slice(next.length - CAP) : next;
  emit();
}

function startStream() {
  // The ambient "other viewers" stream is FABRICATED chat (AUTO_LINES) —
  // demo seam only. Outside demo it must not invent messages in a real
  // room, and skipping it also stops a 2.4s interval that re-rendered
  // every subscriber (including a CLOSED drawer and a MINIMIZED room)
  // for the entire session.
  if (!DEMO_MODE) return;
  if (timer) return;
  timer = setInterval(() => {
    const line = AUTO_LINES[autoIdx % AUTO_LINES.length];
    autoIdx += 1;
    push({
      id: `auto-${seq++}`,
      username: line.username,
      avatarUrl: face(line.username),
      body: line.body,
    });
  }, 2400);
}

function stopStream() {
  if (timer) {
    clearInterval(timer);
    timer = null;
  }
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  if (listeners.size === 1) startStream();
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0) stopStream();
  };
}

/** Append a message to the shared live chat — fires in the drawer AND overlay. */
export function sendLiveChat(msg: Omit<LiveChatMsg, "id">) {
  push({ ...msg, id: `me-${seq++}` });
}

/** Subscribe a component to the shared live-chat log. */
export function useLiveChat(): LiveChatMsg[] {
  return useSyncExternalStore(
    subscribe,
    () => messages,
    // Server snapshot must match the client's initial state or hydration
    // mismatches; both are empty outside DEMO_MODE.
    () => (DEMO_MODE ? SEED : EMPTY)
  );
}
