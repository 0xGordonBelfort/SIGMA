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
import { PERSONAS, EXTRA_AUDIENCE } from "@/lib/mock-content";
import type { UserBadge } from "@/components/org/BadgeIcon";

export type LiveChatMsg = {
  id: string;
  username: string;
  body: string;
  avatarUrl?: string | null;
  badges?: UserBadge[];
  replyTo?: { username: string; bodySnippet: string };
  /** When it was said, in a real room. */
  at?: number;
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
 * (including the one replyTo row) and every demo gate below are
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

export const CAP = 60;
const EMPTY: LiveChatMsg[] = [];

// SEED is a fabricated conversation between the canonical demo personas. It
// used to be the initial state of EVERY room, so a real room opened with a
// chat log nobody wrote — and, because this store is module-scoped, that log
// then persisted across rooms. Demo seam only.
//
// ⚠️ THE STORE STARTS EMPTY AND IS SEEDED ONLY BY resetLiveChatForRoom. The
// demo switch is per VIEWER now (beta header toggle), and module scope is the
// one place that cannot know which viewer it is serving — so this module never
// reads the switch itself. The room hands its answer in as an argument.
let messages: LiveChatMsg[] = EMPTY;
const listeners = new Set<() => void>();
let timer: ReturnType<typeof setInterval> | null = null;
let autoIdx = 0;
let currentRoomId: string | null = null;
let seq = 0;

/* ── IS THIS A REAL ROOM? ────────────────────────────────────────────────
   DEMO_MODE alone is not enough to answer that, and the difference matters
   more now than it used to. `NEXT_PUBLIC_DEMO_MODE=1` is set on beta, so
   without this flag a REAL room — with real people typing real messages —
   would also get the SEED conversation and a fabricated line pushed into it
   every 2.4 seconds, interleaved with the genuine ones and indistinguishable
   from them. Fake chatter in a demo space is furniture; in a live room it is
   putting words in strangers' mouths.

   Set by useRoomChat when it binds to a real stream. Module-scoped like the
   rest of this store, and reset per room by resetLiveChatForRoom. */
let realRoom = false;
/* The room's own answer to "may this room show demo furniture?" — the
   viewer's demo switch AND not a real space (NewLiveRoomPreview's
   `demoFurniture`). Written only by resetLiveChatForRoom. */
let demoFurniture = false;

/** Mark the current room as server-backed: no seed, no ambient invention. */
export function setLiveChatRealRoom(isReal: boolean): void {
  if (realRoom === isReal) return;
  realRoom = isReal;
  if (isReal) {
    stopStream();
    // Drop any demo furniture that landed before the hook bound.
    if (messages.length > 0 && messages === SEED) {
      messages = EMPTY;
      emit();
    }
  }
}

/** True when fabricated content is allowed (demo furniture, not a real room). */
function demoFurnitureAllowed(): boolean {
  return demoFurniture && !realRoom;
}

/**
 * Scope the log to a room. This store is module-scoped, so without this the
 * messages from the last room were still on screen after switching rooms
 * (LiveRoomController remounts the room via key={roomId}, but a module-level
 * array survives that). Call from an effect, never during render.
 *
 * `demo` is the room's demoFurniture. A flip of the viewer's switch reloads
 * the page, so in practice it changes only with the room — but a change of
 * either one re-scopes the log.
 */
export function resetLiveChatForRoom(roomId: string, demo: boolean): void {
  if (currentRoomId === roomId && demoFurniture === demo) return;
  currentRoomId = roomId;
  demoFurniture = demo;
  // `realRoom` is per-room state: the next room may be a demo space even if
  // this one wasn't. useRoomChat re-asserts it on bind.
  realRoom = false;
  messages = demo ? SEED : EMPTY;
  autoIdx = 0;
  seq = 0;
  // The drawer and the Fast Chat overlay subscribe in their own (child)
  // effects, which run BEFORE the room's reset effect — so the first
  // subscriber met the PREVIOUS room's flag. Settle the ambient stream on
  // this room's answer now rather than on whatever that subscriber saw.
  if (demoFurnitureAllowed() && listeners.size > 0) startStream();
  else stopStream();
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
  // ⚠️ AND NOT IN A REAL ROOM EVEN WITH THE FLAG ON — see `realRoom`.
  if (!demoFurnitureAllowed()) return;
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

/** Append a message to the shared live chat — fires in the drawer AND overlay.
 *
 *  Returns the id it assigned, so a caller that is sending to a SERVER can
 *  reconcile this optimistic row against the real one later (see
 *  reconcileLiveChat / dropLiveChat). Demo surfaces ignore the return value
 *  and behave exactly as before. */
export function sendLiveChat(msg: Omit<LiveChatMsg, "id">): string {
  const id = `me-${seq++}`;
  push({ ...msg, id });
  return id;
}

/* ── SERVER RECONCILIATION ───────────────────────────────────────────────
   Three operations, and the split exists because an optimistic message has
   three possible fates: it is acknowledged (becomes the server's row), it
   fails (must disappear rather than linger as a message that reached nobody),
   or it is overtaken by its own broadcast echo (must not appear twice). */

/** Replace the whole log — used to seed server history on room open. */
export function seedLiveChat(next: LiveChatMsg[]): void {
  messages = next.length > CAP ? next.slice(next.length - CAP) : next;
  emit();
}

/** Append a SERVER message, ignoring one we already hold.
 *
 *  ⚠️ THE DEDUPE IS LOAD-BEARING, not defensive tidiness. The sender's own
 *  POST comes back to them a second time over the broadcast channel, so
 *  without an id check every message you send renders twice in your own
 *  drawer — once optimistically, once as the echo. */
export function upsertLiveChat(msg: LiveChatMsg): void {
  if (messages.some((m) => m.id === msg.id)) return;
  push(msg);
}

/** Swap an optimistic row for the server's, in place.
 *
 *  In place, NOT remove-then-append: the message keeps its position in the
 *  log, so a reply that arrived while the POST was in flight doesn't get
 *  jumped over when the ack lands. */
export function reconcileLiveChat(tempId: string, real: LiveChatMsg): void {
  const i = messages.findIndex((m) => m.id === tempId);
  if (i === -1) {
    upsertLiveChat(real);
    return;
  }
  // The echo may have beaten the ack here — if the real row is already in the
  // log, the optimistic one is simply removed rather than duplicated.
  if (messages.some((m) => m.id === real.id)) {
    messages = messages.filter((m) => m.id !== tempId);
  } else {
    const next = [...messages];
    next[i] = real;
    messages = next;
  }
  emit();
}

/** Remove an optimistic row whose send failed. */
export function dropLiveChat(tempId: string): void {
  const next = messages.filter((m) => m.id !== tempId);
  if (next.length === messages.length) return;
  messages = next;
  emit();
}

/** Subscribe a component to the shared live-chat log. */
export function useLiveChat(): LiveChatMsg[] {
  return useSyncExternalStore(
    subscribe,
    () => messages,
    // Server snapshot must match the client's initial state or hydration
    // mismatches. Both are EMPTY now: the store starts empty and is seeded
    // only by the room's reset effect, after mount. (The room tree is
    // client-only anyway — LiveRoomController loads it with ssr:false.)
    () => EMPTY
  );
}
