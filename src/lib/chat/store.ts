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
   *  a retried send threads to the same server row. May be a `local-` id
   *  (a reply to the viewer's own row before it landed): the send resolves
   *  it to the parent's server id at POST time (resolveLocalId). */
  replyToId?: string | null;
  /** The viewer's OWN send in a server-backed room, while it is not yet a
   *  server row. "pending": the POST has not answered (or the room has not
   *  yet settled whether it has a backend — the send is queued). "failed":
   *  the POST answered without a message (a limiter, a 5xx, a refusal, a
   *  dropped connection), or the send provably never landed — the row says
   *  "Not sent". "unknown" (IN MEMORY ONLY — storage keeps "pending" so a
   *  later mount can still settle it): a send from an earlier page load whose
   *  fate this mount cannot establish — it says "Not confirmed", never
   *  "Sending…" (nothing is sending it) and never "Not sent" (it may have
   *  landed). A row with no status is either a server row or a local-layer
   *  row in a room with no backend; it never means "delivered" by itself.
   *  Founder 2026-10-19: no action shows success unless it happened. */
  status?: "pending" | "failed" | "unknown";
  /** When this send's POST fired (device epoch ms). Stored, so a later page
   *  load knows the send went out at all: a pending row WITHOUT it was only
   *  ever queued, provably never reached the server, and is never claimed
   *  by a server row. */
  postedAt?: number;
  /** IN MEMORY ONLY: this server row took over the viewer's local row `from`
   *  (a poll delivered the copy — see the send pipeline in ChatRoom). An
   *  effect writes the rename through to `room`'s storage after the commit,
   *  which is what keeps the merge's state updater pure. */
  claim?: { room: string; from: string };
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
  /** local id -> server id, for every send of the viewer's that became a
   *  server row (delivered or claimed). Another ChatRoom on this room (the
   *  dock beside /c/<mint>, a second tab) still holding the local id folds
   *  it from here, and a reply to a still-local row resolves its parent
   *  through it. Bounded (ALIAS_CAP). */
  aliases: Record<string, string>;
  /** Ids the viewer discarded or retried (dropRoomMessage) — so another
   *  instance never sends, or keeps showing, a row this one let go.
   *  Bounded (DROPPED_CAP). */
  dropped: string[];
}

const ALIAS_CAP = 200;
const DROPPED_CAP = 200;

const key = (roomKey: string) => `sigma:chat:${roomKey}:v1`;

function emptyRoomState(): StoredRoomState {
  return {
    messages: [],
    pins: {},
    removed: {},
    banned: [],
    hearts: {},
    heartTaps: 0,
    diamonds: 0,
    reactions: {},
    pinTimes: {},
    aliases: {},
    dropped: [],
  };
}

export function loadRoomState(roomKey: string): StoredRoomState {
  try {
    const raw = window.localStorage.getItem(key(roomKey));
    if (!raw) return emptyRoomState();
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
            // Send state survives a parse only as one of the STORED states.
            // Anything else that says it is a send ("unknown" is memory-only
            // and never written; a stray value) re-enters as "pending" so the
            // next settle judges it — never as a plain, delivered-looking row.
            .map((m) => {
              const status =
                // A server row never carries a send state (its id IS the
                // delivery).
                !m.id.startsWith("local-") || m.status === undefined
                  ? undefined
                  : m.status === "failed"
                    ? "failed"
                    : "pending";
              const postedAt =
                typeof m.postedAt === "number" && Number.isFinite(m.postedAt)
                  ? m.postedAt
                  : undefined;
              const { claim: _claim, ...rest } = m;
              return { ...rest, status, postedAt };
            })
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
      aliases:
        parsed.aliases && typeof parsed.aliases === "object"
          ? Object.fromEntries(
              Object.entries(parsed.aliases).filter(
                (e): e is [string, string] => typeof e[1] === "string"
              )
            )
          : {},
      dropped: Array.isArray(parsed.dropped)
        ? parsed.dropped.filter((d): d is string => typeof d === "string")
        : [],
    };
  } catch {
    return emptyRoomState();
  }
}

function save(roomKey: string, state: StoredRoomState) {
  try {
    window.localStorage.setItem(key(roomKey), JSON.stringify(state));
  } catch {
    /* private mode / quota — in-memory chat still works this session. */
  }
}

/** The row as it is written to storage: memory-only fields stay behind. */
function storable(msg: ChatMessageVM): ChatMessageVM {
  const { claim: _claim, ...rest } = msg;
  return rest.status === "unknown" ? { ...rest, status: "pending" } : rest;
}

