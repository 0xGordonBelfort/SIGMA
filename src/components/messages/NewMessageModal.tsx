"use client";

// New Message modal — search people (or browse your follows + followers),
// then start a real 1:1 conversation. Title + close, search, "Create Group",
// and a scrollable people list. Backend: POST /api/conversations → thread.

import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { useRouter } from "next/navigation";
import { ArrowLeft, Check, Loader2, Search as SearchIcon, Users, X } from "lucide-react";
import { Avatar } from "@/components/ui/Avatar";
import { cn } from "@/lib/utils";

interface Person {
  id: string;
  username: string;
  displayName: string | null;
  avatarUrl: string | null;
}

// NO FILLER LIST HERE. The suggestions used to fall back to six `mock-N`
// ids under DEMO_MODE when an account had no follows/followers — which is
// the DEFAULT state of every new beta tester, reached by the primary ✎
// button. Those ids have no User row, so POST /api/conversations answers
// 404 USER_NOT_FOUND and the modal showed "Couldn't start a conversation
// with @sigma_og. Try again." — transient-failure copy for something that
// can never succeed. An empty list falls through to the honest
// "Search for someone to message." state below instead.

export function NewMessageModal({ onClose }: { onClose: () => void }) {
  const router = useRouter();
  const [mounted, setMounted] = useState(false);
  const [q, setQ] = useState("");
  const [people, setPeople] = useState<Person[]>([]);
  const [results, setResults] = useState<Person[]>([]);
  const [loadingList, setLoadingList] = useState(true);
  const [searching, setSearching] = useState(false);
  const [creating, setCreating] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  // Group-creation mode: multi-select people + an optional name.
  const [groupMode, setGroupMode] = useState(false);
  const [selected, setSelected] = useState<Person[]>([]);
  const [groupTitle, setGroupTitle] = useState("");

  useEffect(() => setMounted(true), []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  // Default list = people you follow + your followers (deduped).
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const me = (await fetch("/api/me").then((r) => r.json()))?.user;
        const uname: string | undefined = me?.username;
        if (!uname) throw new Error("no-user");
        const [fol, fer] = await Promise.all([
          fetch(`/api/users/${uname}/following?limit=30`).then((r) => r.json()).catch(() => ({ users: [] })),
          fetch(`/api/users/${uname}/followers?limit=30`).then((r) => r.json()).catch(() => ({ users: [] })),
        ]);
        const seen = new Set<string>();
        const merged: Person[] = [...(fol.users ?? []), ...(fer.users ?? [])]
          .map((u: Person) => ({
            id: u.id,
            username: u.username,
            displayName: u.displayName ?? null,
            avatarUrl: u.avatarUrl ?? null,
          }))
          .filter((u: Person) => (seen.has(u.id) ? false : (seen.add(u.id), true)));
        if (!cancelled) setPeople(merged);
      } catch {
        if (!cancelled) setPeople([]);
      } finally {
        if (!cancelled) setLoadingList(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  // Live search.
  useEffect(() => {
    if (!q.trim()) {
      setResults([]);
      return;
    }
    setSearching(true);
    const t = setTimeout(async () => {
      try {
        const d = await fetch(`/api/users/search?q=${encodeURIComponent(q)}`).then((r) => r.json());
        setResults(d.users ?? []);
      } catch {
        setResults([]);
      } finally {
        setSearching(false);
      }
    }, 200);
    return () => clearTimeout(t);
  }, [q]);

  async function openDM(u: Person) {
    if (creating) return;
    setCreating(u.id);
    setError(null);
    try {
      const res = await fetch("/api/conversations", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ userId: u.id }),
      });
      const data = await res.json();
      const id: string | undefined = data?.conversation?.id;
      if (res.ok && id) {
        onClose();
        router.push(`/messages/${id}`);
        return;
      }
    } catch {
      /* fall through to the shared error state */
    }
    setError(`Couldn't start a conversation with @${u.username}. Try again.`);
    setCreating(null);
  }

  function toggleSelect(u: Person) {
    setSelected((s) =>
      s.some((x) => x.id === u.id) ? s.filter((x) => x.id !== u.id) : [...s, u]
    );
  }

  async function createGroup() {
    if (creating || selected.length < 2) return;
    setCreating("__group__");
    setError(null);
    try {
      const res = await fetch("/api/conversations", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          userIds: selected.map((s) => s.id),
          title: groupTitle.trim() || undefined,
        }),
      });
      const data = await res.json();
      const id: string | undefined = data?.conversation?.id;
      if (res.ok && id) {
        onClose();
        router.push(`/messages/${id}`);
        return;
      }
    } catch {
      /* fall through to the shared error state */
    }
    setError("Couldn't create the group. Try again.");
    setCreating(null);
  }

  const searchMode = q.trim().length > 0;
  const list = searchMode ? results : people;

  if (!mounted) return null;

  return createPortal(
    <div
      className="fixed inset-0 z-[250] flex items-start justify-center bg-black/60 px-4 py-[8vh] backdrop-blur-sm"
      onClick={onClose}
      role="presentation"
    >
      <div
        className="flex max-h-[80vh] w-full max-w-md flex-col overflow-hidden rounded-2xl border border-ink-700 bg-ink-950 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-modal="true"
        aria-label="New message"
      >
        {/* Header */}
        <div className="flex h-14 shrink-0 items-center justify-between gap-2 border-b border-ink-800 px-4">
          <div className="flex min-w-0 items-center gap-2">
            {groupMode && (
              <button
                type="button"
                onClick={() => {
                  setGroupMode(false);
                  setSelected([]);
                  setGroupTitle("");
                  // Back out to the BROWSE state, query and all — leaving a
                  // stale query behind used to drop the user into search
                  // mode, where the only Create Group entry was hidden.
                  setQ("");
                }}
                aria-label="Back"
                className="inline-flex h-8 w-8 items-center justify-center rounded-full text-ink-400 transition hover:bg-white/10 hover:text-white"
              >
                <ArrowLeft size={18} />
              </button>
            )}
            <h2 className="text-[16px] font-black text-white">
              {groupMode ? "New Group" : "New Message"}
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="inline-flex h-8 w-8 items-center justify-center rounded-full text-ink-400 transition hover:bg-white/10 hover:text-white"
          >
            <X size={18} />
          </button>
        </div>

        {/* Search */}
        <div className="shrink-0 px-4 pt-3">
          <div className="flex h-10 items-center gap-2 rounded-full border border-ink-700 bg-ink-900 px-3.5 transition-colors focus-within:border-green-400/45">
            <SearchIcon size={15} className="shrink-0 text-ink-500" />
            <input
              autoFocus
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder="Search people"
              aria-label="Search people"
              className="min-w-0 flex-1 bg-transparent text-[13.5px] text-white placeholder:text-ink-500 focus:outline-none"
            />
            {searching && <Loader2 size={14} className="shrink-0 animate-spin text-ink-500" />}
          </div>
        </div>

        {/* Create Group entry. Stays up in SEARCH mode too: the Suggested
            list is empty for any account with no follows/followers (see the
            note at the top of this file), so the empty state tells the user
            to search — and hiding the entry on the first keystroke left the
            default new-tester path with no way into a group at all. */}
        {!groupMode && (
          <button
            type="button"
            onClick={() => setGroupMode(true)}
            className="mt-3 flex w-full shrink-0 items-center gap-3 px-4 py-2.5 text-left transition hover:bg-white/[0.04]"
          >
            <span className="flex h-11 w-11 items-center justify-center rounded-full bg-green-500/15 text-green-300 ring-1 ring-inset ring-green-400/25">
              <Users size={18} />
            </span>
            <span className="text-[14px] font-bold text-white">Create Group</span>
          </button>
        )}

        {/* Group name + selected chips */}
        {groupMode && (
          <div className="shrink-0 space-y-2 px-4 pt-3">
            <input
              value={groupTitle}
              onChange={(e) => setGroupTitle(e.target.value)}
              maxLength={80}
              placeholder="Group name (optional)"
              aria-label="Group name"
              className="h-10 w-full rounded-full border border-ink-700 bg-ink-900 px-3.5 text-[13.5px] text-white placeholder:text-ink-500 transition-colors focus:border-green-400/45 focus:outline-none"
            />
            {selected.length > 0 && (
              <div className="flex flex-wrap gap-1.5">
                {selected.map((s) => (
                  <button
                    key={s.id}
                    type="button"
                    onClick={() => toggleSelect(s)}
                    className="inline-flex items-center gap-1 rounded-full bg-green-500/15 px-2 py-1 text-[12px] font-semibold text-green-200 ring-1 ring-inset ring-green-400/25 transition hover:bg-green-500/25"
                  >
                    @{s.username} <X size={11} />
                  </button>
                ))}
              </div>
            )}
          </div>
        )}

        {error && (
          <p role="alert" className="shrink-0 px-4 pt-2 text-[12.5px] text-red-400">
            {error}
          </p>
        )}

        {/* People list (scrollable) */}
        <div className="min-h-0 flex-1 overflow-y-auto px-2 py-1">
          {!searchMode && (
            <div className="px-2 pb-1 pt-2 text-[10px] font-bold uppercase tracking-wider text-ink-500">
              Suggested
            </div>
          )}
          {loadingList && !searchMode ? (
            <div className="flex justify-center py-8">
              <Loader2 size={18} className="animate-spin text-ink-400" />
            </div>
          ) : list.length === 0 ? (
            <div className="px-3 py-8 text-center text-[13px] text-ink-500">
              {searchMode ? `No people match “${q}”.` : "Search for someone to message."}
            </div>
          ) : (
            list.map((u) => {
              const isSelected = selected.some((s) => s.id === u.id);
              return (
                <button
                  key={u.id}
                  type="button"
                  onClick={() => (groupMode ? toggleSelect(u) : openDM(u))}
                  disabled={!!creating && !groupMode}
                  className={cn(
                    "flex w-full items-center gap-3 rounded-xl px-2.5 py-2 text-left transition hover:bg-white/[0.05] disabled:opacity-60",
                    isSelected && "bg-green-500/[0.06]"
                  )}
                >
                  <Avatar src={u.avatarUrl} alt={u.username} size={42} />
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-[14px] font-bold text-white">
                      {u.displayName ?? u.username}
                    </div>
                    <div className="truncate text-[12.5px] text-ink-400">@{u.username}</div>
                  </div>
                  {groupMode ? (
                    <span
                      className={cn(
                        "flex h-5 w-5 shrink-0 items-center justify-center rounded-full border transition",
                        isSelected
                          ? "border-green-400 bg-green-400 text-black"
                          : "border-ink-600"
                      )}
                    >
                      {isSelected && <Check size={13} strokeWidth={3} />}
                    </span>
                  ) : (
                    creating === u.id && (
                      <Loader2 size={16} className={cn("shrink-0 animate-spin text-ink-400")} />
                    )
                  )}
                </button>
              );
            })
          )}
        </div>

        {/* Group create footer */}
        {groupMode && (
          <div className="shrink-0 border-t border-ink-800 p-3">
            <button
              type="button"
              onClick={createGroup}
              disabled={selected.length < 2 || creating === "__group__"}
              className="flex h-11 w-full items-center justify-center gap-2 rounded-xl bg-green-500 text-[15px] font-extrabold text-black transition hover:bg-green-400 active:scale-[0.98] disabled:opacity-50 disabled:hover:bg-green-500"
            >
              {creating === "__group__" ? (
                <Loader2 size={16} className="animate-spin" />
              ) : (
                `Create Group${selected.length >= 2 ? ` (${selected.length})` : ""}`
              )}
            </button>
            {selected.length < 2 && (
              <p className="mt-1.5 text-center text-[11.5px] text-ink-500">
                Select at least 2 people.
              </p>
            )}
          </div>
        )}
      </div>
    </div>,
    document.body
  );
}
