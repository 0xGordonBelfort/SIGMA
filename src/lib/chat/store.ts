// Room chat — demo-layer message store for the Community / Syndicate chat
// rooms. Same discipline as the rest of the Syndicates arc: everything is
// CLIENT-SAFE, the seeded history follows the viewer's demo switch (plus
// plain `next dev`), and what the viewer writes persists to localStorage.
//
// THE REAL CHAT BACKEND LANDED (founder vision 2026-08-27) and did NOT replace
// this module: src/app/api/rooms/[roomKey]/messages (RoomMessage table,
// GET/POST/PATCH) re-runs the token / membership gate server-side, and
// ChatRoom.tsx fetches + polls it and MERGES server rows UNDER this store's
// seeded/local layer. These VM types and loadRoomState are still live.
// Persistence, moderation and gating changes belong in that route, not here.
//
// TODO: a realtime transport (ChatRoom.tsx currently polls).

import { DEMO_MODE } from "@/lib/demoMode";
import { mulberry32, seedFrom } from "@/lib/communities/demo";

export interface ChatAuthorVM {
  handle: string;
  displayName: string;
  avatarUrl: string | null;
}

export interface ChatMessageVM extends ChatAuthorVM {
  id: string;
  /** The author's Sigma user id — SERVER rows only (the rooms API's
   *  sender.id, mapped by vmFromServerMessage). Seeded, local and system
   *  rows never carry one, and that absence is what keeps the real
   *  per-user actions (Send DM) off fixture and demo authors. */
  userId?: string;
  /** Plain text body (may be empty when the message is just an image). */
  text: string;
  /** Meme / image attachment URL (upload or seeded asset). */
  imageUrl?: string | null;
  /** Epoch ms. */
  ts: number;
  pinned?: boolean;
  /** Authored by the viewer in THIS browser. */
  mine?: boolean;
  /** Room announcement (e.g. "@user just joined the chat") — rendered as
   *  a centered pill, not a bubble. */
  system?: boolean;
  /** Threaded reply — the quoted original renders above the body. */
  replyTo?: { handle: string; displayName: string; text: string } | null;
  /** The replied-to message's id as sent — kept on the viewer's own rows so
   *  a retried send threads to the same server row. */
  replyToId?: string | null;
  /** The viewer's OWN send in a server-backed room, while it is not yet a
   *  server row. "pending": the POST has not answered (or the room has not
   *  yet settled whether it has a backend — the send is queued). "failed":
   *  the POST answered without a message (a limiter, a 5xx, a refusal, a
   *  dropped connection) — the row says "Not sent" and offers a retry. A
   *  row with no status is either a server row or a local-layer row in a
   *  room with no backend; it never means "delivered" by itself. Founder
   *  2026-10-19: no action shows success unless it actually happened. */
  status?: "pending" | "failed";
}

/** Plain `next dev` without the beta flag keeps its local seeds; a beta
 *  build follows the viewer's switch alone. A build constant, not the
 *  switch — the switch arrives per call as `demo`. */
const DEV_SEEDS = !DEMO_MODE && process.env.NODE_ENV === "development";

/* ── Seeded history ─────────────────────────────────────────────────────
 * Deterministic per room: same cast, same lines, same order on every
 * load. Timestamps are offsets from the caller-supplied `now` (client
 * mount time), so SSR never renders wall-clock values. The first line is
 * the room's welcome post and starts pinned — the pinned strip has
 * something honest to show before anyone pins by hand. */
const ROOM_LINES = [
  "gm legends",
  "chart looking absolutely disgusting today (bullish)",
  "who else caught that wick at 4am lmao",
  "size or silence",
  "adding on every dip, cost basis is a state of mind",
  "someone check the funding rate rn 👀",
  "this range has been paying my rent for two weeks",
  "ok who market sold 30k into the book 💀",
  "green candles do the talking",
  "we are so back",
  "levels from last night still holding, watch the retest",
  "liquidity above is begging to get swept",
  "printed again. love this room",
  "don't fade the momentum, it's paying",
  "volume picking up — eyes on",
  "locked in 🔒",
  "up only until further notice",
  "the chart is the tagline",
  "respect the cooldown, re-enter on confirmation",
  "somebody pin the levels from earlier",
  "cleanest setup of the week, called it here first",
  "risk managed, conscience clear",
];

function welcomeLine(roomName: string): string {
  return `Welcome to the ${roomName} room — talk your book, share your memes, pin what matters. 📌`;
}

