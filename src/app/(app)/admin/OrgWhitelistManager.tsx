"use client";

// Founder-only manager for the org-badge free-access whitelist.
import { useEffect, useRef, useState } from "react";
import { Loader2, Plus, Trash2 } from "lucide-react";
import { Avatar } from "@/components/ui/Avatar";
import { Card } from "@/components/ui/Card";

interface Entry {
  id: string;
  username: string;
  note: string | null;
  createdAt: string;
  user: {
    id: string;
    username: string;
    displayName: string | null;
    avatarUrl: string | null;
  };
  addedBy: { username: string };
}

export function OrgWhitelistManager() {
  const [entries, setEntries] = useState<Entry[]>([]);
  const [handle, setHandle] = useState("");
  const [note, setNote] = useState("");
  const [adding, setAdding] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const handleRef = useRef<HTMLInputElement>(null);

  async function load() {
    setLoading(true);
    try {
      const res = await fetch("/api/admin/org-whitelist", {
        cache: "no-store",
      });
      const data = await res.json();
      setEntries(data.entries ?? []);
    } finally {
      setLoading(false);
    }
  }
  useEffect(() => {
    load();
  }, []);

  async function add() {
    if (!handle.trim()) return;
    setAdding(true);
    setError(null);
    try {
      const res = await fetch("/api/admin/org-whitelist", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          username: handle.replace(/^@/, "").trim(),
          note: note.trim() || null,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? "Add failed");
      setHandle("");
      setNote("");
      load();
      handleRef.current?.focus();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setAdding(false);
    }
  }

  async function remove(id: string) {
    if (!confirm("Remove this user from the whitelist?")) return;
    const before = entries;
    setEntries((prev) => prev.filter((e) => e.id !== id));
    const res = await fetch(`/api/admin/org-whitelist/${id}`, {
      method: "DELETE",
    });
    if (!res.ok) setEntries(before);
  }

  return (
    <div className="mt-8">
      <div className="flex items-center justify-between mb-3">
        <h2 className="text-sm font-bold uppercase tracking-wide text-ink-300">
          Org badge whitelist
        </h2>
        <span className="text-[11px] text-ink-400">
          Whitelisted users get the badge program free.
        </span>
      </div>

      {/* Add form */}
      <Card className="p-4 mb-3">
        <div className="grid grid-cols-1 sm:grid-cols-[1fr_2fr_auto] gap-2">
          <div className="relative">
            <span className="absolute left-3 top-1/2 -translate-y-1/2 text-ink-400">
              @
            </span>
            <input
              ref={handleRef}
              value={handle}
              onChange={(e) => setHandle(e.target.value.replace(/^@/, ""))}
              onKeyDown={(e) => e.key === "Enter" && add()}
              placeholder="username"
              className="h-10 w-full rounded-full bg-ink-800 border border-ink-600 pl-7 pr-3 text-white placeholder:text-ink-400 focus:outline-none focus:border-white"
            />
          </div>
          <input
            value={note}
            onChange={(e) => setNote(e.target.value)}
            placeholder="Note (optional — e.g. 'launch partner')"
            className="h-10 rounded-full bg-ink-800 border border-ink-600 px-3 text-white placeholder:text-ink-400 focus:outline-none focus:border-white"
          />
          <button
            type="button"
            onClick={add}
            disabled={!handle.trim() || adding}
            className="h-10 px-4 rounded-full bg-white text-black text-xs font-bold hover:bg-ink-200 transition disabled:opacity-50 inline-flex items-center justify-center gap-1.5"
          >
            {adding ? (
              <Loader2 size={14} className="animate-spin" />
            ) : (
              <Plus size={14} />
            )}
            Add
          </button>
        </div>
        {error && <p className="text-red-400 text-sm mt-2">{error}</p>}
      </Card>

      {/* Entries */}
      {loading ? (
        <Card className="p-6 text-sm text-ink-400 text-center">Loading…</Card>
      ) : entries.length === 0 ? (
        <Card className="p-6 text-sm text-ink-400 text-center">
          No whitelisted users yet. Add a handle above to grant free access.
        </Card>
      ) : (
        <div className="rounded-2xl border border-ink-600 divide-y divide-ink-700">
          {entries.map((e) => (
            <div
              key={e.id}
              className="flex items-center gap-3 px-3 py-2.5"
            >
              <Avatar
                src={e.user.avatarUrl}
                alt={e.user.username}
                size={32}
                className="!rounded-xl"
              />
              <div className="flex-1 min-w-0">
                <div className="font-bold truncate">
                  @{e.user.username}
                  {e.user.displayName && (
                    <span className="text-ink-400 font-normal">
                      {" "}· {e.user.displayName}
                    </span>
                  )}
                </div>
                <div className="text-[11px] text-ink-400 truncate">
                  {e.note ? `${e.note} · ` : ""}
                  Added by @{e.addedBy.username} ·{" "}
                  {new Date(e.createdAt).toLocaleDateString()}
                </div>
              </div>
              <button
                type="button"
                onClick={() => remove(e.id)}
                className="h-8 w-8 rounded-full text-ink-400 hover:bg-red-500/15 hover:text-red-400 inline-flex items-center justify-center transition"
                aria-label="Remove from whitelist"
              >
                <Trash2 size={14} />
              </button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
