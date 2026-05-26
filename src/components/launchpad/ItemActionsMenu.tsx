"use client";

// ItemActionsMenu — the ⋯ overflow menu shown on every row across the
// live Trading View panels (Trending, Recent Trades, Holders, Callouts,
// Live Chat). Two actions for now:
//   • Pin         — pins the row to the modal's top pinned area
//   • Send via DM  — sends the item as a direct message
//
// Portal-anchored (fixed, z-[210]) so it escapes the scrollable list's
// overflow clip and renders above the launch modal (z-[200]) — same
// mechanism as RepostEntryMenu.

import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { MoreVertical, Pin as PinIcon, Send } from "lucide-react";

export function ItemActionsMenu({
  label,
  onPin,
  onSendDM,
}: {
  /** Describes the row for a11y, e.g. "$BONK" or "@nightshade". */
  label: string;
  onPin: () => void;
  onSendDM: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const [pos, setPos] = useState<{ top: number; right: number } | null>(null);

  function openMenu() {
    const el = triggerRef.current;
    if (el) {
      const rect = el.getBoundingClientRect();
      setPos({ top: rect.bottom + 6, right: window.innerWidth - rect.right });
    }
    setOpen(true);
  }

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        onClick={(e) => {
          e.preventDefault();
          e.stopPropagation();
          if (open) setOpen(false);
          else openMenu();
        }}
        aria-label={`More options for ${label}`}
        title="More options"
        className="shrink-0 h-7 w-7 inline-flex items-center justify-center rounded-full text-ink-400 hover:text-white hover:bg-white/5 transition"
      >
        <MoreVertical size={15} />
      </button>
      {mounted &&
        open &&
        pos &&
        createPortal(
          <>
            <div
              className="fixed inset-0 z-[209]"
              onClick={(e) => {
                e.preventDefault();
                e.stopPropagation();
                setOpen(false);
              }}
            />
            <div
              role="menu"
              aria-label="Item options"
              className="fixed z-[210] min-w-[180px] rounded-xl border border-ink-600 bg-black shadow-2xl py-1"
              style={{ top: pos.top, right: pos.right }}
              onClick={(e) => e.stopPropagation()}
            >
              <button
                type="button"
                role="menuitem"
                onClick={(e) => {
                  e.stopPropagation();
                  onPin();
                  setOpen(false);
                }}
                className="w-full text-left px-3 py-2 text-sm text-white hover:bg-ink-800 inline-flex items-center gap-2"
              >
                <PinIcon size={14} />
                Pin
              </button>
              <button
                type="button"
                role="menuitem"
                onClick={(e) => {
                  e.stopPropagation();
                  onSendDM();
                  setOpen(false);
                }}
                className="w-full text-left px-3 py-2 text-sm text-white hover:bg-ink-800 inline-flex items-center gap-2"
              >
                <Send size={14} />
                Send via DM
              </button>
            </div>
          </>,
          document.body
        )}
    </>
  );
}
