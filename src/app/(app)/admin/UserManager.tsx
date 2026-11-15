"use client";

// Founder-only user management. Search by handle / displayName / email,
// see stats, freeze/unfreeze, or permanently delete.
import { useEffect, useRef, useState } from "react";
import {
  Loader2,
  Search,
  Snowflake,
  Trash2,
  Sun,
  ShieldAlert,
  Check,
} from "lucide-react";
import { Avatar } from "@/components/ui/Avatar";
import { Card } from "@/components/ui/Card";

interface AdminUser {
  id: string;
  username: string;
  displayName: string | null;
  avatarUrl: string | null;
  email: string;
  createdAt: string;
  frozenAt: string | null;
  isAdmin: boolean;
  postCount: number;
  streamCount: number;
  followerCount: number;
  followingCount: number;
  subscriptionActive: boolean;
  subscriptionRenewsAt: string | null;
  lastActiveAt: string | null;
}

export function UserManager() {
  const [q, setQ] = useState("");
  const [users, setUsers] = useState<AdminUser[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  async function search(query: string) {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(
        `/api/admin/users/search?q=${encodeURIComponent(query)}`,
        { cache: "no-store" }
      );
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? "Search failed");
      setUsers(data.users ?? []);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setLoading(false);
    }
  }

  // Initial empty-state search shows the most recent 25.
  useEffect(() => {
    search("");
  }, []);

  // Debounced live search as the admin types.
  useEffect(() => {
    if (debounceRef.current) clearTimeout(debounceRef.current);
    debounceRef.current = setTimeout(() => search(q.trim()), 250);
    return () => {
      if (debounceRef.current) clearTimeout(debounceRef.current);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [q]);

  async function freeze(u: AdminUser) {
    if (
      !confirm(
        `Freeze @${u.username}? They'll be locked out of Sigma (every page sends them to the frozen screen) and their Stripe billing is paused until you unfreeze.`
      )
    ) {
      return;
    }
    setBusyId(u.id);
    try {
      const res = await fetch(`/api/admin/users/${u.id}`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ action: "freeze" }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.detail ?? humanizeError(data.error));
      setUsers((prev) =>
        prev.map((x) =>
          x.id === u.id ? { ...x, frozenAt: new Date().toISOString() } : x
        )
      );
      if (data.billingError) alert(data.billingError);
    } catch (e) {
      alert((e as Error).message);
    } finally {
      setBusyId(null);
    }
  }

  async function unfreeze(u: AdminUser) {
    setBusyId(u.id);
    try {
      const res = await fetch(`/api/admin/users/${u.id}`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ action: "unfreeze" }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.detail ?? humanizeError(data.error));
      setUsers((prev) =>
        prev.map((x) => (x.id === u.id ? { ...x, frozenAt: null } : x))
      );
      // Unfrozen, but Stripe billing could not be resumed — the operator must
      // know, or the subs stay on pause_collection 'void' indefinitely.
      if (data.billingError) alert(data.billingError);
    } catch (e) {
      alert((e as Error).message);
    } finally {
      setBusyId(null);
    }
  }

  async function remove(u: AdminUser) {
    const promptValue = prompt(
      `PERMANENTLY DELETE @${u.username}?\n\nThis cascades through every post, follow, subscription, and message they've created. There is no undo.\n\nType the handle exactly (without the @) to confirm:`
    );
    if (promptValue === null) return;
    if (promptValue.trim().toLowerCase() !== u.username.toLowerCase()) {
      alert(
        "Handle didn't match. No deletion happened — the account is untouched."
      );
      return;
    }
    setBusyId(u.id);
    try {
      const res = await fetch(`/api/admin/users/${u.id}`, {
        method: "DELETE",
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.detail ?? humanizeError(data.error));
      setUsers((prev) => prev.filter((x) => x.id !== u.id));
    } catch (e) {
      alert((e as Error).message);
    } finally {
      setBusyId(null);
    }
  }

  return (
    <div className="mt-8">
      <div className="flex items-center justify-between mb-3">
        <h2 className="text-sm font-bold uppercase tracking-wide text-ink-300">
          User management
        </h2>
        <span className="text-[11px] text-ink-400 inline-flex items-center gap-1.5">
          <ShieldAlert size={11} className="text-yellow-400" />
          Use freeze for cool-downs · delete is permanent
        </span>
      </div>

      <div className="relative mb-3">
        <Search
          size={14}
          className="absolute left-3 top-1/2 -translate-y-1/2 text-ink-400"
        />
        <input
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder="Search by @handle, display name, or email"
          className="h-10 w-full rounded-full bg-ink-800 border border-ink-600 pl-9 pr-3 text-white placeholder:text-ink-400 focus:outline-none focus:border-white"
        />
      </div>

      {error && (
        <div className="rounded-2xl border border-red-500/40 bg-red-500/10 text-red-300 text-sm px-3 py-2 mb-3">
          {error}
        </div>
      )}

      {loading ? (
        <Card className="p-6 text-sm text-ink-400 text-center">Loading…</Card>
      ) : users.length === 0 ? (
        <Card className="p-6 text-sm text-ink-400 text-center">
          No users match.
        </Card>
      ) : (
        <div className="rounded-2xl border border-ink-600 divide-y divide-ink-700">
          {users.map((u) => (
            <UserRow
              key={u.id}
              user={u}
              busy={busyId === u.id}
              onFreeze={() => freeze(u)}
              onUnfreeze={() => unfreeze(u)}
              onDelete={() => remove(u)}
            />
          ))}
        </div>
      )}
    </div>
  );
}

