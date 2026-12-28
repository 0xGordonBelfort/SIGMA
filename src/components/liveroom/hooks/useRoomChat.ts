"use client";

// useRoomChat — live chat messages for the room.
//
// ⚠️ THIS WAS A SKELETON THAT THREW UNTIL 2026-08-16, and nothing imported it.
// The shipped v2 room used liveChatStore directly, which is an in-memory
// array: a message you sent appeared in YOUR drawer and reached nobody. It
// was never persisted, never broadcast, and gone on reload. In a live-social
// product, the room's chat was a private notepad.
//
// WRAPS the existing v1 plumbing rather than inventing a second one:
//   • GET  /api/streams/[id]/chat — history (auth + room-access gates live
//     server-side; this hook never invents messages).
//   • POST /api/streams/[id]/chat — send (rate limits + the @Max mention
//     pipeline are the route's business, not ours).
//   • supabase broadcast, channel `chat:${id}`, event `message` — the SAME
//     channel v1's ChatPanel and MobileLiveLayout subscribe to, so v1 and v2
//     rooms interoperate during the switchover.
//
// ⚠️ THE CHANNEL IS `chat:${id}`, NOT `stream:${id}:chat`. Most of this app's
// room channels use the `stream:${id}:*` shape (hosts, requests, reactions,
// copilot, moderation), so chat is the odd one out and the plausible-looking
// name is the wrong one — subscribing to it yields a silent dead channel.
//
// Max/co-pilot messages arrive through the same feed (isSystemAI on the
// sender); rendering differences are the chat row's concern, not ours.

import { useCallback, useEffect, useRef, useState } from "react";
import { createClient as createSupabaseClient } from "@/lib/supabase/client";
import type { UserBadge } from "@/components/org/BadgeIcon";
import {
  dropLiveChat,
  reconcileLiveChat,
  seedLiveChat,
  sendLiveChat,
  setLiveChatRealRoom,
  upsertLiveChat,
  type LiveChatMsg,
} from "../chat/liveChatStore";

/** The wire shape shared by GET, POST and the broadcast payload — the chat
 *  route uses one `include` for all three, so this is one type, not three. */
interface WireMessage {
  id?: string;
  body?: string;
  createdAt?: string;
  userId?: string;
  user?: {
    id?: string;
    username?: string;
    displayName?: string | null;
    avatarUrl?: string | null;
    isSystemAI?: boolean;
  } | null;
}

export interface RoomChat {
  /** True while history loads — surfaces render a skeleton, never mocks. */
  loading: boolean;
  error: string | null;
  /** Optimistically append, POST, then reconcile. Resolves when settled. */
  send: (body: string) => Promise<void>;
}

/** A server row → the store's message shape. Returns null for a row we can't
 *  attribute: a message with no author would render as an anonymous ghost,
 *  which is worse than dropping it. */
function toStoreMsg(m: WireMessage): LiveChatMsg | null {
  const username = m.user?.username;
  if (!m.id || !m.body || !username) return null;
  return {
    id: m.id,
    username,
    body: m.body,
    avatarUrl: m.user?.avatarUrl ?? null,
    // The chat route's PUBLIC_USER-style select carries no badges, and this
    // hook does not fabricate them — a row simply renders without.
    badges: undefined as UserBadge[] | undefined,
    at: m.createdAt ? Date.parse(m.createdAt) || undefined : undefined,
  };
}