export function seedRoomHistory(
  roomKey: string,
  roomName: string,
  cast: ChatAuthorVM[],
  now: number,
  /** The viewer's demo switch (useDemoMode()). */
  demo: boolean
): ChatMessageVM[] {
  if (!(demo || DEV_SEEDS) || cast.length === 0) return [];
  const rnd = mulberry32(seedFrom(`chat-${roomKey}`));
  const count = 14 + Math.floor(rnd() * 6); // 14–19 lines of history
  const out: ChatMessageVM[] = [];

  // Welcome post — the room's founder/creator (cast[0]), pinned.
  out.push({
    ...cast[0],
    id: `seed-${roomKey}-welcome`,
    text: welcomeLine(roomName),
    ts: now - (150 + rnd() * 30) * 60_000,
    pinned: true,
  });

  let ts = now - (120 + rnd() * 20) * 60_000;
  let lineIdx = Math.floor(rnd() * ROOM_LINES.length);
  let prevAuthor = 0;
  for (let i = 0; i < count; i++) {
    // Advance time 2–14 min per message, ending a few minutes ago.
    ts += (2 + rnd() * 12) * 60_000;
    if (ts > now - 90_000) break;
    // Prefer a different speaker than the last message.
    let a = Math.floor(rnd() * cast.length);
    if (a === prevAuthor) a = (a + 1) % cast.length;
    prevAuthor = a;
    lineIdx = (lineIdx + 1 + Math.floor(rnd() * 3)) % ROOM_LINES.length;
    out.push({
      ...cast[a],
      id: `seed-${roomKey}-${i}`,
      text: ROOM_LINES[lineIdx],
      ts,
    });
  }
  return out;
}

/* ── Local persistence — the viewer's messages + pin overrides ────────── */
interface StoredRoomState {
  messages: ChatMessageVM[];
  /** Pin overrides by message id — covers seeded ids too, so an unpinned
   *  welcome post stays unpinned across reloads. */
  pins: Record<string, boolean>;
  /** Admin-deleted message ids (covers seeded ids). */
  removed: Record<string, true>;
  /** Admin-banned handles — their messages are hidden on load. */
  banned: string[];
  /** Viewer-added hearts per message id (deltas over the seeded base). */
  hearts: Record<string, number>;
  /** Viewer heart taps in this room (drives the every-25 diamond rule). */
  heartTaps: number;
  /** Diamonds minted in this room by the viewer's explosions (×2 per —
   *  one to the room/token, one to the creator, live-room parity). */
  diamonds: number;
  /** Viewer emoji reactions per message (long-press picker) — one per
   *  emoji per message. */
  reactions: Record<string, Record<string, number>>;
  /** When each message was pinned (epoch ms) — the pinned bar shows the
   *  most RECENT pin first (founder 2026-08-18). */
  pinTimes: Record<string, number>;
  /** When the Creator-is-Live entry joined the pin stack (epoch ms) — it
   *  competes with message pins on recency, so an admin pinning AFTER the
   *  creator goes live covers the live bar (founder 2026-08-18). */
  livePinAt?: number;
  /** Admin dismissed the live entry via its ⋮ Unpin. */
  livePinHidden?: boolean;
  /** When the linked-token entry joined the pin stack (epoch ms) — same
   *  recency competition as the live entry (founder 2026-08-18). */
  tokenPinAt?: number;
  /** Admin dismissed the token entry via its ⋮ Unpin. */
  tokenPinHidden?: boolean;
}

const key = (roomKey: string) => `sigma:chat:${roomKey}:v1`;

