"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Search as SearchIcon, MessageCircle, Loader2 } from "lucide-react";
import { Avatar } from "@/components/ui/Avatar";
import { BadgeRow, UserBadge } from "@/components/org/BadgeIcon";

interface SearchUser {
  id: string;
  username: string;
  displayName: string | null;
  bio: string | null;
  avatarUrl: string | null;
  badges?: UserBadge[];
}

export function UserSearch({
  autoFocus = true,
  initialQuery = "",
}: {
  autoFocus?: boolean;
  initialQuery?: string;
}) {
  // Seeded from ?q= by the /search page so a query typed into the footer or
  // top bar survives the navigation. The debounce effect below picks it up on
  // mount like any other keystroke — no separate fetch path for the URL case.
  const [q, setQ] = useState(initialQuery);
  const [results, setResults] = useState<SearchUser[]>([]);
  const [loading, setLoading] = useState(false);
  const [startingDm, setStartingDm] = useState<string | null>(null);
  // DM-start failure (blocked, signed out, network) — surfaced inline with
  // the NewMessageModal.openDM error grammar instead of a silent dead end.
  const [dmError, setDmError] = useState<string | null>(null);
  const router = useRouter();

  // Debounce 200ms
  useEffect(() => {
    if (!q.trim()) {
      setResults([]);
      // Clearing the input can race a pending debounce timer whose
      // effect already flipped loading on — reset it here so the
      // spinner can't animate forever over an empty box.
      setLoading(false);
      return;
    }
    // `stale` guards the async gap: once q changes (cleanup runs),
    // this effect's in-flight response must neither overwrite the
    // newer query's results nor clobber its loading state.
    let stale = false;
    const t = setTimeout(async () => {
      setLoading(true);
      try {
        const res = await fetch(`/api/users/search?q=${encodeURIComponent(q)}`);
        const data = await res.json();
        if (!stale) setResults(data.users ?? []);
      } finally {
        if (!stale) setLoading(false);
      }
    }, 200);
    return () => {
      stale = true;
      clearTimeout(t);
    };
  }, [q]);

  // Mirrors NewMessageModal.openDM: check res.ok + the conversation id,
  // and fall through to a shared inline error on refusal (403 BLOCKED,
  // 404, 401) or a network rejection — never a silent spinner-stop.
  async function startDm(u: SearchUser) {
    setStartingDm(u.id);
    setDmError(null);
    try {
      const res = await fetch("/api/conversations", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ userId: u.id }),
      });
      const data = await res.json().catch(() => null);
      const id: string | undefined = data?.conversation?.id;
      if (res.ok && id) {
        router.push(`/messages/${id}`);
        return;
      }
    } catch {
      /* fall through to the shared error state */
    }
    setDmError(`Couldn't start a conversation with @${u.username}. Try again.`);
    setStartingDm(null);
  }

  return (
    <div>
      <div className="relative">
        <SearchIcon
          size={18}
          className="absolute left-3 top-1/2 -translate-y-1/2 text-ink-400 pointer-events-none"
        />
        <input
          autoFocus={autoFocus}
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder="Search users by @ or name"
          className="h-11 w-full rounded-full bg-ink-800 border border-ink-600 pl-10 pr-4 text-white placeholder:text-ink-400 focus:outline-none focus:border-white transition"
        />
      </div>

      {/* DM-start failure — the NewMessageModal inline-error recipe. */}
      {dmError && (
        <p role="alert" className="mt-3 text-[12.5px] text-red-400">
          {dmError}
        </p>
      )}

      <div className="mt-4 -mx-4">
        {loading && (
          <div className="flex justify-center py-6">
            <Loader2 size={18} className="animate-spin text-ink-400" />
          </div>
        )}

        {!loading && q.trim() && results.length === 0 && (
          <div className="text-center text-ink-400 py-8 text-sm">
            No accounts match "{q}".
          </div>
        )}

        {results.map((u) => (
          <div
            key={u.id}
            className="flex items-center gap-3 px-4 py-3 hover:bg-ink-800 transition border-b border-ink-600"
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
                  {u.badges && u.badges.length > 0 && (
                    <BadgeRow badges={u.badges} size={14} />
                  )}
                </div>
                <div className="text-sm text-ink-400 truncate">
                  @{u.username}
                </div>
              </Link>
              {u.bio && (
                <p className="text-sm text-ink-300 mt-0.5 line-clamp-1">
                  {u.bio}
                </p>
              )}
            </div>
            <button
              onClick={() => startDm(u)}
              disabled={startingDm === u.id}
              className="h-9 w-9 rounded-full border border-ink-600 text-white hover:bg-ink-700 transition flex items-center justify-center"
              aria-label={`Message @${u.username}`}
            >
              {startingDm === u.id ? (
                <Loader2 size={14} className="animate-spin" />
              ) : (
                <MessageCircle size={16} />
              )}
            </button>
          </div>
        ))}
      </div>
    </div>
  );
}
