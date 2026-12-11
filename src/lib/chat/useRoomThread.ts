"use client";

// useRoomThread — a lean, server-backed thread for the compact chat bodies
// that are not ChatRoom: the market / token "Live Chat" (LiveChatBody) and
// the token modal's "Fast Chat" (D10, founder 2026-12-11: "wire everything
// now").
//
// Those composers appended the viewer's message to local state and nothing
// else (sweep-dead-clicks-06): it showed on the sender's screen only and was
// gone on reload. They now read and write the SAME rooms the rest of the app
// uses — /api/rooms/[roomKey]/messages, the backend behind ChatRoom (the
// dock ticket's market chat, /c/[mint]) — so a message sent here is the
// message everyone else in that room sees:
//   • m-<marketId>  a prediction market's comments (open to signed-in users)
//   • c-<mint>      a token's community chat (gated, members post)
//   • p-<mint>      a pre-sale's comments
// One read on mount, an incremental poll every 6 s while the tab is visible
// (ChatRoom's cadence; the GET limiter is per user across rooms), and a POST
// per send carrying an idempotency key, so a retried send never lands twice.
// A send the server refuses is refused here too, with its reason — never
// shown as delivered.

import { useCallback, useEffect, useRef, useState } from "react";
import {
  ROOM_BANNED,
  ROOM_CHAT_DISABLED,
  ROOM_FETCH_RETRY,
  ROOM_GATE_NOT_MET,
  ROOM_MEMBERS_ONLY,
  ROOM_NO_ACCESS,
  fetchRoomMessagesDetailed,
  newClientId,
  sendRoomMessage,
  type ServerRoomMessage,
} from "@/lib/chat/serverSync";

export type RoomThreadStatus =
  | "loading"
  | "ready"
  /** The room has no backend (404): nothing can be sent into it. */
  | "unavailable"
  /** Signed out, gated, banned, members-only or chat off — `blocked` says
   *  which, in words. */
  | "blocked";

const POLL_MS = 6000;

/** The words for a room refusal, read or write. */
export function roomRefusalMessage(code: string | null, status?: number): string {
  switch (code) {
    case "JOIN_REQUIRED":
      return "Join this community to chat.";
    case "GATE_NOT_MET":
      return "Hold this token to join its chat.";
    case "BANNED":
      return "You've been banned from this chat.";
    case "CHAT_DISABLED":
      return "The creator launched this token without a chat.";
    case "MEMBERS_ONLY":
      return "This chat is for members.";
    case "NOT_FOUND":
      return "This chat isn't available.";
  }
  if (status === 401) return "Sign in to chat.";
  if (status === 429) return "Slow down — try again in a moment.";
  return "Couldn't send — try again.";
}

