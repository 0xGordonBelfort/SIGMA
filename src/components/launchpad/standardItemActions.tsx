"use client";

// standardItemActions — round 24: THE standard ⋮ menu. Exact options,
// exact order, every asset surface:
//
//   Post · Quote Post · Send via DM · Pin to Live Room · Video Overlay ·
//   React with Video
//
// Each surface supplies its own handlers (wired to the EXISTING flows —
// repost/post composer, quote modal, share-DM picker, the pin flow where
// one exists, ReactStudioLauncher); "Video Overlay" has no live-room
// overlay launcher outside the room shell yet, so a surface either stubs it
// with the house toast below or omits the handler (the item is then left
// out of the menu).

import type { ItemAction } from "./ItemActionsMenu";
import {
  MonitorPlay,
  Pencil,
  Pin,
  PictureInPicture2,
  Quote,
  Send,
} from "lucide-react";

export interface StandardMenuHandlers {
  /** Optional ONLY because a subject may be unable to back it: Post and
   *  Quote Post write a token Q-card (POST /api/posts { quotedLaunchMint }),
   *  which the server refuses with LAUNCH_NOT_FOUND for any mint without a
   *  TokenLaunch row — every external DEX pair. A surface that knows its
   *  subject cannot be quoted omits the handler, and the item is left out of
   *  the menu rather than shown as a control that can only fail. */
  onPost?: () => void;
  onQuotePost?: () => void;
  onSendDM: () => void;
  /** Optional for the same reason: a surface with no live room to pin to,
   *  or no overlay launcher (Video Overlay has none outside the room shell),
   *  omits the handler and the item is left out instead of toasting
   *  "coming soon". */
  onPinLiveRoom?: () => void;
  onVideoOverlay?: () => void;
  onReactVideo: () => void;
  /** Which of the items above only say that they are coming on this surface.
   *  The desktop's menu keeps them; a phone's leaves them out (founder,
   *  2026-12-27, of the phone: "Market ready"). */
  soon?: readonly ("onSendDM" | "onPinLiveRoom" | "onVideoOverlay")[];
}

/** Build the locked six-action list (order is part of the contract). An item
 *  with no handler is OMITTED, never rendered dead; the rest keep their
 *  order. */
export function standardItemActions(h: StandardMenuHandlers): ItemAction[] {
  const items: Array<Omit<ItemAction, "onClick"> & { onClick?: () => void }> = [
    { label: "Post", icon: Pencil, onClick: h.onPost },
    { label: "Quote Post", icon: Quote, onClick: h.onQuotePost },
    { label: "Send via DM", icon: Send, onClick: h.onSendDM, soon: h.soon?.includes("onSendDM") },
    { label: "Pin to Live Room", icon: Pin, onClick: h.onPinLiveRoom, soon: h.soon?.includes("onPinLiveRoom") },
    { label: "Video Overlay", icon: MonitorPlay, onClick: h.onVideoOverlay, soon: h.soon?.includes("onVideoOverlay") },
    { label: "React with Video", icon: PictureInPicture2, onClick: h.onReactVideo },
  ];
  return items.filter((a): a is ItemAction => typeof a.onClick === "function");
}

/** One button inside a toast (the post-trade prompt's "Add thesis"). */
export interface ItemToastAction {
  label: string;
  onClick: () => void;
}

/** How long a toast that carries actions stays up: long enough to reach. */
const ACTION_TOAST_MS = 8000;

/** House bottom-center toast as a plain-DOM helper so ANY surface (even
 *  ones without a React toast host, e.g. board/screener rows) can show
 *  the standard stub messages. Mirrors useCardEngagement's toast look.
 *
 *  With `actions`, the same chip carries those buttons and sits in the
 *  top-right corner instead (the post-trade prompt), clear of a trade's own
 *  bottom-center message, and stays up longer. Returns a function that takes
 *  the toast down (safe to call more than once). */
export function flashItemToast(text: string, opts?: { actions?: readonly ItemToastAction[] }): () => void {
  if (typeof document === "undefined") return () => {};
  const actions = opts?.actions ?? [];
  const host = document.createElement("div");
  host.className =
    actions.length > 0
      ? "pointer-events-none fixed right-4 top-[68px] z-[600] flex justify-end pl-4"
      : "pointer-events-none fixed inset-x-0 bottom-6 z-[600] flex justify-center px-4";
  host.setAttribute("role", "status");
  const chip = document.createElement("div");
  chip.className =
    "animate-sigma-pop-in flex max-w-[88vw] items-center gap-2 rounded-xl border border-ink-600 bg-ink-800 px-4 py-2.5 text-[12.5px] font-semibold text-white shadow-2xl";
  let timer = 0;
  const remove = () => {
    window.clearTimeout(timer);
    host.remove();
  };
  if (actions.length === 0) {
    chip.textContent = text;
  } else {
    chip.classList.add("pointer-events-auto");
    const label = document.createElement("span");
    label.textContent = text;
    chip.appendChild(label);
    for (const a of actions) {
      const b = document.createElement("button");
      b.type = "button";
      b.className = "rounded-lg border border-ink-600 px-2.5 py-1 font-semibold text-white hover:bg-ink-600";
      b.textContent = a.label;
      b.addEventListener("click", () => {
        remove();
        a.onClick();
      });
      chip.appendChild(b);
    }
  }
  host.appendChild(chip);
  document.body.appendChild(host);
  timer = window.setTimeout(remove, actions.length > 0 ? ACTION_TOAST_MS : 2600);
  return remove;
}