export function appendRoomMessage(roomKey: string, msg: ChatMessageVM) {
  const state = loadRoomState(roomKey);
  // Cap stored history so a long demo session can't blow the quota.
  state.messages = [...state.messages.slice(-199), storable(msg)];
  save(roomKey, state);
}

function remember<T>(list: T[], item: T, cap: number): T[] {
  return [...list.filter((x) => x !== item), item].slice(-cap);
}

/** A send of the viewer's became the server row `newId` (its POST answered,
 *  or a poll's copy claimed it) — write that through so storage never
 *  contradicts the screen:
 *   • the stored copy takes the server id, loses its send state (a server
 *     id IS the delivery) and, with `ts`, the server's time;
 *   • if the local copy is already gone (another instance claimed it, or a
 *     write was lost) and the server row is not stored either, `row` is
 *     stored in its place — one stored row per landed send;
 *   • stored replies pointing at the old id follow it, and the alias is
 *     recorded for other instances and for resolveLocalId.
 *  Idempotent: a second call finds no old id and the same alias. */
export function replaceRoomMessageId(
  roomKey: string,
  oldId: string,
  newId: string,
  opts: { ts?: number; row?: ChatMessageVM } = {}
) {
  const state = loadRoomState(roomKey);
  const hasNew = state.messages.some((m) => m.id === newId);
  const hasOld = state.messages.some((m) => m.id === oldId);
  let messages = state.messages;
  if (hasOld) {
    messages = hasNew
      ? messages.filter((m) => m.id !== oldId)
      : messages.map((m) =>
          m.id === oldId
            ? {
                ...m,
                id: newId,
                status: undefined,
                postedAt: undefined,
                ts: opts.ts ?? m.ts,
              }
            : m
        );
  } else if (hasNew && opts.ts !== undefined) {
    // Already stored under the server id (a claim got there first): it
    // still takes the time the screen shows.
    messages = messages.map((m) => (m.id === newId ? { ...m, ts: opts.ts! } : m));
  } else if (!hasNew && opts.row) {
    messages = [
      ...messages.slice(-199),
      storable({
        ...opts.row,
        id: newId,
        status: undefined,
        postedAt: undefined,
        ts: opts.ts ?? opts.row.ts,
      }),
    ];
  }
  state.messages = messages.map((m) =>
    m.replyToId === oldId ? { ...m, replyToId: newId } : m
  );
  if (state.aliases[oldId] !== newId) {
    const entries = Object.entries(state.aliases).filter(([k]) => k !== oldId);
    state.aliases = Object.fromEntries(
      [...entries, [oldId, newId] as [string, string]].slice(-ALIAS_CAP)
    );
  }
  save(roomKey, state);
}

/** The send's POST is going out now (see ChatMessageVM.postedAt). */
export function markRoomMessagePosted(roomKey: string, id: string, at: number) {
  const state = loadRoomState(roomKey);
  if (!state.messages.some((m) => m.id === id)) return;
  state.messages = state.messages.map((m) =>
    m.id === id ? { ...m, postedAt: at } : m
  );
  save(roomKey, state);
}

/** What storage says about a send another surface may have settled: the
 *  viewer let it go (dropped), or it became a server row (alias). */
export function storedSendFate(
  roomKey: string,
  id: string
): { dropped: boolean; alias: string | null } {
  const state = loadRoomState(roomKey);
  return {
    dropped: state.dropped.includes(id),
    alias: state.aliases[id] ?? null,
  };
}

/** A `local-` id as the server knows it, when it has become a server row
 *  (this instance's own map first, then the stored aliases); server ids
 *  pass through; null when the row has not landed. */
