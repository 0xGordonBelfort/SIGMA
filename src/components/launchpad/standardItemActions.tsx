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
}

/** Build the locked six-action list (order is part of the contract). An item
 *  with no handler is OMITTED, never rendered dead; the rest keep their
 *  order. */
export function standardItemActions(h: StandardMenuHandlers): ItemAction[] {
  const items: Array<Omit<ItemAction, "onClick"> & { onClick?: () => void }> = [
    { label: "Post", icon: Pencil, onClick: h.onPost },
    { label: "Quote Post", icon: Quote, onClick: h.onQuotePost },
    { label: "Send via DM", icon: Send, onClick: h.onSendDM },
    { label: "Pin to Live Room", icon: Pin, onClick: h.onPinLiveRoom },
    { label: "Video Overlay", icon: MonitorPlay, onClick: h.onVideoOverlay },
    { label: "React with Video", icon: PictureInPicture2, onClick: h.onReactVideo },
  ];
  return items.filter((a): a is ItemAction => typeof a.onClick === "function");
}

/** House bottom-center toast as a plain-DOM helper so ANY surface (even
 *  ones without a React toast host, e.g. board/screener rows) can show
 *  the standard stub messages. Mirrors useCardEngagement's toast look. */
export function flashItemToast(text: string): void {
  if (typeof document === "undefined") return;
  const host = document.createElement("div");
  host.className =
    "pointer-events-none fixed inset-x-0 bottom-6 z-[600] flex justify-center px-4";
  host.setAttribute("role", "status");
  const chip = document.createElement("div");
  chip.className =
    "animate-sigma-pop-in flex max-w-[88vw] items-center gap-2 rounded-xl border border-ink-600 bg-ink-800 px-4 py-2.5 text-[12.5px] font-semibold text-white shadow-2xl";
  chip.textContent = text;
  host.appendChild(chip);
  document.body.appendChild(host);
  window.setTimeout(() => host.remove(), 2600);
}