export function useRoomChat(
  streamId: string | null,
  opts?: {
    /** The signed-in viewer, for the optimistic row's author. */
    viewer?: { username: string; avatarUrl?: string | null } | null;
    /** False in demo/preview spaces — the hook stays completely inert. */
    enabled?: boolean;
    /** Every message that was refused, with the words `error` has. The phone's
     *  room says them by itself (phone/real/RealRoom): two refusals in a row
     *  are two. */
    onRefused?: (words: string) => void;
  }
): RoomChat {
  const enabled = (opts?.enabled ?? true) && !!streamId;
  const viewer = opts?.viewer ?? null;
  const onRefusedRef = useRef(opts?.onRefused);
  onRefusedRef.current = opts?.onRefused;

  const [loading, setLoading] = useState(enabled);
  const [error, setError] = useState<string | null>(null);

  // Mirrors `enabled` for the send path, which runs outside React's render
  // and must not close over a stale value.
  const enabledRef = useRef(enabled);
  enabledRef.current = enabled;

  /* ── BIND ────────────────────────────────────────────────────────────────
     Tell the store this room is server-backed BEFORE anything else. That
     stops the fabricated SEED conversation and the 2.4s ambient invention
     from mixing into a real room's log — which matters right now, because
     NEXT_PUBLIC_DEMO_MODE=1 is set on beta. */
  // ⚠️ `streamId` IS A DEPENDENCY, not decoration. resetLiveChatForRoom sets
  // `realRoom` back to false on every room change (it is per-room state), and
  // that effect runs BEFORE this one. Keyed on `enabled` alone, switching from
  // one real room straight to another would clear the flag and never
  // re-assert it — leaving a live room back in demo-furniture mode, seeding a
  // fabricated conversation into real people's chat.
  useEffect(() => {
    if (!enabled) return;
    setLiveChatRealRoom(true);
    return () => setLiveChatRealRoom(false);
  }, [enabled, streamId]);

  /* ── HISTORY ─────────────────────────────────────────────────────────── */
  useEffect(() => {
    if (!enabled || !streamId) {
      setLoading(false);
      return;
    }
    let cancelled = false;
    setLoading(true);
    setError(null);

    (async () => {
      try {
        const res = await fetch(`/api/streams/${streamId}/chat`);
        if (!res.ok) {
          // 403 here is a real answer, not a bug: a private / token-gated /
          // subscriber-only room withholds its transcript from someone who
          // would be refused the join. Say nothing rather than claim failure.
          if (!cancelled) setError(res.status === 403 ? null : "chat_unavailable");
          return;
        }
        const json = await res.json();
        if (cancelled) return;
        const rows: WireMessage[] = Array.isArray(json?.messages)
          ? json.messages
          : [];
        seedLiveChat(rows.map(toStoreMsg).filter((m): m is LiveChatMsg => !!m));
      } catch {
        if (!cancelled) setError("chat_unavailable");
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [enabled, streamId]);

  /* ── LIVE ────────────────────────────────────────────────────────────────
     Subscribed independently of the history fetch, and deliberately not
     awaiting it: a message that lands mid-fetch is upserted, and the seed
     that follows would drop it — so the seed runs first in practice and the
     dedupe in upsertLiveChat covers the overlap either way. */
  useEffect(() => {
    if (!enabled || !streamId) return;
    const supabase = createSupabaseClient();
    const channel = supabase
      .channel(`chat:${streamId}`)
      // ── THE BROADCAST IS A SIGNAL, NOT THE MESSAGE ──
      // This channel is default-public, so rendering its payload meant anyone
      // with the bundled anon key could inject a chat line under ANY handle —
      // the creator's, or as Max AI with isSystemAI:true — into a room they
      // had no access to, persisted nowhere and therefore absent from the
      // moderator transcript. The server now sends only {messageId}, and the
      // canonical rows come from the checkStreamAccess-gated GET.
      .on("broadcast", { event: "message" }, () => {
        void (async () => {
          try {
            const res = await fetch(`/api/streams/${streamId}/chat`);
            if (!res.ok) return;
            const json = await res.json();
            const rows: WireMessage[] = Array.isArray(json?.messages)
              ? json.messages
              : [];
            // upsertLiveChat dedupes by id, so re-reading the window is safe
            // and keeps our own optimistic sends reconciled.
            for (const r of rows) {
              const m = toStoreMsg(r);
              if (m) upsertLiveChat(m);
            }
          } catch {
            /* a failed refetch just means this tick shows nothing new */
          }
        })();
      })
      .subscribe();
    return () => {
      void supabase.removeChannel(channel);
    };
  }, [enabled, streamId]);

  /* ── SEND ────────────────────────────────────────────────────────────────
     Optimistic first so the drawer feels instant, then reconciled against the
     server's row. A failure REMOVES the optimistic message rather than
     leaving it on screen: a message that sits in your own log having reached
     nobody is precisely the bug this hook exists to fix, and re-creating it
     per-message would be worse for being invisible. */
  const send = useCallback(
    async (raw: string) => {
      const body = raw.trim();
      if (!body) return;

      if (!enabledRef.current || !streamId) {
        // Demo/preview space — local append only, exactly as before.
        sendLiveChat({
          username: viewer?.username ?? "you",
          body,
          avatarUrl: viewer?.avatarUrl ?? null,
        });
        return;
      }

      const tempId = sendLiveChat({
        username: viewer?.username ?? "you",
        body,
        avatarUrl: viewer?.avatarUrl ?? null,
        at: Date.now(),
      });

      try {
        const res = await fetch(`/api/streams/${streamId}/chat`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ body }),
        });
        if (!res.ok) {
          dropLiveChat(tempId);
          const refusal =
            res.status === 429
              ? "You're sending messages too quickly."
              : res.status === 401
                ? "Sign in to chat."
                : "That message didn't send.";
          setError(refusal);
          onRefusedRef.current?.(refusal);
          return;
        }
        const json = await res.json().catch(() => null);
        const real = toStoreMsg((json?.message ?? {}) as WireMessage);
        if (real) reconcileLiveChat(tempId, real);
        setError(null);
      } catch {
        dropLiveChat(tempId);
        const refusal = "That message didn't send.";
        setError(refusal);
        onRefusedRef.current?.(refusal);
      }
    },
    [streamId, viewer?.username, viewer?.avatarUrl]
  );

  return { loading, error, send };
}
