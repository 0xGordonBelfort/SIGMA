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

export function UserSearch({ autoFocus = true }: { autoFocus?: boolean }) {
  const [q, setQ] = useState("");
  const [results, setResults] = useState<SearchUser[]>([]);
  const [loading, setLoading] = useState(false);
  const [startingDm, setStartingDm] = useState<string | null>(null);
  const router = useRouter();

  // Debounce 200ms
  useEffect(() => {
    if (!q.trim()) {
      setResults([]);
      return;
    }
    setLoading(true);
    const t = setTimeout(async () => {
      try {
        const res = await fetch(`/api/users/search?q=${encodeURIComponent(q)}`);
        const data = await res.json();
        setResults(data.users ?? []);
      } finally {
        setLoading(false);
      }
    }, 200);
    return () => clearTimeout(t);
  }, [q]);

  async function startDm(userId: string) {
    setStartingDm(userId);
    try {
      const res = await fetch("/api/conversations", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ userId }),
      });
      const { conversation } = await res.json();
      if (conversation?.id) router.push(`/messages/${conversation.id}`);
    } finally {
      setStartingDm(null);
    }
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
            className="flex items-center gap-3 px-4 py-3 hover:bg-ink-800/50 transition border-b border-ink-600"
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
              onClick={() => startDm(u.id)}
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
