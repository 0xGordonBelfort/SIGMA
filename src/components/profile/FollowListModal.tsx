"use client";

// Followers / Following as a modal with search (beta item 3, founder
// 2026-10-23: "Clicking followers or following in the profile header opens
// a modal listing those users with search"). The New Message modal's shell
// (portal, overlay, pill search); the rows, follow pills and infinite scroll
// are UserList's — the same component the /followers and /following pages
// render, in its modal variant. Search is server-side (?q= on the routes),
// debounced, and paginates like the unfiltered list.

import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { Loader2, Search as SearchIcon, X } from "lucide-react";
import { UserList } from "@/components/users/UserList";

export type FollowListKind = "followers" | "following";

export function FollowListModal({
  username,
  kind,
  count,
  onClose,
}: {
  username: string;
  kind: FollowListKind;
  /** The header's count — shown beside the title. */
  count?: number;
  onClose: () => void;
}) {
  const [mounted, setMounted] = useState(false);
  const [q, setQ] = useState("");
  const [debounced, setDebounced] = useState("");

  useEffect(() => setMounted(true), []);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);
  useEffect(() => {
    const t = setTimeout(() => setDebounced(q.trim()), 200);
    return () => clearTimeout(t);
  }, [q]);

  const title = kind === "followers" ? "Followers" : "Following";
  const endpoint = `/api/users/${encodeURIComponent(username)}/${kind}?limit=30${
    debounced ? `&q=${encodeURIComponent(debounced)}` : ""
  }`;
  const emptyText = debounced
    ? `No one here matches “${debounced}”.`
    : kind === "followers"
      ? "No followers yet."
      : "Not following anyone yet.";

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
        aria-label={title}
        data-testid={`follow-list-modal-${kind}`}
      >
        <div className="flex h-14 shrink-0 items-center justify-between gap-2 border-b border-ink-800 px-4">
          <h2 className="text-[16px] font-black text-white">
            {title}
            {typeof count === "number" && (
              <span className="ml-2 text-[12px] font-bold tabular-nums text-ink-500">{count.toLocaleString()}</span>
            )}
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

        <div className="shrink-0 px-4 pb-2 pt-3">
          <div className="flex h-10 items-center gap-2 rounded-full border border-ink-700 bg-ink-900 px-3.5 transition-colors focus-within:border-green-400/45">
            <SearchIcon size={15} className="shrink-0 text-ink-500" />
            <input
              autoFocus
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder={`Search ${title.toLowerCase()}`}
              aria-label={`Search ${title.toLowerCase()}`}
              className="min-w-0 flex-1 bg-transparent text-[13.5px] text-white placeholder:text-ink-500 focus:outline-none"
            />
            {q.trim() !== debounced && <Loader2 size={14} className="shrink-0 animate-spin text-ink-500" />}
          </div>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto">
          <UserList endpoint={endpoint} emptyText={emptyText} variant="modal" />
        </div>
      </div>
    </div>,
    document.body
  );
}
