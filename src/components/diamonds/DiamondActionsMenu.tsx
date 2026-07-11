"use client";

// A small three-dot actions menu, visually matching the app's ItemActionsMenu (ink-800
// dropdown, ink-600 border). Shared across the Vault's Recent Reveals (Post / Repost /
// Send via DM), the floor chart, and the Marketplace listing cards (Post / Quote Post /
// Send via DM). The dropdown is PORTALED to body at z-[300] so it sits above any hover-card
// popover (an in-flow dropdown would be trapped under it by the row's stacking context),
// and the trigger stopPropagation()s so it doesn't fire a parent row's click / card link.
// FRONT-END ONLY: the item handlers are stubs until the social wiring lands — except
// "React", which fires the consumer's onReact (Clip Studio in reaction mode) for real.
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { MoreVertical, PenSquare, PictureInPicture2, Quote, Repeat2, Send, type LucideIcon } from "lucide-react";

export type DiamondMenuItem = { label: string; icon: LucideIcon };

// Recent Reveals variant.
export const REVEAL_MENU_ITEMS: DiamondMenuItem[] = [
  { label: "Post", icon: PenSquare },
  { label: "Repost", icon: Repeat2 },
  { label: "Send via DM", icon: Send },
];

// Share variant — the floor chart + the Marketplace listing cards.
export const SHARE_MENU_ITEMS: DiamondMenuItem[] = [
  { label: "Post", icon: PenSquare },
  { label: "Quote Post", icon: Quote },
  { label: "React", icon: PictureInPicture2 },
  { label: "Send via DM", icon: Send },
];

const MENU_W = 160;

export function DiamondActionsMenu({
  items = REVEAL_MENU_ITEMS,
  onReact,
}: {
  items?: DiamondMenuItem[];
  /** Fired by the "React" item (SHARE variant) — opens the Clip Studio in
   *  reaction mode over the consumer's subject. */
  onReact?: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState<{ top: number; left: number } | null>(null);
  const ref = useRef<HTMLDivElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      const t = e.target as Node;
      if (ref.current?.contains(t) || menuRef.current?.contains(t)) return;
      setOpen(false);
    };
    document.addEventListener("mousedown", onDown);
    return () => document.removeEventListener("mousedown", onDown);
  }, [open]);

  const toggle = () => {
    if (open) {
      setOpen(false);
      return;
    }
    const r = ref.current?.getBoundingClientRect();
    if (r) {
      setPos({
        top: r.bottom + 4,
        left: Math.min(Math.max(8, r.right - MENU_W), window.innerWidth - MENU_W - 8),
      });
    }
    setOpen(true);
  };

  return (
    <div ref={ref} className="relative">
      <button
        type="button"
        aria-label="More"
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={(e) => {
          // don't let the click bubble to a parent click target (Recent Reveals row / card link)
          e.stopPropagation();
          toggle();
        }}
        className="grid h-7 w-7 place-items-center rounded-full text-ink-400 transition hover:bg-white/5 hover:text-white"
      >
        <MoreVertical size={15} />
      </button>
      {open &&
        pos &&
        createPortal(
          <div
            ref={menuRef}
            role="menu"
            style={{ position: "fixed", top: pos.top, left: pos.left, width: MENU_W }}
            className="z-[300] overflow-hidden rounded-xl border border-ink-600 bg-ink-800 py-1 shadow-2xl"
          >
            {items.map((it) => (
              <button
                key={it.label}
                type="button"
                role="menuitem"
                onClick={() => {
                  setOpen(false);
                  if (it.label === "React") onReact?.();
                }}
                className="inline-flex w-full items-center gap-2 px-3 py-2 text-left text-sm text-white transition hover:bg-ink-700"
              >
                <it.icon size={14} />
                {it.label}
              </button>
            ))}
          </div>,
          document.body
        )}
    </div>
  );
}