let viewerLookup: Promise<string | null> | null = null;
/** The signed-in viewer's username (lowercase), once per page. */
function loadViewer(): Promise<string | null> {
  if (!viewerLookup) {
    viewerLookup = fetch("/api/me", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((d: { user?: { username?: unknown } } | null) => {
        const u = d?.user?.username;
        return typeof u === "string" ? u.toLowerCase() : null;
      })
      .catch(() => null);
  }
  return viewerLookup;
}

export function useRoomThread(roomKey: string | null): {
  status: RoomThreadStatus;
  /** Why the room cannot be posted in, when status is "blocked". */
  blocked: string | null;
  /** The room's rows, oldest first (moderation notices and deleted rows
   *  left out — a compact body has no system-line grammar). */
  rows: ServerRoomMessage[];
  /** The viewer's username, lowercase, for "is this mine". */
  viewer: string | null;
  sending: boolean;
  send: (
    body: string,
    replyToId?: string | null
  ) => Promise<{ ok: true } | { ok: false; message: string }>;
} {
  const [rows, setRows] = useState<ServerRoomMessage[]>([]);
  const [status, setStatus] = useState<RoomThreadStatus>("loading");
  const [blocked, setBlocked] = useState<string | null>(null);
  const [viewer, setViewer] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const cursorRef = useRef<string | null>(null);
  // One idempotency key per typed message: a retry after "not confirmed"
  // re-sends the same key, so the server answers the row it already wrote.
  const pendingKey = useRef<{ body: string; clientId: string } | null>(null);

  useEffect(() => {
    void loadViewer().then(setViewer);
  }, []);

  const mergeRows = useCallback((incoming: ServerRoomMessage[]) => {
    const fresh = incoming.filter((m) => !m.deleted && !m.kind);
    if (incoming.length > 0) cursorRef.current = incoming[incoming.length - 1].id;
    if (fresh.length === 0) return;
    setRows((prev) => {
      const seen = new Set(prev.map((m) => m.id));
      const add = fresh.filter((m) => !seen.has(m.id));
      return add.length ? [...prev, ...add] : prev;
    });
  }, []);

  useEffect(() => {
    setRows([]);
    setStatus("loading");
    setBlocked(null);
    cursorRef.current = null;
    pendingKey.current = null;
    if (!roomKey) {
      setStatus("unavailable");
      return;
    }
    let stop = false;
    let timer: ReturnType<typeof setInterval> | null = null;
    const read = async (first: boolean) => {
      const page = await fetchRoomMessagesDetailed(roomKey, first ? null : cursorRef.current);
      if (stop) return;
      if (page === ROOM_FETCH_RETRY) return; // throttled / server fault — the next tick retries
      if (page === null) {
        setStatus("unavailable");
        if (timer) clearInterval(timer);
        timer = null;
        return;
      }
      if (typeof page === "string") {
        const code =
          page === ROOM_CHAT_DISABLED
            ? "CHAT_DISABLED"
            : page === ROOM_BANNED
              ? "BANNED"
              : page === ROOM_MEMBERS_ONLY
                ? "MEMBERS_ONLY"
                : page === ROOM_GATE_NOT_MET
                  ? "GATE_NOT_MET"
                  : null;
        setStatus("blocked");
        setBlocked(roomRefusalMessage(code, page === ROOM_NO_ACCESS ? 401 : undefined));
        if (timer) clearInterval(timer);
        timer = null;
        return;
      }
      mergeRows(page.messages);
      setStatus("ready");
    };
    void read(true);
    timer = setInterval(() => {
      if (typeof document !== "undefined" && document.hidden) return;
      void read(false);
    }, POLL_MS);
    return () => {
      stop = true;
      if (timer) clearInterval(timer);
    };
  }, [roomKey, mergeRows]);

  const send = useCallback(
    async (
      body: string,
      replyToId?: string | null
    ): Promise<{ ok: true } | { ok: false; message: string }> => {
      const text = body.trim();
      if (!text) return { ok: false, message: "Type a message first." };
      if (!roomKey || status === "unavailable") {
        return { ok: false, message: roomRefusalMessage("NOT_FOUND") };
      }
      if (pendingKey.current?.body !== text) {
        pendingKey.current = { body: text, clientId: newClientId() };
      }
      setSending(true);
      try {
        const out = await sendRoomMessage(roomKey, {
          body: text,
          replyToId: replyToId ?? null,
          clientId: pendingKey.current.clientId,
        });
        if (out.kind === "sent") {
          pendingKey.current = null;
          mergeRows([out.message]);
          return { ok: true };
        }
        if (out.kind === "refused") {
          pendingKey.current = null;
          return { ok: false, message: roomRefusalMessage(out.error, out.status) };
        }
        // The write may have landed: keep the key, so sending the same text
        // again is answered with the row it wrote, never a second one.
        return {
          ok: false,
          message: "Not confirmed — your message may still post. Send again to retry.",
        };
      } finally {
        setSending(false);
      }
    },
    [roomKey, status, mergeRows]
  );

  return { status, blocked, rows, viewer, sending, send };
}

/** The room a TOKEN's chat lives in — the dock ticket's rule
 *  (DockSemiExpanded chatRoomKey): the launch's community room, c-<mint>;
 *  a pre-sale's open comments room, p-<mint>. One room per token, so every
 *  surface that shows a token's chat shows the same thread. */
export function tokenChatRoomKey(mint: string, presale = false): string {
  return presale ? `p-${mint}` : `c-${mint}`;
}
