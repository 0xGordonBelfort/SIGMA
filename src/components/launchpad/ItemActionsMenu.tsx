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
import { MoreVertical, Pin as PinIcon, Send, type LucideIcon } from "lucide-react";

export interface ItemAction {
  label: string;
  icon: LucideIcon;
  onClick: () => void;
}

export function ItemActionsMenu({
  label,
  onPin,
  onSendDM,
  actions,
  dense = false,
}: {
  /** Describes the row for a11y, e.g. "$BONK" or "@nightshade". */
  label: string;
  onPin?: () => void;
  onSendDM?: () => void;
  /** Custom action list. When provided it overrides the default
   *  Pin + Send-via-DM pair — the pinned bar passes Unpin here. */
  actions?: ItemAction[];
  /** Tighten the dropdown to fit its (short) labels instead of the default
   *  180px floor — used on the /streams cards where the wide menu left dead
   *  space. Launchpad panels leave it off. */
  dense?: boolean;
}) {
  const resolvedActions: ItemAction[] =
    actions ??
    [
      ...(onPin ? [{ label: "Pin", icon: PinIcon, onClick: onPin }] : []),
      ...(onSendDM
        ? [{ label: "Send via DM", icon: Send, onClick: onSendDM }]
        : []),
    ];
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
              className={`fixed z-[210] rounded-xl border border-ink-600 bg-ink-800 shadow-2xl py-1 ${
                dense ? "min-w-[7.5rem]" : "min-w-[180px]"
              }`}
              style={{ top: pos.top, right: pos.right }}
              onClick={(e) => e.stopPropagation()}
            >
              {resolvedActions.map((action) => {
                const Icon = action.icon;
                return (
                  <button
                    key={action.label}
                    type="button"
                    role="menuitem"
                    onClick={(e) => {
                      e.stopPropagation();
                      action.onClick();
                      setOpen(false);
                    }}
                    className="w-full whitespace-nowrap text-left px-3 py-2 text-sm text-white hover:bg-ink-800 inline-flex items-center gap-2"
                  >
                    <Icon size={14} />
                    {action.label}
                  </button>
                );
              })}
            </div>
          </>,
          document.body
        )}
    </>
  );
}
