"use client";

// RepostEntryMenu — a compact repost icon shown on each row of the
// Holders / Callouts lists. Tapping it opens a small Repost / Quote
// post menu for that specific holder or caller.
//
// The menu is portal-anchored (fixed, z-[210]) so it escapes the
// scrollable list's overflow clip and renders above the launch modal
// (which sits at z-[200]).
//
// NOTE: the Repost / Quote actions are UI-only for now — wiring them
// to actually create a timeline post is the deferred backend work
// (same rendering-layer-first scope as the rest of the Callouts /
// repost feature).

import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { PictureInPicture2, Quote, Repeat2 } from "lucide-react";

export function RepostEntryMenu({
  label,
  onRepost,
  onQuote,
  onReact,
  triggerClassName,
  active,
  triggerTitle,
  iconSize = 15,
}: {
  /** Describes the entry for a11y, e.g. "@nightshade" or "holder #3". */
  label: string;
  onRepost: () => void;
  onQuote: () => void;
  /** Opens the Clip Studio in reaction mode over this entry's token
   *  (camera green-screen/PiP — same system as clip reactions). */
  onReact?: () => void;
  /** Additive (dock semi round 33): the host's own trigger chrome — the
   *  semi-expanded modal's header wants a hollow rounded-square border.
   *  Omit → the shipped borderless round trigger, byte-identical. */
  triggerClassName?: string;
  /** Persistent "already reposted" state for the trigger (aria-pressed +
   *  the host's active classes); omit → no pressed semantics. */
  active?: boolean;
  triggerTitle?: string;
  /** Trigger glyph size; default 15 = the shipped rows. */
  iconSize?: number;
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
        aria-label={`Repost ${label}`}
        aria-pressed={active}
        title={triggerTitle ?? "Repost"}
        className={
          triggerClassName ??
          "shrink-0 h-7 w-7 inline-flex items-center justify-center rounded-full text-ink-400 hover:text-emerald-300 hover:bg-white/5 transition"
        }
      >
        <Repeat2 size={iconSize} />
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
              aria-label="Repost options"
              // w-max + block-level `flex` items (dock semi round 35): the
              // items were `inline-flex w-full`, so the intrinsic pass laid
              // the three side by side (~295px) and each then stretched to
              // that — a ~300px menu for ~95px of content. Width is now the
              // widest label, floored at 170px (the ⋮ menu's family).
              className="fixed z-[210] w-max min-w-[170px] rounded-xl border border-ink-600 bg-ink-800 shadow-2xl py-1"
              style={{ top: pos.top, right: pos.right }}
              onClick={(e) => e.stopPropagation()}
            >
              <button
                type="button"
                role="menuitem"
                onClick={(e) => {
                  e.stopPropagation();
                  onRepost();
                  setOpen(false);
                }}
                className="w-full text-left px-3 py-2 text-sm text-white hover:bg-ink-800 flex items-center gap-2"
              >
                <Repeat2 size={14} />
                Repost
              </button>
              <button
                type="button"
                role="menuitem"
                onClick={(e) => {
                  e.stopPropagation();
                  onQuote();
                  setOpen(false);
                }}
                className="w-full text-left px-3 py-2 text-sm text-white hover:bg-ink-800 flex items-center gap-2"
              >
                <Quote size={14} />
                Quote Post
              </button>
              {onReact && (
                <button
                  type="button"
                  role="menuitem"
                  onClick={(e) => {
                    e.stopPropagation();
                    onReact();
                    setOpen(false);
                  }}
                  className="w-full text-left px-3 py-2 text-sm text-white hover:bg-ink-800 flex items-center gap-2"
                >
                  <PictureInPicture2 size={14} />
                  React
                </button>
              )}
            </div>
          </>,
          document.body
        )}
    </>
  );
}
