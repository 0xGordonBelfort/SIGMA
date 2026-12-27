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
  /** Only says that it is coming: a phone's menu leaves it out. */
  soon?: boolean;
}

export function ItemActionsMenu({
  label,
  onPin,
  onSendDM,
  actions,
  dense = false,
  triggerClassName,
  triggerIconSize = 15,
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
  /** Override the ⋮ trigger's styling (e.g. the communities-grid square
   *  chip). Omitted → the classic round hover button. */
  triggerClassName?: string;
  triggerIconSize?: number;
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
  const menuRef = useRef<HTMLDivElement | null>(null);
  const [pos, setPos] = useState<{ top: number; right: number } | null>(null);

  function openMenu() {
    const el = triggerRef.current;
    if (el) {
      const rect = el.getBoundingClientRect();
      setPos({ top: rect.bottom + 6, right: window.innerWidth - rect.right });
    }
    setOpen(true);
  }

  // Post-open measurement: clamp inside the viewport and FLIP UP when the
  // dropdown would spill past the bottom edge (⋮ rows near the fold). The
  // first paint uses the optimistic below-the-trigger position, then this
  // layout effect corrects it before the user can perceive it.
  useEffect(() => {
    if (!open) return;
    const menu = menuRef.current;
    const trigger = triggerRef.current;
    if (!menu || !trigger) return;
    const mh = menu.offsetHeight;
    const mw = menu.offsetWidth;
    const r = trigger.getBoundingClientRect();
    let top = r.bottom + 6;
    if (top + mh > window.innerHeight - 8) top = Math.max(8, r.top - mh - 6);
    const right = Math.max(
      8,
      Math.min(window.innerWidth - mw - 8, window.innerWidth - r.right)
    );
    setPos((p) =>
      p && p.top === top && p.right === right ? p : { top, right }
    );
  }, [open]);

  // The menu is viewport-anchored (position:fixed) — close it whenever the
  // anchor could move or the user dismisses: scroll anywhere, resize, Escape.
  useEffect(() => {
    if (!open) return;
    const close = () => setOpen(false);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    const onScroll = (e: Event) => {
      // Ignore scrolls INSIDE the dropdown itself (long action lists).
      if (menuRef.current && e.target instanceof Node && menuRef.current.contains(e.target))
        return;
      // …and scrolls from containers the trigger does NOT live in. The menu is
      // anchored to its trigger, so only a scroll that can actually MOVE the
      // trigger invalidates the anchor. This listener is capture-phase on
      // window, so it also sees scrolls from every unrelated scroller on the
      // page: the /diamonds Collections tab runs three auto-scroll marquees
      // that write el.scrollLeft every 16ms, and a sibling rail was closing
      // the menu within a frame of it opening (hovering a rail pauses only
      // that rail) — every share kebab on that tab was unusable.
      const trigger = triggerRef.current;
      if (trigger && e.target instanceof Node && !e.target.contains(trigger)) return;
      close();
    };
    window.addEventListener("scroll", onScroll, { capture: true, passive: true });
    window.addEventListener("resize", close);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("scroll", onScroll, { capture: true });
      window.removeEventListener("resize", close);
      window.removeEventListener("keydown", onKey);
    };
  }, [open]);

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
        aria-haspopup="menu"
        aria-expanded={open}
        title="More options"
        className={
          triggerClassName ??
          "shrink-0 h-7 w-7 inline-flex items-center justify-center rounded-full text-ink-400 hover:text-white hover:bg-white/5 transition"
        }
      >
        <MoreVertical size={triggerIconSize} />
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
              ref={menuRef}
              role="menu"
              aria-label="Item options"
              // Round 37 (item 4): w-max — the platform-wide width fix.
              // position:fixed + a `right` offset + width:auto let the
              // browser's shrink-to-fit STRETCH the menu across the
              // whole space left of the trigger (a ~700px-wide menu on
              // board rows / pool rows / cue cards). width:max-content
              // pins it to its widest label; the min-w floor keeps the
              // house proportions.
              className={`fixed z-[210] w-max rounded-xl border border-ink-600 bg-ink-800 shadow-2xl py-1 ${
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
                    // Round 24 (standard ⋮): compact rows + a fixed icon
                    // COLUMN so labels align across every menu app-wide.
                    // Round 37 (item 4): block-level `flex` with NO w-full —
                    // a percentage width inside the wrapper's max-content
                    // sizing hits the cyclic-percentage fallback and
                    // stretched the whole menu to the available viewport
                    // space (~700px). Block boxes stretch to the menu's
                    // width on their own.
                    className={`flex whitespace-nowrap text-left px-3 py-[7px] text-[13px] font-medium text-white hover:bg-ink-700/70 items-center gap-2.5${
                      action.soon ? " max-lg:hidden" : ""
                    }`}
                  >
                    <span className="inline-flex w-[18px] shrink-0 items-center justify-center text-ink-300">
                      <Icon size={14} />
                    </span>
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
