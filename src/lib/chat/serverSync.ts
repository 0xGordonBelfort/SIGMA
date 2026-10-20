// Room-chat server sync — the client half of /api/rooms/[roomKey]/messages
// (founder vision 2026-08-27: real chat backend). Transport is the DM
// pattern: one full fetch on mount, incremental polls after, POST to send,
// PATCH for admin moderation. Every helper returns null/false instead of
// throwing: a room the server doesn't back (demo cohort frats, fixture
// mints, signed-out benches → 401/403/404) simply stays on the local demo
// layer, which is the platform's honest split.
//
// A 429 (the GET limiter, 40/min per USER across every open room), a 5xx or
// a transport error is NOT that answer — it says nothing about whether the
// room has a backend. fetchRoomMessages returns ROOM_FETCH_RETRY for those,
// because collapsing them into `null` made one throttled mount fetch look
// exactly like a demo room and pinned the whole mount to the local layer.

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

export type RoomFetchOutcome =
  | RoomFetchResult
  | null
  | typeof ROOM_FETCH_RETRY
  | typeof ROOM_CHAT_DISABLED;

export async function fetchRoomMessages(
  roomKey: string,
  after?: string | null
): Promise<RoomFetchOutcome> {
  try {
    const qs = after ? `?after=${encodeURIComponent(after)}` : "";
    const res = await fetch(
      `/api/rooms/${encodeURIComponent(roomKey)}/messages${qs}`,
      { cache: "no-store" }
    );
    // requireUser runs BEFORE the limiter in the route, so a 429 here is only
    // ever a signed-in user who has too many rooms open — a verdict about the
    // rate, never about this room.
    if (res.status === 429 || res.status >= 500) return ROOM_FETCH_RETRY;
    if (res.status === 409) {
      // Only the named code is "chat off"; any other conflict keeps the old
      // meaning (no backend for this mount).
      const body = (await res.json().catch(() => null)) as { error?: unknown } | null;
      return body?.error === "CHAT_DISABLED" ? ROOM_CHAT_DISABLED : null;
    }
    if (!res.ok) return null;
    const data = (await res.json()) as {
      ok?: boolean;
      admin?: boolean;
      messages?: ServerRoomMessage[];
    };
    if (!data.ok || !Array.isArray(data.messages)) return null;
    return { admin: data.admin === true, messages: data.messages };
  } catch {
    // Transport failure (offline, aborted navigation, JSON parse) — same
    // class as a 5xx, and just as wrong to read as "this room is a demo room".
    return ROOM_FETCH_RETRY;
  }
}

export async function sendRoomMessage(
  roomKey: string,
  input: { body: string; imageUrl?: string | null; replyToId?: string | null }
): Promise<ServerRoomMessage | null> {
  try {
    const res = await fetch(
      `/api/rooms/${encodeURIComponent(roomKey)}/messages`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(input),
      }
    );
    if (!res.ok) return null;
    const data = (await res.json()) as {
      ok?: boolean;
      message?: ServerRoomMessage;
    };
    return data.ok && data.message ? data.message : null;
  } catch {
    return null;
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
