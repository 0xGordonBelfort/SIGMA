// Room-chat server sync — the client half of /api/rooms/[roomKey]/messages
// (founder vision 2026-08-27: real chat backend). Transport is the DM
// pattern: one full fetch on mount, incremental polls after, POST to send,
// PATCH for admin moderation. Every helper returns null/false instead of
// throwing: a room the server doesn't back (demo cohort frats, fixture
// mints, signed-out benches → 401/403/404) simply stays on the local demo
// layer, which is the platform's honest split.

import type { ChatMessageVM } from "./store";

export interface ServerRoomMessage {
  id: string;
  body: string;
  imageUrl: string | null;
  deleted: boolean;
  replyToId: string | null;
  pinnedAt: string | null;
  createdAt: string;
  sender: { handle: string; displayName: string; avatarUrl: string | null };
}

export interface RoomFetchResult {
  admin: boolean;
  messages: ServerRoomMessage[];
}

export async function fetchRoomMessages(
  roomKey: string,
  after?: string | null
): Promise<RoomFetchResult | null> {
  try {
    const qs = after ? `?after=${encodeURIComponent(after)}` : "";
    const res = await fetch(
      `/api/rooms/${encodeURIComponent(roomKey)}/messages${qs}`,
      { cache: "no-store" }
    );
    if (!res.ok) return null;
    const data = (await res.json()) as {
      ok?: boolean;
      admin?: boolean;
      messages?: ServerRoomMessage[];
    };
    if (!data.ok || !Array.isArray(data.messages)) return null;
    return { admin: data.admin === true, messages: data.messages };
  } catch {
    return null;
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
