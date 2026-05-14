"use client";

// Reusable list of users with follow buttons. Used by /followers + /following.
import { useEffect, useState } from "react";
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
}: {
  endpoint: string;
  emptyText: string;
}) {
  const [users, setUsers] = useState<UserRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [pendingId, setPendingId] = useState<string | null>(null);

  useEffect(() => {
    fetch(endpoint)
      .then((r) => r.json())
      .then((d) => {
        setUsers(d.users ?? []);
        setLoading(false);
      });
  }, [endpoint]);

  async function toggleFollow(u: UserRow) {
    const next = !u.viewerFollows;
    setPendingId(u.id);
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

  if (users.length === 0)
    return (
      <div className="px-6 py-16 text-center text-ink-400">{emptyText}</div>
    );

  return (
    <div className="-mx-4">
      {users.map((u) => (
        <div
          key={u.id}
          className="flex items-center gap-3 px-4 py-3 border-b border-ink-600 hover:bg-ink-800/50 transition"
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
                : "bg-white text-black hover:bg-ink-200"
            )}
            style={{ minWidth: 86 }}
          >
            {u.viewerFollows ? "Following" : "Follow"}
          </button>
        </div>
      ))}
    </div>
  );
}
