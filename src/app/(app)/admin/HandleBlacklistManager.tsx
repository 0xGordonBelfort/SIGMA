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
  // Separate from `error` (which belongs to the add form): this one says the
  // LIST itself is untrustworthy, and it must be loud. See refresh().
  const [listError, setListError] = useState<string | null>(null);

  async function refresh() {
    // EVERY FAILURE HERE MUST BE VISIBLE. This used to be three unguarded
    // lines: no res.ok check, no catch. A 403, a 500 or schema drift left
    // `data.entries` undefined, so `?? []` painted an EMPTY LIST — and on a
    // surface whose entire job is telling the founder which handles are
    // protected, "empty" reads as "nothing is reserved". That is a failure
    // in the reassuring direction on a security control. A rejected fetch
    // was worse still: setLoading(false) never ran and the spinner hung
    // forever. Now the list is only ever replaced by a list the server
    // actually sent.
    try {
      const res = await fetch("/api/admin/blacklist");
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(
          data.error === "FORBIDDEN"
            ? "You are not signed in as the founder — this list is not visible."
            : `Couldn't load the reserved handles (HTTP ${res.status}).`
        );
      }
      const data = await res.json();
      setEntries(Array.isArray(data.entries) ? data.entries : []);
      setListError(null);
    } catch (e) {
      setListError(
        (e as Error).message ||
          "Couldn't load the reserved handles. This list may be incomplete."
      );
    } finally {
      setLoading(false);
    }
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
    setError(null);
    // A FAILED RELEASE MUST SAY SO. This previously restored the row and
    // said nothing, so the founder saw it blink out and back with no
    // explanation — and a rejected fetch (offline) wasn't caught at all, so
    // the optimistic removal simply stuck and the release LOOKED like it
    // worked while the handle stayed reserved.
    try {
      const res = await fetch(`/api/admin/blacklist/${id}`, {
        method: "DELETE",
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data.error ?? `Couldn't release it (HTTP ${res.status}).`);
      }
    } catch (e) {
      setEntries(before);
      setError(`Still reserved — ${(e as Error).message}`);
    }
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
      ) : listError ? (
        // CHECKED BEFORE THE EMPTY STATE, deliberately. If the fetch failed
        // we do NOT know what is reserved, and "No handles yet" would be a
        // confident claim we cannot back — the founder could conclude a
        // brand is unprotected and go re-add it, or worse, assume it is
        // protected when the list simply never loaded.
        <Card className="p-4 text-sm text-amber-300 border-amber-400/40 bg-amber-400/5">
          <p className="font-semibold">Couldn&apos;t load the reserved handles.</p>
          <p className="mt-1 text-[13px] leading-snug text-amber-300/85">
            {listError} Handles already reserved are still enforced at
            signup and rename — this is a display problem, not a gap in
            protection.
          </p>
          <button
            type="button"
            onClick={() => {
              setLoading(true);
              refresh();
            }}
            className="mt-3 inline-flex items-center gap-1.5 rounded-lg border border-amber-400/40 bg-amber-400/10 px-2.5 py-1.5 text-[12px] font-bold text-amber-200 transition hover:bg-amber-400/20"
          >
            Try again
          </button>
        </Card>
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