export function loadRoomState(roomKey: string): StoredRoomState {
  try {
    const raw = window.localStorage.getItem(key(roomKey));
    if (!raw)
      return { messages: [], pins: {}, removed: {}, banned: [], hearts: {}, heartTaps: 0, diamonds: 0, reactions: {}, pinTimes: {} };
    const parsed = JSON.parse(raw) as Partial<StoredRoomState>;
    return {
      messages: Array.isArray(parsed.messages)
        ? parsed.messages
            .filter(
              (m): m is ChatMessageVM =>
                typeof m === "object" &&
                m !== null &&
                typeof m.id === "string" &&
                typeof m.text === "string" &&
                typeof m.ts === "number"
            )
            // blob: object URLs only live for the page load that minted
            // them (the signed-out upload fallback) — resurface them as an
            // honest placeholder instead of a broken <img>.
            .map((m) =>
              m.imageUrl?.startsWith("blob:")
                ? {
                    ...m,
                    imageUrl: null,
                    text: m.text.trim() === "" ? "📷 (image expired)" : m.text,
                  }
                : m
            )
            // Only the two known send states survive a parse.
            .map((m) =>
              m.status === undefined ||
              m.status === "pending" ||
              m.status === "failed"
                ? m
                : { ...m, status: undefined }
            )
        : [],
      pins:
        parsed.pins && typeof parsed.pins === "object" ? parsed.pins : {},
      removed:
        parsed.removed && typeof parsed.removed === "object"
          ? parsed.removed
          : {},
      banned: Array.isArray(parsed.banned)
        ? parsed.banned.filter((h): h is string => typeof h === "string")
        : [],
      hearts:
        parsed.hearts && typeof parsed.hearts === "object"
          ? parsed.hearts
          : {},
      heartTaps:
        typeof parsed.heartTaps === "number" ? parsed.heartTaps : 0,
      diamonds: typeof parsed.diamonds === "number" ? parsed.diamonds : 0,
      reactions:
        parsed.reactions && typeof parsed.reactions === "object"
          ? parsed.reactions
          : {},
      pinTimes:
        parsed.pinTimes && typeof parsed.pinTimes === "object"
          ? parsed.pinTimes
          : {},
      livePinAt:
        typeof parsed.livePinAt === "number" ? parsed.livePinAt : undefined,
      livePinHidden: parsed.livePinHidden === true,
      tokenPinAt:
        typeof parsed.tokenPinAt === "number" ? parsed.tokenPinAt : undefined,
      tokenPinHidden: parsed.tokenPinHidden === true,
    };
  } catch {
    return { messages: [], pins: {}, removed: {}, banned: [], hearts: {}, heartTaps: 0, diamonds: 0, reactions: {}, pinTimes: {} };
  }
}

function save(roomKey: string, state: StoredRoomState) {
  try {
    window.localStorage.setItem(key(roomKey), JSON.stringify(state));
  } catch {
    /* private mode / quota — in-memory chat still works this session. */
  }
}

export function appendRoomMessage(roomKey: string, msg: ChatMessageVM) {
  const state = loadRoomState(roomKey);
  // Cap stored history so a long demo session can't blow the quota.
  state.messages = [...state.messages.slice(-199), msg];
  save(roomKey, state);
}

/** A sent message got its canonical server row — rewrite the stored copy's
 *  id so the next reload's server merge dedupes instead of doubling it. A
 *  server id IS the delivery, so the send status goes with the old id. */
export function replaceRoomMessageId(
  roomKey: string,
  oldId: string,
  newId: string
) {
  const state = loadRoomState(roomKey);
  state.messages = state.messages.map((m) =>
    m.id === oldId ? { ...m, id: newId, status: undefined } : m
  );
  save(roomKey, state);
}

/** Record a stored send's state (see ChatMessageVM.status); null clears it. */
export function setRoomMessageStatus(
  roomKey: string,
  id: string,
  status: "pending" | "failed" | null
) {
  const state = loadRoomState(roomKey);
  let changed = false;
  state.messages = state.messages.map((m) => {
    if (m.id !== id || (m.status ?? null) === status) return m;
    changed = true;
    return { ...m, status: status ?? undefined };
  });
  if (changed) save(roomKey, state);
}

/** The room settled onto the local layer (no backend): a "pending" send was
 *  waiting for a server that is not there, and the local row IS the message.
 *  "failed" rows keep their state — they were refused by a server. */
export function clearPendingRoomMessages(roomKey: string) {
  const state = loadRoomState(roomKey);
  if (!state.messages.some((m) => m.status === "pending")) return;
  state.messages = state.messages.map((m) =>
    m.status === "pending" ? { ...m, status: undefined } : m
  );
  save(roomKey, state);
}

/** Drop the stored copy of one of the viewer's rows WITHOUT writing a
 *  `removed` overlay — a discarded / retried send, or a server row whose
 *  deletion the server itself reports. */
export function dropRoomMessage(roomKey: string, id: string) {
  const state = loadRoomState(roomKey);
  const next = state.messages.filter((m) => m.id !== id);
  if (next.length === state.messages.length) return;
  state.messages = next;
  save(roomKey, state);
}