export function resolveLocalId(
  roomKey: string,
  id: string | null | undefined,
  isServerId: (id: string) => boolean,
  known?: ReadonlyMap<string, string>
): string | null {
  if (!id) return null;
  if (isServerId(id)) return id;
  return known?.get(id) ?? loadRoomState(roomKey).aliases[id] ?? null;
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
  // A dropped SEND is remembered, so another ChatRoom holding the same row
  // (still queued there, or shown "Not sent") lets it go too instead of
  // sending it — a retry here plus a late flush there would post it twice.
  const tomb = id.startsWith("local-");
  if (next.length === state.messages.length && !tomb) return;
  state.messages = next;
  if (tomb) state.dropped = remember(state.dropped, id, DROPPED_CAP);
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

/* ── The send pipeline's pure helpers ─────────────────────────────────────
 * ChatRoom's reconciliation of the viewer's own sends with the server rows
 * that prove them (see THE SEND PIPELINE in ChatRoom.tsx for the
 * invariants). Everything below is PURE: ChatRoom calls these inside state
 * updaters — which StrictMode runs twice — and does every ref and storage
 * write outside them. */

/** A send younger than this may still be on the wire: a POST another tab
 *  fired, or one the previous page load fired as it unloaded. Its fate is
 *  not judged until it has had this long to commit. */
export const SEND_HORIZON_MS = 30_000;
/** How soon a send another instance is still making is looked at again. */
export const LIVE_RECHECK_MS = 6_000;

/** Server clock minus device clock, as last measured (serverSync). */
export interface ServerClock {
  offsetMs: number;
  measured: boolean;
}
export const UNMEASURED_CLOCK: ServerClock = { offsetMs: 0, measured: false };

/** The window, in SERVER time, where the server copy of a send anchored at
 *  device time `anchor` can sit. A copy cannot predate its POST: the slack
 *  before is only the clock reading's error (wide while the clock is
 *  unmeasured — a device clock can be minutes off), the slack after is the
 *  time a POST can take to commit. */
export function serverCopyWindow(
  anchor: number,
  clock: ServerClock
): [number, number] {
  const at = anchor + clock.offsetMs;
  return clock.measured
    ? [at - 10_000, at + 120_000]
    : [at - 120_000, at + 300_000];
}

/** Where a local row's server copy is anchored: its POST, when one fired. A
 *  plain row (a send from before send states existed — its POST went out as
 *  it was typed, or never did) anchors at its own time. A row that was only
 *  ever queued has no anchor: nothing was sent, so nothing can be its copy. */
export function sendAnchor(
  m: ChatMessageVM,
  postedAt: number | undefined
): number | null {
  if (postedAt !== undefined) return postedAt;
  return m.status === undefined ? m.ts : null;
}

/** One of the viewer's own sends that is not (yet) a server row. */
export function isOwnSendRow(m: ChatMessageVM): boolean {
  return m.id.startsWith("local-") && m.mine === true && m.system !== true;
}

/** blob: object URLs never ship (post() sends text-only for them). */
const shippedImage = (u: string | null | undefined) =>
  u && !u.startsWith("blob:") ? u : null;

/** The same message as the POST carried it. */
export function sameSend(local: ChatMessageVM, server: ChatMessageVM): boolean {
  return (
    local.text === server.text &&
    shippedImage(local.imageUrl) === (server.imageUrl ?? null)
  );
}

export interface ClaimContext {
  /** When the row's POST fired, if it ever did. */
  postedAt: (m: ChatMessageVM) => number | undefined;
  clock: ServerClock;
  /** Local ids already taken in this batch — two identical sends pair with
   *  two server rows, never both with the first. */
  claimed: ReadonlySet<string>;
}

/** The viewer's local row that `server` (a row of the viewer's, created at
 *  server time `createdAtMs`) is the copy of, if any: same message, a send
 *  that actually went out, and a createdAt inside its window. Rows with a
 *  send state first (the likeliest owner), then plain rows; earliest first
 *  within each. */
export function findClaimableRow(
  rows: readonly ChatMessageVM[],
  server: ChatMessageVM,
  createdAtMs: number,
  ctx: ClaimContext
): ChatMessageVM | null {
  if (!Number.isFinite(createdAtMs)) return null;
  const fits = (m: ChatMessageVM) => {
    if (!isOwnSendRow(m) || ctx.claimed.has(m.id) || !sameSend(m, server)) {
      return false;
    }
    const anchor = sendAnchor(m, ctx.postedAt(m));
    if (anchor === null) return false;
    const [lo, hi] = serverCopyWindow(anchor, ctx.clock);
    return createdAtMs >= lo && createdAtMs <= hi;
  };
  return (
    rows.find((m) => m.status !== undefined && fits(m)) ?? rows.find(fits) ?? null
  );
}

/** Rows that replied to a local id now reply to its server id. */
export function relinkReplies(
  rows: ChatMessageVM[],
  renames: ReadonlyMap<string, string>
): ChatMessageVM[] {
  if (renames.size === 0) return rows;
  return rows.map((m) => {
    const to = m.replyToId ? renames.get(m.replyToId) : undefined;
    return to ? { ...m, replyToId: to } : m;
  });
}

const byTs = (a: ChatMessageVM, b: ChatMessageVM) => a.ts - b.ts;

/** A POST answered with its server row: whatever happened meanwhile, the
 *  feed ends with EXACTLY ONE row for it. The local row takes the server id
 *  in place; if a poll already shows the server row, the local row goes; if
 *  neither is shown (a poll claimed the local row for a different copy —
 *  a retry racing a late success), the server row is added, never hidden.
 *  `adoptTs`: the row takes the server's time (a send that waited in the
 *  queue was typed well before it went out). */
export function settleDelivered(
  rows: ChatMessageVM[],
  localId: string,
  server: ChatMessageVM,
  adoptTs: boolean
): ChatMessageVM[] {
  const next = relinkReplies(rows, new Map([[localId, server.id]]));
  const shown = next.find((m) => m.id === server.id);
  if (shown) {
    const rest = next.filter((m) => m.id !== localId);
    if (!adoptTs || shown.ts === server.ts) return rest;
    return rest
      .map((m) => (m.id === server.id ? { ...m, ts: server.ts } : m))
      .sort(byTs);
  }
  if (next.some((m) => m.id === localId)) {
    const renamed = next.map((m) =>
      m.id === localId
        ? {
            ...m,
            id: server.id,
            status: undefined,
            postedAt: undefined,
            ts: adoptTs ? server.ts : m.ts,
          }
        : m
    );
    return adoptTs ? renamed.sort(byTs) : renamed;
  }
  return [...next, server].sort(byTs);
}

/** A local row storage says became server row `serverId` elsewhere: it
 *  takes that id, or goes if the server row is already shown. */
export function foldAlias(
  rows: ChatMessageVM[],
  localId: string,
  serverId: string
): ChatMessageVM[] {
  const shown = rows.some((m) => m.id === serverId);
  const next = shown
    ? rows.filter((m) => m.id !== localId)
    : rows.map((m) =>
        m.id === localId
          ? { ...m, id: serverId, status: undefined, postedAt: undefined }
          : m
      );
  return relinkReplies(next, new Map([[localId, serverId]]));
}

/** What storage holds about sends, read once per pass. */
export interface StoredSendIndex {
  byId: ReadonlyMap<string, ChatMessageVM>;
  aliases: Readonly<Record<string, string>>;
  dropped: ReadonlySet<string>;
}
export function loadSendIndex(roomKey: string): StoredSendIndex {
  const state = loadRoomState(roomKey);
  return {
    byId: new Map(state.messages.map((m) => [m.id, m] as const)),
    aliases: state.aliases,
    dropped: new Set(state.dropped),
  };
}

export interface EarlierLoadContext {
  /** This mount's sends — its own pipeline answers for them. */
  own: ReadonlySet<string>;
  /** Sends another ChatRoom in this tab is still making (queued or on the
   *  wire) — never judged here. */
  live: ReadonlySet<string>;
  stored: StoredSendIndex;
  /** Server time from which this mount has read EVERY row: the first page's
   *  oldest row, or -Infinity when that page was the whole room. null =
   *  nothing read yet. */
  coveredFrom: number | null;
  /** Device time at which the latest successful read was issued — every row
   *  committed before then has been read. */
  readThrough: number | null;
  clock: ServerClock;
  now: number;
  /** The viewer's handle was known when the rows were merged — without it
   *  no server row reads as theirs, so none could have been claimed. */
  viewerKnown: boolean;
}

export interface EarlierLoadPlan {
  /** Let go elsewhere (dropRoomMessage) — gone here too. */
  drop: Set<string>;
  /** Became a server row elsewhere: local id -> server id. */
  aliases: Map<string, string>;
  /** Provably never landed → "Not sent" (and written through). */
  fail: Set<string>;
  /** Cannot be settled here → "Not confirmed" (memory only). */
  unknown: Set<string>;
  /** Device time to look again, when something may still change. */
  recheckAt: number | null;
}

/** Judge the viewer's send rows this mount did not make (an earlier page
 *  load's, or another instance's). A row is "Not sent" only when that is
 *  PROVABLE: it was never POSTed and nobody is holding it, or its POST went
 *  out, has had the horizon to commit, and this mount has read every row in
 *  its window without one claiming it. Anything else waits (still live, too
 *  young, reads lagging) or reads "Not confirmed". A plain row — a send
 *  from before send states existed — is judged by the same window, and is
 *  left alone when the window was not read. */
export function planEarlierLoadRows(
  rows: readonly ChatMessageVM[],
  ctx: EarlierLoadContext
): EarlierLoadPlan {
  const plan: EarlierLoadPlan = {
    drop: new Set(),
    aliases: new Map(),
    fail: new Set(),
    unknown: new Set(),
    recheckAt: null,
  };
  const recheck = (at: number) => {
    plan.recheckAt = plan.recheckAt === null ? at : Math.min(plan.recheckAt, at);
  };
  /** Has this mount read every row the send's copy could be? */
  const coverage = (anchor: number): "yes" | "later" | "no" => {
    if (!ctx.viewerKnown || ctx.coveredFrom === null) return "no";
    // Written as "not <=" so an unparsable page edge (NaN) reads as NOT read.
    if (!(ctx.coveredFrom <= serverCopyWindow(anchor, ctx.clock)[0])) return "no";
    return ctx.readThrough !== null && ctx.readThrough >= anchor + SEND_HORIZON_MS
      ? "yes"
      : "later";
  };
  for (const m of rows) {
    if (!isOwnSendRow(m)) continue;
    if (m.status !== undefined) {
      if (ctx.stored.dropped.has(m.id)) {
        plan.drop.add(m.id);
        continue;
      }
      const alias = ctx.stored.aliases[m.id];
      if (alias) {
        plan.aliases.set(m.id, alias);
        continue;
      }
    }
    if (ctx.own.has(m.id) || m.status === "failed") continue;
    if (m.status === undefined) {
      if (coverage(m.ts) === "yes") plan.fail.add(m.id);
      continue;
    }
    const stored = ctx.stored.byId.get(m.id);
    if (stored?.status === "failed") {
      plan.fail.add(m.id); // another instance's POST answered without a row
      continue;
    }
    if (ctx.live.has(m.id)) {
      recheck(ctx.now + LIVE_RECHECK_MS);
      continue;
    }
    const posted = m.postedAt ?? stored?.postedAt;
    if (posted === undefined) {
      // Only ever queued. A queue another tab still holds may yet send it,
      // so a young one waits; past the horizon it never went out.
      if (ctx.now - m.ts < SEND_HORIZON_MS) recheck(m.ts + SEND_HORIZON_MS);
      else plan.fail.add(m.id);
      continue;
    }
    if (ctx.now - posted < SEND_HORIZON_MS) {
      recheck(posted + SEND_HORIZON_MS);
      continue;
    }
    const seen = coverage(posted);
    if (seen === "yes") plan.fail.add(m.id);
    else if (seen === "later") recheck(ctx.now + LIVE_RECHECK_MS);
    else if (m.status !== "unknown") plan.unknown.add(m.id);
  }
  return plan;
}

export function applyEarlierLoadPlan(
  rows: ChatMessageVM[],
  plan: EarlierLoadPlan
): ChatMessageVM[] {
  if (
    plan.drop.size === 0 &&
    plan.aliases.size === 0 &&
    plan.fail.size === 0 &&
    plan.unknown.size === 0
  ) {
    return rows;
  }
  const shown = new Set(rows.map((m) => m.id));
  let changed = false;
  const next = rows.flatMap((m): ChatMessageVM[] => {
    if (plan.drop.has(m.id)) {
      changed = true;
      return [];
    }
    const alias = plan.aliases.get(m.id);
    if (alias !== undefined) {
      changed = true;
      if (shown.has(alias)) return [];
      shown.add(alias);
      return [{ ...m, id: alias, status: undefined, postedAt: undefined }];
    }
    if (plan.fail.has(m.id) && m.status !== "failed") {
      changed = true;
      return [{ ...m, status: "failed" }];
    }
    if (plan.unknown.has(m.id) && m.status === "pending") {
      changed = true;
      return [{ ...m, status: "unknown" }];
    }
    return [m];
  });
  return changed ? relinkReplies(next, plan.aliases) : rows;
}

/** The room answered that this session may not read it (ROOM_NO_ACCESS):
 *  nothing can be settled here, and storage is NOT touched (a later mount
 *  that can read the room settles these). An earlier page load's pending
 *  send reads "Not sent" when it was only ever queued, "Not confirmed" when
 *  its POST went out. This mount's own and another instance's live sends
 *  are left to their pipelines. */
export function markUnreachableRows(
  rows: ChatMessageVM[],
  own: ReadonlySet<string>,
  live: ReadonlySet<string>
): ChatMessageVM[] {
  let changed = false;
  const next = rows.map((m) => {
    if (
      m.status !== "pending" ||
      !isOwnSendRow(m) ||
      own.has(m.id) ||
      live.has(m.id)
    ) {
      return m;
    }
    changed = true;
    return {
      ...m,
      status: m.postedAt !== undefined ? ("unknown" as const) : ("failed" as const),
    };
  });
  return changed ? next : rows;
}
