"use client";

// Admin-only blacklist manager. Renders inside the founder dashboard.
// Lists existing blacklisted handles and lets the admin add or remove entries.
import { useEffect, useState } from "react";
import { Loader2, Plus, Trash2, ShieldAlert } from "lucide-react";
import { Card } from "@/components/ui/Card";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { formatRelative } from "@/lib/utils";

interface Entry {
  id: string;
  handle: string;
  reason: string | null;
  createdAt: string;
  addedBy: { username: string; displayName: string | null } | null;
}

export function HandleBlacklistManager() {
  const [entries, setEntries] = useState<Entry[]>([]);
  const [loading, setLoading] = useState(true);
  const [handle, setHandle] = useState("");
  const [reason, setReason] = useState("");
  const [adding, setAdding] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [warning, setWarning] = useState<string | null>(null);

  async function refresh() {
    const res = await fetch("/api/admin/blacklist");
    const data = await res.json();
    setEntries(data.entries ?? []);
    setLoading(false);
  }

  useEffect(() => {
    refresh();
  }, []);

  async function add() {
    setError(null);
    setWarning(null);
    if (!handle.trim()) return;
    setAdding(true);
    try {
      const res = await fetch("/api/admin/blacklist", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          handle: handle.replace(/^@/, ""),
          reason: reason || undefined,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error ?? "Failed to add");
      }
      if (data.warning) setWarning(data.warning);
      setHandle("");
      setReason("");
      refresh();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setAdding(false);
    }
  }

  async function remove(id: string) {
    if (!confirm("Remove this handle from the blacklist?")) return;
    const before = entries;
    setEntries((arr) => arr.filter((x) => x.id !== id));
    const res = await fetch(`/api/admin/blacklist/${id}`, { method: "DELETE" });
    if (!res.ok) setEntries(before);
  }

  return (
    <div className="space-y-3">
      <h2 className="text-sm font-bold uppercase tracking-wide text-ink-300 mt-4 flex items-center gap-2">
        <ShieldAlert size={14} /> Handle blacklist
      </h2>
      <p className="text-xs text-ink-400">
        Handles in the blacklist cannot be claimed by anyone during signup or
        profile updates. Static reserved handles (sigma, admin, founder, etc.)
        are also blocked but live in code, not here.
      </p>

      {/* Add form */}
      <Card className="p-4">
        <div className="grid sm:grid-cols-[1fr_2fr_auto] gap-2 items-start">
          <div className="relative">
            <span className="absolute left-3 top-1/2 -translate-y-1/2 text-ink-400 pointer-events-none">
              @
            </span>
            <input
              value={handle}
              onChange={(e) =>
                setHandle(
                  e.target.value
                    .toLowerCase()
                    .replace(/^@/, "")
                    .replace(/[^a-z0-9_*\-.]/g, "")
                )
              }
              onKeyDown={(e) => e.key === "Enter" && add()}
              placeholder="handle"
              className="h-11 w-full rounded-xl bg-ink-800 border border-ink-600 pl-7 pr-3 text-white placeholder:text-ink-400 focus:outline-none focus:border-white transition"
            />
          </div>
          <Input
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            placeholder="Reason (optional)"
            maxLength={200}
            onKeyDown={(e) => e.key === "Enter" && add()}
          />
          <Button onClick={add} disabled={!handle.trim() || adding}>
            {adding ? (
              <Loader2 size={14} className="animate-spin" />
            ) : (
              <>
                <Plus size={14} className="mr-1" /> Block
              </>
            )}
          </Button>
        </div>
        {error && <p className="mt-2 text-sm text-red-400">{error}</p>}
        {warning && (
          <p className="mt-2 text-sm text-yellow-400">{warning}</p>
        )}
      </Card>

      {/* List */}
      {loading ? (
        <div className="flex justify-center py-6">
          <Loader2 size={18} className="animate-spin text-ink-400" />
        </div>
      ) : entries.length === 0 ? (
        <Card className="p-6 text-sm text-ink-400 text-center">
          No handles in the dynamic blacklist yet.
        </Card>
      ) : (
        <div className="space-y-1">
          {entries.map((e) => (
            <Card key={e.id} className="p-3 flex items-center gap-3">
              <code className="font-mono text-sm font-bold">@{e.handle}</code>
              <div className="flex-1 min-w-0">
                {e.reason && (
                  <div className="text-xs text-ink-300 truncate">{e.reason}</div>
                )}
                <div className="text-[11px] text-ink-400 truncate">
                  {e.addedBy
                    ? `Added by @${e.addedBy.username}`
                    : "Added by (deleted user)"}
                  {" · "}
                  {formatRelative(e.createdAt)}
                </div>
              </div>
              <button
                onClick={() => remove(e.id)}
                className="h-9 w-9 rounded-full text-ink-400 hover:bg-ink-700 hover:text-red-400 inline-flex items-center justify-center transition"
                aria-label="Remove"
              >
                <Trash2 size={14} />
              </button>
            </Card>
          ))}
        </div>
      )}
    </div>
  );
}
