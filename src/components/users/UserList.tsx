"use client";

// Reusable list of users with follow buttons. Used by /followers + /following.
import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { Avatar } from "@/components/ui/Avatar";
import { BadgeRow, UserBadge } from "@/components/org/BadgeIcon";
import { Loader2 } from "lucide-react";
import { cn } from "@/lib/utils";

interface UserRow {
  id: string;
  username: string;
  displayName: string | null;
  avatarUrl: string | null;
  bio: string | null;
  badges: UserBadge[];
  viewerFollows: boolean;
}

export function UserList({
  endpoint,
  emptyText,
  variant = "page",
}: {
  endpoint: string;
  emptyText: string;
  /** "modal": inside FollowListModal — no page-gutter bleed, tighter rows,
   *  and the empty state sits lower-key under the search box. */
  variant?: "page" | "modal";
}) {
  const [users, setUsers] = useState<UserRow[]>([]);
  const [loading, setLoading] = useState(true);
  // Load failure (non-OK response, network error, non-JSON body) — a 500
  // or a nonexistent user must never masquerade as an empty list, and a
  // network rejection must never strand the spinner forever.
  const [error, setError] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);
  const [pendingId, setPendingId] = useState<string | null>(null);
  // Follow-toggle failure — surfaced inline (the CommunityPage
  // join/leave banner grammar) instead of a silent rollback.
  const [followError, setFollowError] = useState<string | null>(null);
  // Cursor pagination — ISO createdAt of the last follow row served
  // (the routes' /api/posts/following-style convention). null = done.
  const [cursor, setCursor] = useState<string | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const sentinelRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let cancelled = false;
    setUsers([]);
    setLoading(true);
    setError(null);
    setCursor(null);
    fetch(endpoint)
      .then(async (r) => {
        const d = await r.json().catch(() => null);
        if (!r.ok || !d) {
          throw new Error(
            r.status === 404
              ? "This account doesn't exist."
              : "Couldn't load this list."
          );
        }
        if (!cancelled) {
          setUsers(d.users ?? []);
          setCursor((d.nextCursor as string | null) ?? null);
          setLoading(false);
        }
      })
      .catch((e) => {
        if (cancelled) return;
        setError(
          e instanceof Error && e.message
            ? e.message
            : "Couldn't load this list."
        );
        setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [endpoint, reloadKey]);

  async function loadMore() {
    if (cursor === null || loadingMore) return;
    setLoadingMore(true);
    try {
      const sep = endpoint.includes("?") ? "&" : "?";
      const res = await fetch(
        `${endpoint}${sep}cursor=${encodeURIComponent(cursor)}`
      );
      const d = await res.json();
      const next: UserRow[] = d.users ?? [];
      setUsers((prev) => {
        // Defensive dedupe — a follow landing mid-pagination can shift
        // rows across page boundaries (mirrors FeedTabs' seen-set).
        const seen = new Set(prev.map((u) => u.id));
        return [...prev, ...next.filter((u) => !seen.has(u.id))];
      });
      setCursor((d.nextCursor as string | null) ?? null);
    } finally {
      setLoadingMore(false);
    }
  }

  // IntersectionObserver — infinite scroll, same sentinel pattern as
  // FeedTabs (rootMargin pre-fetches a viewport ahead).
  useEffect(() => {
    const node = sentinelRef.current;
    if (!node) return;
    const obs = new IntersectionObserver(
      (entries) => {
        if (!entries[0].isIntersecting) return;
        loadMore();
      },
      { rootMargin: "400px 0px" }
    );
    obs.observe(node);
    return () => obs.disconnect();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cursor, loadingMore, loading]);

  async function toggleFollow(u: UserRow) {
    const next = !u.viewerFollows;
    setPendingId(u.id);
    setFollowError(null);
    setUsers((arr) =>
      arr.map((x) => (x.id === u.id ? { ...x, viewerFollows: next } : x))
    );
    try {
      const res = await fetch(`/api/users/${u.username}/follow`, {
        method: next ? "POST" : "DELETE",
      });
      if (!res.ok) throw new Error();
    } catch {
      setUsers((arr) =>
        arr.map((x) => (x.id === u.id ? { ...x, viewerFollows: !next } : x))
      );
      setFollowError(
        `Couldn't ${next ? "follow" : "unfollow"} @${u.username}. Try again.`
      );
    } finally {
      setPendingId(null);
    }
  }

  if (loading)
    return (
      <div className="flex justify-center py-8">
        <Loader2 size={18} className="animate-spin text-ink-400" />
      </div>
    );

  if (error)
    return (
      // Inline error + Retry — PanelDashboardTab's InlineError recipe.
      <div className="px-4 py-6">
        <div
          role="alert"
          className="flex items-center justify-between gap-2 rounded-lg border border-red-400/25 bg-red-400/[0.06] px-2.5 py-2"
        >
          <span className="text-[11px] text-red-300">{error}</span>
          <button
            type="button"
            onClick={() => setReloadKey((k) => k + 1)}
            className="shrink-0 text-[11px] font-bold text-white hover:text-green-300 transition-colors"
          >
            Retry
          </button>
        </div>
      </div>
    );

  if (users.length === 0)
    return (
      <div className={cn("px-6 text-center text-ink-400", variant === "modal" ? "py-10 text-[13px]" : "py-16")}>
        {emptyText}
      </div>
    );

  return (
    // No -mx-4 here: both page callers (followers/following) already bleed
    // their wrapper by -mx-4, and a second one pushed every row 16px past
    // both edges of the viewport.
    <div>
      {/* Follow/unfollow failure — the CommunityPage errorBanner grammar. */}
      {followError && (
        <div
          role="alert"
          className="mx-4 mb-2 rounded-xl border border-amber-500/40 bg-amber-500/10 px-4 py-2.5 text-sm text-amber-200"
        >
          {followError}
        </div>
      )}
      {users.map((u) => (
        <div
          key={u.id}
          className={cn(
            "flex items-center gap-3 border-b transition hover:bg-ink-800/50",
            variant === "modal" ? "border-ink-800 px-3 py-2.5" : "border-ink-600 px-4 py-3"
          )}
        >
          <Link href={`/profile/${u.username}`} className="shrink-0">
            <Avatar src={u.avatarUrl} alt={u.username} size={44} />
          </Link>
          <div className="flex-1 min-w-0">
            <Link
              href={`/profile/${u.username}`}
              className="block hover:underline"
            >
              <div className="font-bold truncate flex items-center gap-1">
                <span>{u.displayName ?? u.username}</span>
                <BadgeRow badges={u.badges} size={14} />
              </div>
              <div className="text-sm text-ink-400 truncate">@{u.username}</div>
            </Link>
            {u.bio && (
              <p className="text-sm text-ink-300 mt-0.5 line-clamp-1">
                {u.bio}
              </p>
            )}
          </div>
          <button
            onClick={() => toggleFollow(u)}
            disabled={pendingId === u.id}
            className={cn(
              "h-8 px-4 rounded-full text-sm font-semibold transition",
              u.viewerFollows
                ? "bg-transparent border border-ink-400 text-white hover:bg-ink-700"
                : "bg-green-400 text-black hover:bg-green-300"
            )}
            style={{ minWidth: 86 }}
          >
            {u.viewerFollows ? "Following" : "Follow"}
          </button>
        </div>
      ))}
      {cursor !== null && (
        // Load-more sentinel — same grammar as FeedTabs' sentinel row.
        <div
          ref={sentinelRef}
          className="h-12 flex items-center justify-center"
        >
          {loadingMore && (
            <Loader2 size={18} className="animate-spin text-ink-400" />
          )}
        </div>
      )}
    </div>
  );
}
