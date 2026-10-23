"use client";

// Group members — the roster of a group DM plus "Add people" (beta item 1,
// founder 2026-10-23). Opened from the group header in ConversationThread.
// Same shell as NewMessageModal (portal, overlay, pill search, people rows);
// the picker sources come from usePeoplePicker so both modals offer the
// same Suggested list and the same live search.
//
// Adding posts to POST /api/conversations/[id]/participants and hands the
// fresh roster back through onAdded, so the header count and member list
// update without a reload. Other open clients get a members_changed tick.

import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { Check, Loader2, Search as SearchIcon, UserPlus, X } from "lucide-react";
import { Avatar } from "@/components/ui/Avatar";
import type { UserBadge } from "@/components/org/BadgeIcon";
import { cn } from "@/lib/utils";
import { usePeopleSearch, usePeopleSuggestions, type Person } from "./usePeoplePicker";

export interface GroupMember extends Person {
  badges?: UserBadge[];
}

/** Why an add was refused, in the user's terms. Mirrors the branches of
 *  POST /api/conversations/[id]/participants exactly. */
export function addMembersFailureMessage(status: number, code?: string, max?: number): string {
  if (status === 429) return "Slow down — try again in a moment.";
  if (status === 403) {
    return code === "BLOCKED"
      ? "Someone in this group can't be added together with one of these people."
      : "You can't add people to this conversation.";
  }
  if (status === 404) return "One of those accounts no longer exists.";
  if (status === 400) {
    if (code === "GROUP_FULL") return `Groups hold up to ${max ?? 20} people.`;
    if (code === "NOT_A_GROUP") return "Start a group from New Message to add more people.";
    if (code === "NO_NEW_MEMBERS") return "Everyone you picked is already here.";
    return "Those people couldn't be added as picked.";
  }
  if (status === 401) return "You're signed out. Reload and sign in to add people.";
  return "Couldn't add people. Try again.";
}