function UserRow({
  user,
  busy,
  onFreeze,
  onUnfreeze,
  onDelete,
}: {
  user: AdminUser;
  busy: boolean;
  onFreeze: () => void;
  onUnfreeze: () => void;
  onDelete: () => void;
}) {
  const created = new Date(user.createdAt).toLocaleDateString();
  const lastActive = user.lastActiveAt
    ? new Date(user.lastActiveAt).toLocaleDateString()
    : "—";
  const renews = user.subscriptionRenewsAt
    ? new Date(user.subscriptionRenewsAt).toLocaleDateString()
    : null;

  return (
    <div
      className={
        "flex items-start gap-3 px-3 py-3 " +
        (user.frozenAt ? "bg-blue-500/5" : "")
      }
    >
      <Avatar
        src={user.avatarUrl}
        alt={user.username}
        size={40}
        className="!rounded-xl shrink-0"
      />
      <div className="flex-1 min-w-0">
        <div className="flex items-center gap-2">
          <div className="font-bold truncate">
            @{user.username}
            {user.displayName && (
              <span className="text-ink-400 font-normal">
                {" "}· {user.displayName}
              </span>
            )}
          </div>
          {user.frozenAt && (
            <span className="text-[10px] uppercase font-bold tracking-widest px-1.5 py-0.5 rounded-full border border-blue-400 text-blue-300 inline-flex items-center gap-1">
              <Snowflake size={10} />
              Frozen
            </span>
          )}
          {user.isAdmin && (
            <span className="text-[10px] uppercase font-bold tracking-widest px-1.5 py-0.5 rounded-full border border-yellow-400 text-yellow-300">
              Admin
            </span>
          )}
          {user.subscriptionActive && (
            <span className="text-[10px] uppercase font-bold tracking-widest px-1.5 py-0.5 rounded-full border border-green-400 text-green-300">
              Sub
            </span>
          )}
        </div>
        <div className="text-[11px] text-ink-400 truncate">{user.email}</div>
        <div className="mt-1 flex flex-wrap gap-x-3 gap-y-0.5 text-[11px] text-ink-300">
          <span>Joined {created}</span>
          <span>· Last active {lastActive}</span>
          <span>· {user.postCount} posts</span>
          <span>· {user.streamCount} streams</span>
          <span>· {user.followerCount} followers</span>
          {renews && (
            <span>
              · Sub renews{" "}
              <span className="text-green-300">{renews}</span>
            </span>
          )}
        </div>
      </div>
      <div className="flex items-center gap-1 shrink-0">
        {user.frozenAt ? (
          <button
            type="button"
            onClick={onUnfreeze}
            disabled={busy}
            title="Unfreeze account"
            className="h-8 px-3 rounded-full border border-blue-400/60 text-blue-300 hover:bg-blue-500/10 transition disabled:opacity-50 inline-flex items-center gap-1.5 text-xs font-bold"
          >
            {busy ? (
              <Loader2 size={12} className="animate-spin" />
            ) : (
              <Sun size={12} />
            )}
            Unfreeze
          </button>
        ) : (
          <button
            type="button"
            onClick={onFreeze}
            disabled={busy}
            title="Freeze account"
            className="h-8 px-3 rounded-full border border-blue-400/60 text-blue-300 hover:bg-blue-500/10 transition disabled:opacity-50 inline-flex items-center gap-1.5 text-xs font-bold"
          >
            {busy ? (
              <Loader2 size={12} className="animate-spin" />
            ) : (
              <Snowflake size={12} />
            )}
            Freeze
          </button>
        )}
        <button
          type="button"
          onClick={onDelete}
          disabled={busy}
          title="Permanently delete account"
          className="h-8 w-8 rounded-full text-red-400 hover:bg-red-500/10 transition inline-flex items-center justify-center"
        >
          <Trash2 size={12} />
        </button>
      </div>
    </div>
  );
}

function humanizeError(code: string | undefined): string {
  switch (code) {
    case "USER_NOT_FOUND":
      return "User not found.";
    case "CANNOT_TARGET_SELF":
      return "You can't freeze or delete yourself.";
    case "CANNOT_TARGET_FOUNDER":
      return "The founder account is protected from freeze and delete.";
    case "FORBIDDEN":
      return "Admin only.";
    default:
      return code ?? "Action failed.";
  }
}
