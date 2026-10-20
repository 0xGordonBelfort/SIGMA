// Room-chat server sync — the client half of /api/rooms/[roomKey]/messages
// (founder vision 2026-08-27: real chat backend). Transport is the DM
// pattern: one full fetch on mount, incremental polls after, POST to send,
// PATCH for admin moderation. Every helper returns null/false instead of
// throwing: a room the server doesn't back (demo cohort frats, fixture
// mints → 404) simply stays on the local demo layer, which is the platform's
// honest split.
//
// A 429 (the GET limiter, 40/min per USER across every open room), a 5xx or
// a transport error is NOT that answer — it says nothing about whether the
// room has a backend. fetchRoomMessages returns ROOM_FETCH_RETRY for those,
// because collapsing them into `null` made one throttled mount fetch look
// exactly like a demo room and pinned the whole mount to the local layer.
//
// 401 / 403 (and a 409 that is not CHAT_DISABLED) are not "no backend"
// either: the room exists and THIS session may not read it (signed out, a
// lapsed cookie, MEMBERS_ONLY, GATE_NOT_MET). The route asks existence first
// for a signed-out read, so a room with no entity is a 404 to everyone.
// fetchRoomMessagesDetailed says so (ROOM_NO_ACCESS) for ChatRoom's send
// model, which must never turn a send into a plain, delivered-looking row on
// that answer. fetchRoomMessages keeps the coarse contract (null) for every
// other reader.

import type { ChatMessageVM } from "./store";

export interface ServerRoomMessage {
  id: string;
  body: string;
  imageUrl: string | null;
  deleted: boolean;
  replyToId: string | null;
  pinnedAt: string | null;
  createdAt: string;
  /** `id` is the sender's user id — optional so a response from before the
   *  field shipped still parses (its rows then simply offer no Send DM). */
  sender: {
    id?: string;
    handle: string;
    displayName: string;
    avatarUrl: string | null;
  };
}

export interface RoomFetchResult {
  admin: boolean;
  messages: ServerRoomMessage[];
  /** Server clock minus this device's clock (ms), read from the response's
   *  Date header — what lets the send model compare when a POST began with a
   *  server row's createdAt without trusting the device clock. Absent when
   *  the header is missing or the round trip was too slow for the reading to
   *  mean anything. */
  serverClockOffsetMs?: number;
}

/** A read that failed for a reason that says NOTHING about whether the room
 *  has a server backend: the shared GET limiter (429), a server fault (5xx),
 *  or a transport error. Distinct from `null`, which means "no backend here"
 *  (401/403/404) and is a permanent answer for this mount. Callers must retry
 *  on this rather than drop the room onto the local demo layer. */
export const ROOM_FETCH_RETRY = "retry" as const;

/** The room's community EXISTS but its creator launched without a chat
 *  (the rooms API's 409 CHAT_DISABLED — founder 2026-10-17: the backend chat
 *  is an opt-out toggle). A permanent answer like `null`, and NOT the same
 *  answer: `null` sends the room to its local demo layer, where a viewer
 *  would read seeded filler and type into a room nobody else can see — the
 *  exact silent failure the p-<mint> split was made to end. Callers must say
 *  the chat is off instead. */
export const ROOM_CHAT_DISABLED = "chat-disabled" as const;

/** The session may not read this room: 401 (signed out, or the cookie
 *  lapsed), 403 (MEMBERS_ONLY, GATE_NOT_MET), or a 409 other than
 *  CHAT_DISABLED. The room may well have a backend — this answer says
 *  nothing about that, so a send made here has FAILED (it cannot go), and is
 *  never absorbed as a plain local-layer row the way a real "no backend"
 *  (null) absorbs it. Only fetchRoomMessagesDetailed returns it. */
export const ROOM_NO_ACCESS = "no-access" as const;

export type RoomFetchOutcome =
  | RoomFetchResult
  | null
  | typeof ROOM_FETCH_RETRY
  | typeof ROOM_CHAT_DISABLED;

/** RoomFetchOutcome with 401 / 403 told apart from "no backend". */
export type RoomFetchDetail = RoomFetchOutcome | typeof ROOM_NO_ACCESS;

/** The coarse outcome: 401 / 403 read as `null` (this mount stays off the
 *  server), as they always have. */
export async function fetchRoomMessages(
  roomKey: string,
  after?: string | null
): Promise<RoomFetchOutcome> {
  const out = await fetchRoomMessagesDetailed(roomKey, after);
  return out === ROOM_NO_ACCESS ? null : out;
}