/** Strip this device's pin / delete overlays for rows the SERVER owns. The
 *  server's own flags (pinnedAt, deleted) are the only authority for those,
 *  and an overlay left behind by the old fake moderation (a refused PATCH
 *  that still wrote localStorage) would otherwise keep hiding or pinning
 *  real rows on this device forever. The predicate is the caller's
 *  (serverSync.isServerMessageId) so this module stays free of it. */
export function pruneServerRowOverlays(
  roomKey: string,
  isServerId: (id: string) => boolean
) {
  const state = loadRoomState(roomKey);
  let changed = false;
  for (const bag of [state.pins, state.removed, state.pinTimes] as Record<
    string,
    unknown
  >[]) {
    for (const id of Object.keys(bag)) {
      if (!isServerId(id)) continue;
      delete bag[id];
      changed = true;
    }
  }
  if (changed) save(roomKey, state);
}

export function setRoomPin(roomKey: string, id: string, pinned: boolean) {
  const state = loadRoomState(roomKey);
  state.pins[id] = pinned;
  if (pinned) state.pinTimes[id] = Date.now();
  else delete state.pinTimes[id];
  save(roomKey, state);
}

/** Admin delete — hides the message (seeded or local) on every reload. */
/** First sighting of the live entry stamps its stack recency; later
 *  loads reuse the stamp so message pins made since keep covering it. */
export function ensureRoomLivePin(roomKey: string): {
  at: number;
  hidden: boolean;
} {
  const state = loadRoomState(roomKey);
  if (typeof state.livePinAt !== "number") {
    state.livePinAt = Date.now();
    save(roomKey, state);
  }
  return { at: state.livePinAt, hidden: state.livePinHidden === true };
}

/** First sighting of the token entry stamps its stack recency (fresh
 *  links may re-stamp via `restamp` so a just-linked token surfaces). */
export function ensureRoomTokenPin(
  roomKey: string,
  restamp = false
): { at: number; hidden: boolean } {
  const state = loadRoomState(roomKey);
  if (typeof state.tokenPinAt !== "number" || restamp) {
    state.tokenPinAt = Date.now();
    if (restamp) state.tokenPinHidden = false;
    save(roomKey, state);
  }
  return { at: state.tokenPinAt, hidden: state.tokenPinHidden === true };
}

export function setRoomTokenPinHidden(roomKey: string, hidden: boolean) {
  const state = loadRoomState(roomKey);
  state.tokenPinHidden = hidden;
  save(roomKey, state);
}

export function setRoomLivePinHidden(roomKey: string, hidden: boolean) {
  const state = loadRoomState(roomKey);
  state.livePinHidden = hidden;
  save(roomKey, state);
}

export function removeRoomMessage(roomKey: string, id: string) {
  const state = loadRoomState(roomKey);
  state.removed[id] = true;
  state.messages = state.messages.filter((m) => m.id !== id);
  save(roomKey, state);
}

/** Viewer hearts a message — ONE heart per message (founder 2026-08-18:
 *  no spamming). Returns the room's tap total, or null when the message
 *  was already hearted (no-op). */
export function recordRoomHeart(
  roomKey: string,
  msgId: string
): number | null {
  const state = loadRoomState(roomKey);
  if ((state.hearts[msgId] ?? 0) >= 1) return null;
  state.hearts[msgId] = 1;
  state.heartTaps += 1;
  save(roomKey, state);
  return state.heartTaps;
}

/** Viewer reacts with an emoji (long-press picker) — one per emoji per
 *  message; returns false when already placed. */
export function recordRoomReaction(
  roomKey: string,
  msgId: string,
  emoji: string
): boolean {
  const state = loadRoomState(roomKey);
  const forMsg = state.reactions[msgId] ?? {};
  if (forMsg[emoji]) return false;
  forMsg[emoji] = 1;
  state.reactions[msgId] = forMsg;
  save(roomKey, state);
  return true;
}

export function recordRoomDiamonds(roomKey: string, n: number) {
  const state = loadRoomState(roomKey);
  state.diamonds += n;
  save(roomKey, state);
}

/** Deterministic seeded heart baseline for a message (display floor). */
export function seededHeartsFor(msgId: string): number {
  return msgId.startsWith("seed-") ? seedFrom(msgId) % 9 : 0;
}

/** Admin ban — the handle's messages are hidden from the room. */
export function banRoomUser(roomKey: string, handle: string) {
  const state = loadRoomState(roomKey);
  if (!state.banned.includes(handle)) state.banned.push(handle);
  save(roomKey, state);
}
