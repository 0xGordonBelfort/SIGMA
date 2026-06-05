"use client";

// Vertical-column reaction popover used ONLY by the ClipViewerModal
// surfaces (main rail heart + per-comment hearts). Stays separate
// from the timeline / profile <ReactionButton> picker, which keeps
// its original horizontal row.
//
// The clip viewer modal is a narrow ~500px frame, so a horizontal
// 11-emoji picker fills almost the entire modal width. A vertical
// column anchored next to the heart sidesteps the horizontal-space
// squeeze entirely.
//
// Two anchor sides:
//   • "top"   — column appears ABOVE the heart, horizontally
//               centered on the heart. Used by the main rail heart
//               so the column "rises out of" the like button.
//   • "right" — column appears to the RIGHT of the heart, top-
//               aligned with the heart's top. Used by per-comment
//               hearts so the column extends into the empty space
//               of the comment row.
//
// Multiple selection: the picker accepts an array of selected
// emojis (not just one) so the user can build a stack of
// reactions, TikTok-style. Each already-picked emoji is highlighted
// with a red ring; tapping it again removes it from the stack.

import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { createPortal } from "react-dom";
import { cn } from "@/lib/utils";
import { REACTION_EMOJIS, type ReactionEmoji } from "./ReactionButton";

type Side = "top" | "right";

interface Props {
  /** Element the picker anchors to. */
  anchorRef: React.RefObject<HTMLElement | null>;
  /** Every emoji the user has currently picked — each one renders
   *  with a red selection ring. Tapping a selected emoji removes
   *  it (caller handles toggle logic in `onPick`). */
  selectedEmojis: string[];
  /** Where to render the picker relative to the anchor. */
  side: Side;
  /** Pixel gap between the anchor edge and the picker. */
  gap?: number;
  onPick: (emoji: ReactionEmoji) => void;
  onClose: () => void;
}

/** 8px breathing room from the viewport edge. */
const VIEWPORT_PAD = 8;

export function EmojiReactionPopover({
  anchorRef,
  selectedEmojis,
  side,
  gap = 8,
  onPick,
  onClose,
}: Props) {
  const popoverRef = useRef<HTMLDivElement>(null);
  // `null` until the first measurement — rendered with `visibility:
  // hidden` until then so the picker never flashes at (0,0).
  const [pos, setPos] = useState<{ top: number; left: number } | null>(null);

  // Recompute coords from the anchor + viewport. Logic per side:
  //
  //   "top"   — picker bottom = heart top - gap, horizontally
  //             centered on the heart. Flips below if no room above;
  //             clamps to viewport edge as last resort.
  //   "right" — picker left = heart right + gap, top-aligned with
  //             heart top so the column "drops out" of the heart's
  //             top. Flips left if no room right; clamps vertically.
  const recompute = useCallback(() => {
    const anchor = anchorRef.current;
    const popover = popoverRef.current;
    if (!anchor || !popover) return;

    const aRect = anchor.getBoundingClientRect();
    const pRect = popover.getBoundingClientRect();
    const vw = window.innerWidth;
    const vh = window.innerHeight;

    let left: number;
    let top: number;

    if (side === "top") {
      left = aRect.left + aRect.width / 2 - pRect.width / 2;
      top = aRect.top - pRect.height - gap;
      // Flip below if no room above.
      if (top < VIEWPORT_PAD) {
        const belowTop = aRect.bottom + gap;
        top =
          belowTop + pRect.height <= vh - VIEWPORT_PAD
            ? belowTop
            : Math.max(VIEWPORT_PAD, vh - pRect.height - VIEWPORT_PAD);
      }
      // Clamp horizontally.
      left = Math.max(
        VIEWPORT_PAD,
        Math.min(left, vw - pRect.width - VIEWPORT_PAD)
      );
    } else {
      // side === "right"
      left = aRect.right + gap;
      top = aRect.top;
      // Flip left if no room right.
      if (left + pRect.width > vw - VIEWPORT_PAD) {
        const leftSide = aRect.left - pRect.width - gap;
        left =
          leftSide >= VIEWPORT_PAD
            ? leftSide
            : Math.max(VIEWPORT_PAD, vw - pRect.width - VIEWPORT_PAD);
      }
      // Clamp vertically — push up if extending past the bottom.
      top = Math.max(
        VIEWPORT_PAD,
        Math.min(top, vh - pRect.height - VIEWPORT_PAD)
      );
    }

    setPos({ top, left });
  }, [anchorRef, gap, side]);

  // First measure runs before paint — picker never flashes at the
  // wrong coordinates.
  useLayoutEffect(() => {
    recompute();
  }, [recompute]);

  // Track viewport changes + ancestor scrolls so the picker stays
  // glued to the heart even if the user wheels the modal behind it.
  useEffect(() => {
    function onWindowChange() {
      recompute();
    }
    window.addEventListener("resize", onWindowChange);
    window.addEventListener("scroll", onWindowChange, true);
    return () => {
      window.removeEventListener("resize", onWindowChange);
      window.removeEventListener("scroll", onWindowChange, true);
    };
  }, [recompute]);

  // Outside-tap / Esc dismissal. The setTimeout(0) defer makes
  // sure we don't catch the same pointerdown that just opened
  // the popover.
  useEffect(() => {
    function onDocPointer(e: PointerEvent) {
      const popover = popoverRef.current;
      const anchor = anchorRef.current;
      const target = e.target as Node;
      if (popover && popover.contains(target)) return;
      if (anchor && anchor.contains(target)) return;
      onClose();
    }
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") onClose();
    }
    const id = setTimeout(() => {
      document.addEventListener("pointerdown", onDocPointer);
      window.addEventListener("keydown", onKey);
    }, 0);
    return () => {
      clearTimeout(id);
      document.removeEventListener("pointerdown", onDocPointer);
      window.removeEventListener("keydown", onKey);
    };
  }, [anchorRef, onClose]);

  // SSR guard.
  if (typeof document === "undefined") return null;

  return createPortal(
    <div
      ref={popoverRef}
      role="menu"
      aria-label="Pick a reaction"
      style={{
        position: "fixed",
        top: pos ? pos.top : 0,
        left: pos ? pos.left : 0,
        visibility: pos ? "visible" : "hidden",
      }}
      className="z-[1000] flex flex-col gap-1 px-1.5 py-1.5 rounded-2xl border border-ink-500 bg-ink-800 shadow-2xl animate-sigma-fade-in"
    >
      {REACTION_EMOJIS.map((e) => (
        <button
          key={e}
          type="button"
          role="menuitem"
          onClick={(ev) => {
            ev.stopPropagation();
            onPick(e);
          }}
          className={cn(
            "h-7 w-7 rounded-full inline-flex items-center justify-center text-[16px] leading-none transition active:scale-95",
            selectedEmojis.includes(e)
              ? "bg-red-500/20 ring-1 ring-red-500/60"
              : "hover:bg-ink-800"
          )}
          aria-label={`React with ${e}`}
          aria-pressed={selectedEmojis.includes(e)}
        >
          {e}
        </button>
      ))}
    </div>,
    document.body
  );
}