export async function fetchRoomMessagesDetailed(
  roomKey: string,
  after?: string | null
): Promise<RoomFetchDetail> {
  try {
    const qs = after ? `?after=${encodeURIComponent(after)}` : "";
    const sentAt = Date.now();
    const res = await fetch(
      `/api/rooms/${encodeURIComponent(roomKey)}/messages${qs}`,
      { cache: "no-store" }
    );
    const answeredAt = Date.now();
    // requireUser runs BEFORE the limiter in the route, so a 429 here is only
    // ever a signed-in user who has too many rooms open — a verdict about the
    // rate, never about this room.
    if (res.status === 429 || res.status >= 500) return ROOM_FETCH_RETRY;
    if (res.status === 409) {
      // Only the named code is "chat off". Any other conflict is a room that
      // exists and refused this session — no access, never "no backend"
      // (fetchRoomMessages still reads it as null, its old meaning).
      const body = (await res.json().catch(() => null)) as { error?: unknown } | null;
      return body?.error === "CHAT_DISABLED" ? ROOM_CHAT_DISABLED : ROOM_NO_ACCESS;
    }
    if (res.status === 401 || res.status === 403) return ROOM_NO_ACCESS;
    if (!res.ok) return null;
    const data = (await res.json()) as {
      ok?: boolean;
      admin?: boolean;
      messages?: ServerRoomMessage[];
    };
    if (!data.ok || !Array.isArray(data.messages)) return null;
    return {
      admin: data.admin === true,
      messages: data.messages,
      serverClockOffsetMs: clockOffsetFrom(res, sentAt, answeredAt),
    };
  } catch {
    // Transport failure (offline, aborted navigation, JSON parse) — same
    // class as a 5xx, and just as wrong to read as "this room is a demo room".
    return ROOM_FETCH_RETRY;
  }
}

/** Server minus device clock from the Date header. The header is whole
 *  seconds (+500 ms centres the truncation) stamped somewhere inside the
 *  round trip, so the reading is good to about half the round trip; one
 *  slower than 5 s is discarded rather than trusted. */
function clockOffsetFrom(
  res: Response,
  sentAt: number,
  answeredAt: number
): number | undefined {
  const date = Date.parse(res.headers?.get?.("date") ?? "");
  if (!Number.isFinite(date) || answeredAt - sentAt > 5_000) return undefined;
  return date + 500 - (sentAt + answeredAt) / 2;
}

/** A POST that has not answered by now has no usable answer: the write may
 *  still commit, so the send reads "Not confirmed" (see RoomSendOutcome).
 *  ChatRoom sends one at a time, so this also bounds how long the next send
 *  waits behind a hung request. */
const SEND_TIMEOUT_MS = 30_000;

/** What a send's POST answered — the three cases the room must tell apart.
 *  "sent": the server's row. "refused": a refusal the server STATED (a 4xx,
 *  the 429 limiter included, with its JSON error) — nothing was written.
 *  "no-answer": nothing usable came back (a timeout, a 5xx, a dropped
 *  connection, a body that does not read) — the write may have landed. */
export type RoomSendOutcome =
  | { kind: "sent"; message: ServerRoomMessage }
  | { kind: "refused"; status: number; error: string }
  | { kind: "no-answer" };

const NO_ANSWER: RoomSendOutcome = { kind: "no-answer" };

export async function sendRoomMessage(
  roomKey: string,
  input: { body: string; imageUrl?: string | null; replyToId?: string | null }
): Promise<RoomSendOutcome> {
  const abort =
    typeof AbortController !== "undefined" ? new AbortController() : null;
  const timer = abort ? setTimeout(() => abort.abort(), SEND_TIMEOUT_MS) : null;
  try {
    const res = await fetch(
      `/api/rooms/${encodeURIComponent(roomKey)}/messages`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(input),
        signal: abort?.signal,
      }
    );
    const data = (await res.json().catch(() => null)) as {
      ok?: unknown;
      message?: ServerRoomMessage;
      error?: unknown;
    } | null;
    if (res.ok) {
      const m = data?.ok === true ? data.message : undefined;
      return m && typeof m.id === "string" && typeof m.createdAt === "string"
        ? { kind: "sent", message: m }
        : NO_ANSWER;
    }
    if (res.status >= 400 && res.status < 500 && typeof data?.error === "string") {
      return { kind: "refused", status: res.status, error: data.error };
    }
    return NO_ANSWER;
  } catch {
    return NO_ANSWER;
  } finally {
    if (timer) clearTimeout(timer);
  }
}

export async function moderateRoomMessage(
  roomKey: string,
  messageId: string,
  action: "pin" | "unpin" | "delete"
): Promise<boolean> {
  try {
    const res = await fetch(
      `/api/rooms/${encodeURIComponent(roomKey)}/messages`,
      {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action, messageId }),
      }
    );
    if (!res.ok) return false;
    const data = (await res.json()) as { ok?: boolean };
    return data.ok === true;
  } catch {
    return false;
  }
}

/** Server ids are cuids; seeded/local/system ids carry their prefixes.
 *  Moderation PATCHes only make sense for rows the server owns. */
export function isServerMessageId(id: string): boolean {
  return (
    !id.startsWith("seed-") && !id.startsWith("local-") && !id.startsWith("sys-")
  );
}

/** Map a wire message into the room VM. `mine` keys off the viewer's
 *  handle so the viewer's own rows read right-aligned on every device —
 *  the one thing localStorage could never give the room. */
export function vmFromServerMessage(
  m: ServerRoomMessage,
  viewerHandle: string | null | undefined
): ChatMessageVM {
  return {
    id: m.id,
    userId: m.sender.id,
    handle: m.sender.handle,
    displayName: m.sender.displayName,
    avatarUrl: m.sender.avatarUrl,
    text: m.body,
    imageUrl: m.imageUrl,
    ts: Date.parse(m.createdAt) || Date.now(),
    pinned: m.pinnedAt != null,
    mine:
      !!viewerHandle &&
      m.sender.handle.toLowerCase() === viewerHandle.toLowerCase(),
    replyTo: null, // resolved by the merger, which holds the id → message map
  };
}