export function GroupMembersModal({
  conversationId,
  members,
  currentUserId,
  onAdded,
  onClose,
}: {
  conversationId: string;
  /** Everyone in the thread except the viewer. */
  members: GroupMember[];
  currentUserId: string;
  onAdded: (others: GroupMember[]) => void;
  onClose: () => void;
}) {
  const [mounted, setMounted] = useState(false);
  const [q, setQ] = useState("");
  const [selected, setSelected] = useState<Person[]>([]);
  const [adding, setAdding] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { people, loading: loadingList } = usePeopleSuggestions();
  const { results, searching } = usePeopleSearch(q);

  useEffect(() => setMounted(true), []);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const memberIds = new Set([currentUserId, ...members.map((m) => m.id)]);
  const searchMode = q.trim().length > 0;
  // People already in the group are not offered again.
  const list = (searchMode ? results : people).filter((u) => !memberIds.has(u.id));

  function toggleSelect(u: Person) {
    setSelected((s) =>
      s.some((x) => x.id === u.id) ? s.filter((x) => x.id !== u.id) : [...s, u]
    );
  }

  async function addSelected() {
    if (adding || selected.length === 0) return;
    setAdding(true);
    setError(null);
    try {
      const res = await fetch(`/api/conversations/${conversationId}/participants`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ userIds: selected.map((s) => s.id) }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        others?: GroupMember[];
        error?: string;
        max?: number;
      };
      if (res.ok && Array.isArray(data.others)) {
        onAdded(data.others);
        setSelected([]);
        setQ("");
        setAdding(false);
        return;
      }
      setError(addMembersFailureMessage(res.status, data.error, data.max));
    } catch {
      setError("Couldn't reach Sigma. Check your connection and try again.");
    }
    setAdding(false);
  }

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
        aria-label="Group members"
        data-testid="group-members-modal"
      >
        <div className="flex h-14 shrink-0 items-center justify-between gap-2 border-b border-ink-800 px-4">
          <h2 className="text-[16px] font-black text-white">
            Group members
            <span className="ml-2 text-[12px] font-bold text-ink-500">{members.length + 1}</span>
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="inline-flex h-8 w-8 items-center justify-center rounded-full text-ink-400 transition hover:bg-white/10 hover:text-white"
          >
            <X size={18} />
          </button>
        </div>

        {/* Add people — pill search, same recipe as New Message. */}
        <div className="shrink-0 px-4 pt-3">
          <div className="flex h-10 items-center gap-2 rounded-full border border-ink-700 bg-ink-900 px-3.5 transition-colors focus-within:border-green-400/45">
            <UserPlus size={15} className="shrink-0 text-green-400" />
            <input
              autoFocus
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder="Add people"
              aria-label="Add people"
              className="min-w-0 flex-1 bg-transparent text-[13.5px] text-white placeholder:text-ink-500 focus:outline-none"
            />
            {searching ? (
              <Loader2 size={14} className="shrink-0 animate-spin text-ink-500" />
            ) : (
              <SearchIcon size={15} className="shrink-0 text-ink-500" />
            )}
          </div>
          {selected.length > 0 && (
            <div className="mt-2 flex flex-wrap gap-1.5">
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

        {error && (
          <p role="alert" className="shrink-0 px-4 pt-2 text-[12.5px] text-red-400">
            {error}
          </p>
        )}

        <div className="min-h-0 flex-1 overflow-y-auto px-2 py-1">
          {/* Candidates first while picking, so the add target is in view. */}
          <div className="px-2 pb-1 pt-2 text-[10px] font-bold uppercase tracking-wider text-ink-500">
            {searchMode ? "Results" : "Suggested"}
          </div>
          {loadingList && !searchMode ? (
            <div className="flex justify-center py-6">
              <Loader2 size={18} className="animate-spin text-ink-400" />
            </div>
          ) : list.length === 0 ? (
            <div className="px-3 py-6 text-center text-[13px] text-ink-500">
              {searchMode ? `No people match “${q}”.` : "Search for someone to add."}
            </div>
          ) : (
            list.map((u) => {
              const isSelected = selected.some((s) => s.id === u.id);
              return (
                <button
                  key={u.id}
                  type="button"
                  onClick={() => toggleSelect(u)}
                  className={cn(
                    "flex w-full items-center gap-3 rounded-xl px-2.5 py-2 text-left transition hover:bg-white/[0.05]",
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
                  <span
                    className={cn(
                      "flex h-5 w-5 shrink-0 items-center justify-center rounded-full border transition",
                      isSelected ? "border-green-400 bg-green-400 text-black" : "border-ink-600"
                    )}
                  >
                    {isSelected && <Check size={13} strokeWidth={3} />}
                  </span>
                </button>
              );
            })
          )}

          <div className="px-2 pb-1 pt-3 text-[10px] font-bold uppercase tracking-wider text-ink-500">
            In this group
          </div>
          <div className="flex items-center gap-3 rounded-xl px-2.5 py-2">
            <span className="flex h-[42px] w-[42px] items-center justify-center rounded-full bg-green-500/15 text-[12px] font-black text-green-300 ring-1 ring-inset ring-green-400/25">
              You
            </span>
            <div className="truncate text-[13px] text-ink-400">You</div>
          </div>
          {members.map((m) => (
            <div key={m.id} className="flex items-center gap-3 rounded-xl px-2.5 py-2" data-testid="group-member-row">
              <Avatar src={m.avatarUrl} alt={m.username} size={42} />
              <div className="min-w-0 flex-1">
                <div className="truncate text-[14px] font-bold text-white">
                  {m.displayName ?? m.username}
                </div>
                <div className="truncate text-[12.5px] text-ink-400">@{m.username}</div>
              </div>
            </div>
          ))}
        </div>

        <div className="shrink-0 border-t border-ink-800 p-3">
          <button
            type="button"
            onClick={addSelected}
            disabled={selected.length === 0 || adding}
            data-testid="group-members-add"
            className="flex h-11 w-full items-center justify-center gap-2 rounded-xl bg-green-500 text-[15px] font-extrabold text-black transition hover:bg-green-400 active:scale-[0.98] disabled:opacity-50 disabled:hover:bg-green-500"
          >
            {adding ? (
              <Loader2 size={16} className="animate-spin" />
            ) : (
              `Add${selected.length > 0 ? ` (${selected.length})` : " people"}`
            )}
          </button>
        </div>
      </div>
    </div>,
    document.body
  );
}
