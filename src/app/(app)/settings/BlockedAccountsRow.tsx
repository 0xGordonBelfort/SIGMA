"use client";

// Settings → Privacy & Safety → Blocked accounts.
//
// The trigger row clones the ModalLinkRow / ModalComingSoonRow chrome
// from settings/page.tsx (same icon badge, typography, and border) so
// it sits seamlessly inside the Privacy & Safety modal. The popup
// clones the SubscriptionCard manage-modal shell, and the user rows
// clone the NotificationsSettings reminder-row pattern (avatar +
// name + @handle + pill button).
import { createPortal } from "react-dom";
import { useEffect, useState } from "react";
import Link from "next/link";
import { ChevronRight, Loader2, Lock, X } from "lucide-react";
import { Avatar } from "@/components/ui/Avatar";

interface BlockRow {
  id: string;
  user: {
    id: string;
    username: string;
    displayName: string | null;
    avatarUrl: string | null;
  };
}

export function BlockedAccountsRow() {
  const [open, setOpen] = useState(false);

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="w-full flex items-center gap-3 px-3.5 py-3 rounded-xl border border-ink-700/80 bg-ink-900/40 hover:bg-ink-800/60 hover:border-ink-600 transition text-left"
      >
        <span className="h-9 w-9 shrink-0 rounded-full border border-ink-700 bg-ink-800 inline-flex items-center justify-center">
          <Lock size={14} className="text-ink-100" />
        </span>
        <span className="flex-1 min-w-0">
          <span className="block text-[14px] font-bold text-white">
            Blocked accounts
          </span>
          <span className="block text-[12px] text-ink-400 truncate">
            See and unblock the accounts you&apos;ve blocked across feeds,
            replies, and DMs.
          </span>
        </span>
        <ChevronRight size={15} className="text-ink-400 shrink-0" aria-hidden />
      </button>

      {open && <BlockedAccountsModal onClose={() => setOpen(false)} />}
    </>
  );
}

function BlockedAccountsModal({ onClose }: { onClose: () => void }) {
  // null = still loading.
  const [blocks, setBlocks] = useState<BlockRow[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") onClose();
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  useEffect(() => {
    let cancelled = false;
    fetch("/api/me/blocks")
      .then(async (res) => {
        if (!res.ok) {
          const data = await res.json().catch(() => ({}));
          throw new Error(data.error ?? `Load failed (${res.status})`);
        }
        return res.json();
      })
      .then((data) => {
        if (!cancelled) setBlocks(data.blocks ?? []);
      })
      .catch((err) => {
        if (!cancelled) setError((err as Error).message);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  async function unblock(username: string) {
    const prev = blocks;
    setBlocks((bs) => (bs ?? []).filter((b) => b.user.username !== username));
    const res = await fetch(`/api/users/${username}/block`, {
      method: "DELETE",
    }).catch(() => null);
    // Revert on failure.
    if (!res || !res.ok) setBlocks(prev);
  }

  // Portal to <body>: the settings wrapper carries `@container`
  // (container-type establishes a containing block), which would trap
  // a fixed-position overlay inside the column instead of the viewport.
  return createPortal(
    // z-[200]: below the z-[100] mobile BottomMobileNav this dialog was
    // painted over — and the nav stayed tappable — at 375px.
    <div className="fixed inset-0 z-[200] flex items-center justify-center px-4">
      <div
        className="absolute inset-0 bg-black/70 backdrop-blur-sm"
        onClick={onClose}
      />
      <div className="relative w-full max-w-sm rounded-2xl border border-ink-600 bg-ink-800 shadow-2xl">
        <div className="flex items-center justify-between px-5 py-4 border-b border-ink-700">
          <h3 className="text-base font-bold">Blocked accounts</h3>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="h-8 w-8 inline-flex items-center justify-center rounded-full hover:bg-ink-700 transition"
          >
            <X size={16} />
          </button>
        </div>

        <div className="px-5 py-4 max-h-[60vh] overflow-y-auto">
          {error ? (
            <div className="text-xs text-red-400">{error}</div>
          ) : blocks === null ? (
            <div className="flex items-center justify-center py-8 text-ink-400">
              <Loader2 size={18} className="animate-spin" />
            </div>
          ) : blocks.length === 0 ? (
            <div className="rounded-2xl border border-ink-600 px-4 py-8 text-center text-ink-400 text-sm">
              You haven&apos;t blocked anyone.
            </div>
          ) : (
            <div className="rounded-2xl border border-ink-600 divide-y divide-ink-700">
              {blocks.map((b) => (
                <div key={b.id} className="flex items-center gap-3 px-3 py-2.5">
                  <Link
                    href={`/profile/${b.user.username}`}
                    className="flex items-center gap-3 flex-1 min-w-0 hover:opacity-80 transition"
                  >
                    <Avatar
                      src={b.user.avatarUrl}
                      alt={b.user.username}
                      size={36}
                      className="!rounded-xl"
                    />
                    <div className="min-w-0">
                      <div className="font-bold truncate">
                        {b.user.displayName ?? b.user.username}
                      </div>
                      <div className="text-xs text-ink-400 truncate">
                        @{b.user.username}
                      </div>
                    </div>
                  </Link>
                  <button
                    type="button"
                    onClick={() => unblock(b.user.username)}
                    className="h-8 px-2.5 rounded-full text-[11px] font-bold transition border bg-transparent text-ink-200 border-ink-600 hover:bg-ink-800"
                  >
                    Unblock
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  , document.body);
}
