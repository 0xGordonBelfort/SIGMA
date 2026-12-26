"use client";

import Link from "next/link";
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
import { Avatar } from "@/components/ui/Avatar";
import { BadgeRow, UserBadge } from "@/components/org/BadgeIcon";
import { formatRelative, cn } from "@/lib/utils";
import { MessageCircle } from "lucide-react";
import { EmptyMark } from "@/components/ui/EmptyList";

interface ConvUser {
  id: string;
  username: string;
  displayName: string | null;
  avatarUrl: string | null;
  badges?: UserBadge[];
}
interface Conversation {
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
function convName(c: Conversation): string {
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

export function ConversationList({
  activeId,
  query,
}: {
  activeId?: string;
  query?: string;
}) {
  const [convos, setConvos] = useState<Conversation[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(false);
  const [viewerId, setViewerId] = useState<string | null>(null);
  // Keyset paging (GET /api/conversations?cursor=…). The first page is
  // re-read on every inbox tick; older pages stay loaded underneath it.
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const pagedRef = useRef(false);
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

  if (loading) {
    return (
      <div className="py-1">
        {Array.from({ length: 7 }).map((_, i) => (
          <div key={i} className="flex items-center gap-3 px-3 py-2.5">
            <div className="h-[46px] w-[46px] shrink-0 rounded-full bg-ink-800 animate-pulse" />
            <div className="min-w-0 flex-1 space-y-2">
              <div className="h-3.5 w-2/5 rounded-full bg-ink-800 animate-pulse" />
              <div className="h-3 w-4/5 rounded-full bg-ink-800 animate-pulse" />
            </div>
          </div>
        ))}
      </div>
    );
  }

  if (q && visible.length === 0) {
    return (
      <div className="px-6 py-10 text-center text-[13px] text-ink-500">
        No conversations match “{query}”.
      </div>
    );
  }

  // Distinguish "your inbox is empty" from "we couldn't load your inbox".
  if (loadError && convos.length === 0) {
    return (
      <div className="px-6 py-16 text-center">
        <p className="mb-1 font-bold text-white">Couldn&apos;t load messages</p>
        <p className="mb-4 text-sm text-ink-400">
          Something went wrong reaching your inbox.
        </p>
        <button
          type="button"
          onClick={() => {
            setLoading(true);
            void load();
          }}
          className="rounded-xl border border-ink-600 px-4 py-2 text-sm font-bold text-white transition hover:bg-white/5"
        >
          Try again
        </button>
      </div>
    );
  }

  if (convos.length === 0) {
    return (
      <div className="px-6 py-16 text-center">
        <EmptyMark className="mb-6 lg:hidden" />
        <div className="mx-auto mb-3 flex h-12 w-12 items-center justify-center rounded-2xl bg-green-500/10 text-green-300 ring-1 ring-inset ring-green-400/25 max-lg:hidden">
          <MessageCircle size={22} />
        </div>
        <p className="mb-1 font-bold text-white">No messages yet</p>
        <p className="text-sm text-ink-400">
          Start a conversation from someone&apos;s profile or the{" "}
          <Link href="/search" className="text-green-300 underline-offset-2 hover:underline">
            search page
          </Link>
          .
        </p>
      </div>
    );
  }

  return (
    <div className="py-1">
      {visible.map((c) => (
        <Link
          key={c.id}
          href={`/messages/${c.id}`}
          className={cn(
            "relative flex items-center gap-3 px-3 py-2.5 transition-colors",
            activeId === c.id
              ? "bg-white/[0.06]"
              : c.unread
                ? "bg-green-500/[0.04] hover:bg-white/[0.04]"
                : "hover:bg-white/[0.04]"
          )}
        >
          {/* active accent bar */}
          {activeId === c.id && (
            <span className="absolute left-0 top-1/2 h-7 w-[3px] -translate-y-1/2 rounded-r-full bg-green-400" />
          )}
          {c.isGroup ? (
            <div className="relative h-[46px] w-[46px] shrink-0">
              <div className="absolute left-0 top-0">
                <Avatar src={c.others[0]?.avatarUrl} alt="" size={30} />
              </div>
              <div className="absolute bottom-0 right-0 rounded-full ring-2 ring-ink-950">
                <Avatar src={c.others[1]?.avatarUrl} alt="" size={30} />
              </div>
            </div>
          ) : (
            <Avatar
              src={c.others[0]?.avatarUrl}
              alt={c.others[0]?.username ?? "?"}
              size={46}
            />
          )}
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-1.5">
              <span className="truncate font-bold text-[14.5px] text-white">
                {convName(c)}
              </span>
              {!c.isGroup && c.others[0]?.badges && c.others[0].badges.length > 0 && (
                <BadgeRow badges={c.others[0].badges} size={13} />
              )}
              <span className="truncate text-[13px] text-ink-500">
                {c.isGroup
                  ? `${c.others.length + 1} members`
                  : `@${c.others[0]?.username}`}
              </span>
              <span className="ml-auto shrink-0 pl-1 text-[12px] text-ink-500">
                {c.lastMessage && formatRelative(c.lastMessage.createdAt)}
              </span>
            </div>
            <div className="mt-0.5 flex items-center gap-2">
              <span
                className={cn(
                  "truncate text-[13px]",
                  c.unread ? "font-semibold text-white" : "text-ink-400"
                )}
              >
                {c.lastMessage
                  ? `${c.lastMessage.fromMe ? "You: " : ""}${c.lastMessage.body}`
                  : "Say hi 👋"}
              </span>
              {c.unread && (
                <span className="ml-auto h-2 w-2 shrink-0 rounded-full bg-green-400 shadow-[0_0_8px_rgba(74,222,128,0.8)]" />
              )}
            </div>
          </div>
        </Link>
      ))}
      {!q && nextCursor && (
        <div className="px-3 py-3">
          <button
            type="button"
            onClick={() => void loadOlder()}
            disabled={loadingMore}
            className="w-full rounded-xl border border-ink-700 py-2 text-[13px] font-bold text-ink-300 transition hover:bg-white/5 hover:text-white disabled:opacity-60"
          >
            {loadingMore ? "Loading…" : "Load older conversations"}
          </button>
        </div>
      )}
    </div>
  );
}
