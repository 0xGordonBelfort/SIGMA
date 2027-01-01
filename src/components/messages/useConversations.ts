"use client";

// The reader's conversations: the newest page, kept live, the older ones under it, and a search
// over every one of them. The desktop's list (ConversationList) and the phone's alerts page
// (alerts/phone/Messages) draw the same ones.

import { useCallback, useEffect, useRef, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import { useDemoMode } from "@/components/beta/DemoModeContext";
// Inbox fixtures for the viewer's demo switch — [] with it off, so every
// branch below behaves exactly as it does today in production.
import { demoConversations } from "@/lib/demoMessages";
// The read-state store the nav badge subtracts — the inbox's green dots and
// that badge MUST read the same thing, so they share this one.
import {
  markDemoConversationSeen,
  useSeenDemoConversations,
} from "@/components/messages/useUnreadMessages";
import type { UserBadge } from "@/components/org/BadgeIcon";
import { useKeepList, useListAsItWas } from "./phone/listPlace";

export interface ConvUser {
  id: string;
  username: string;
  displayName: string | null;
  avatarUrl: string | null;
  badges?: UserBadge[];
}
export interface Conversation {
  id: string;
  isGroup: boolean;
  title: string | null;
  others: ConvUser[];
  lastMessage: { body: string; createdAt: string; fromMe: boolean } | null;
  updatedAt: string;
  unread: boolean;
}

/** Display name for a thread: group title (or a "A, B +N" fallback), else the
 *  other person. */
export function convName(c: Conversation): string {
  if (c.isGroup) {
    if (c.title?.trim()) return c.title;
    const names = c.others.map((o) => o.displayName ?? o.username);
    if (names.length === 0) return "Group";
    return names.length <= 3
      ? names.join(", ")
      : `${names.slice(0, 2).join(", ")} +${names.length - 2}`;
  }
  const o = c.others[0];
  return o?.displayName ?? o?.username ?? "Unknown";
}

/**
 * Merge the fixture inbox into whatever the API returned, newest thread
 * first.
 *
 * `demoConversations(demo)` is [] with the viewer's demo switch off, so with
 * it off this is the identity function and the list renders exactly the
 * rows the API sent — including the genuine "No messages yet" empty state.
 * Real threads always win a tie: fixture ids are prefixed `demo-dm-` and
 * can never collide with a cuid.
 */
function withDemo(real: Conversation[], demo: boolean): Conversation[] {
  const fixtures = demoConversations(demo);
  if (fixtures.length === 0) return real;
  return [...real, ...fixtures].sort(
    (a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt)
  );
}

export function useConversations({ activeId, query }: { activeId?: string; query?: string }) {
  // Null but for a phone on its way back from a conversation: then the list is
  // there at once, as it was left, and is read again behind it.
  const was = useListAsItWas();
  const [convos, setConvos] = useState<Conversation[]>(was?.convos ?? []);
  const [loading, setLoading] = useState(was === null);
  const [loadError, setLoadError] = useState(false);
  const [viewerId, setViewerId] = useState<string | null>(null);
  // Keyset paging (GET /api/conversations?cursor=…). The first page is
  // re-read on every inbox tick; older pages stay loaded underneath it.
  const [nextCursor, setNextCursor] = useState<string | null>(was?.nextCursor ?? null);
  const [loadingMore, setLoadingMore] = useState(false);
  const pagedRef = useRef(was?.paged ?? false);
  useKeepList({ convos, nextCursor, paged: pagedRef.current });
  // Server-side search results — the local filter only sees loaded pages.
  const [searchHits, setSearchHits] = useState<Conversation[]>([]);
  const seenIds = useSeenDemoConversations();
  const demo = useDemoMode();
  // Read inside `load` (whose only dep is the page-pinned demo switch) so a
  // payload that was already in flight when the thread opened can't re-light
  // its dot.
  const activeIdRef = useRef(activeId);
  activeIdRef.current = activeId;

  const load = useCallback(
    () =>
      fetch("/api/conversations")
        // A 401 { error: "UNAUTHORIZED" } (api/conversations/route.ts:15-20)
        // parses perfectly well, leaving `d.conversations` undefined — which
        // landed a signed-out-mid-session user with unread DMs on the genuine
        // "No messages yet" empty state. Throw so the catch below owns every
        // non-OK response, exactly like the fetch failures it was written for.
        .then((r) => {
          if (!r.ok) throw new Error(String(r.status));
          return r.json();
        })
        .then((d) => {
          setLoadError(false);
          const first: Conversation[] = d.conversations ?? [];
          const firstIds = new Set(first.map((c) => c.id));
          setConvos((prev) => {
            // Keep any OLDER pages already loaded (paged in by "Load older")
            // beneath the refreshed first page.
            const older = pagedRef.current
              ? prev.filter((c) => !firstIds.has(c.id) && !c.id.startsWith("demo-dm-"))
              : [];
            return withDemo([...first, ...older], demo).map((c) =>
              c.id === activeIdRef.current ? { ...c, unread: false } : c
            );
          });
          if (!pagedRef.current) setNextCursor(d.nextCursor ?? null);
          if (d.viewerId) setViewerId(d.viewerId);
          setLoading(false);
        })
        // A failed inbox fetch used to land on the same empty state as a
        // genuinely empty inbox — "No messages yet" with no error and no
        // retry — so a user with unread DMs was told they had none.
        .catch(() => {
          // Demo mode still has an inbox to show when the API is
          // unreachable; with the switch off it keeps the error + retry
          // state.
          const fixtures = withDemo([], demo);
          if (fixtures.length > 0) {
            setConvos(fixtures);
            setLoadError(false);
          } else {
            setLoadError(true);
          }
          setLoading(false);
        }),
    [demo]
  );

  useEffect(() => {
    void load();
  }, [load]);

  async function loadOlder() {
    if (!nextCursor || loadingMore) return;
    setLoadingMore(true);
    try {
      const r = await fetch(`/api/conversations?cursor=${encodeURIComponent(nextCursor)}`);
      if (!r.ok) throw new Error(String(r.status));
      const d = (await r.json()) as {
        conversations?: Conversation[];
        nextCursor?: string | null;
      };
      pagedRef.current = true;
      setConvos((prev) => {
        const have = new Set(prev.map((c) => c.id));
        return [...prev, ...(d.conversations ?? []).filter((c) => !have.has(c.id))];
      });
      setNextCursor(d.nextCursor ?? null);
    } catch {
      // Leave the button in place — the user can tap it again.
    } finally {
      setLoadingMore(false);
    }
  }

  // Opening a thread reads it — clear its dot here too. This sidebar lives in
  // messages/layout.tsx, so it SURVIVES the client navigation to
  // /messages/[id]: the thread page advances lastReadAt server-side but
  // nothing told the list, and `load` only re-runs on mount or on the
  // inbox broadcast (new messages only), so the dot sat there stale.
  // Real threads are cleared optimistically — the next load() takes the
  // server's word again, so a NEW message still re-lights the dot. Fixture
  // threads have no server state at all, hence the seen store.
  useEffect(() => {
    if (!activeId) return;
    setConvos((cs) =>
      cs.map((c) => (c.id === activeId ? { ...c, unread: false } : c))
    );
    markDemoConversationSeen(activeId, demo);
  }, [activeId, demo]);

  // Realtime inbox: refresh when any of the viewer's threads gets a new
  // message. The send route broadcasts to inbox:{viewerId}, so the list
  // reorders + unread dots update live without a reload.
  useEffect(() => {
    if (!viewerId) return;
    const supabase = createClient();
    const channel = supabase
      .channel(`inbox:${viewerId}`)
      .on("broadcast", { event: "update" }, () => {
        void load();
      })
      .subscribe();
    return () => {
      void supabase.removeChannel(channel);
    };
  }, [viewerId, load]);

  const q = query?.trim().toLowerCase() ?? "";

  // Server-side search over EVERY thread, not just the loaded pages —
  // debounced; merged under the instant local matches below.
  useEffect(() => {
    if (!q) {
      setSearchHits([]);
      return;
    }
    let cancelled = false;
    const t = setTimeout(() => {
      fetch(`/api/conversations?q=${encodeURIComponent(q)}`)
        .then((r) => (r.ok ? r.json() : null))
        .then((d: { conversations?: Conversation[] } | null) => {
          if (!cancelled) setSearchHits(d?.conversations ?? []);
        })
        .catch(() => {
          // A failed search changes nothing: the local matches still list.
        });
    }, 250);
    return () => {
      cancelled = true;
      clearTimeout(t);
    };
  }, [q]);

  const localHits = q
    ? convos.filter((c) =>
        [convName(c), ...c.others.map((o) => `${o.displayName ?? ""} ${o.username}`)]
          .join(" ")
          .toLowerCase()
          .includes(q)
      )
    : convos;
  const localIds = new Set(localHits.map((c) => c.id));
  const visible = (q
    ? [...localHits, ...searchHits.filter((c) => !localIds.has(c.id))]
    : localHits
  ).map((c) =>
    // A fixture thread already read in this session — same store the nav
    // badge subtracts, so the dot and the badge always agree.
    c.unread && seenIds.has(c.id) ? { ...c, unread: false } : c
  );

  const retry = () => {
    setLoading(true);
    void load();
  };
  return { convos, visible, loading, loadError, retry, q, nextCursor, loadOlder, loadingMore };
}
