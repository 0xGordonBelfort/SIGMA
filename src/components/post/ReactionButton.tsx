"use client";

// Long-press reaction picker for the like button.
//
// Behavior:
//   - Desktop: single tap toggles ❤️ exactly like before — no picker
//     ever opens. Keeps muscle memory + screen-reader semantics intact.
//   - Mobile (touch): single tap toggles ❤️; touch-and-hold for ~450ms
//     pops a 9-emoji picker above the button. Tapping any emoji sets
//     it as the reaction (replacing the previous one if any).
//
// Counts: API treats every emoji as one "like" so the points engine
// stays unchanged (3 points per liker per post, no double-counting on
// emoji swap). The button label shows the total reaction count;
// the row of chips beneath the post (rendered separately by
// <ReactionSummary>) shows the per-emoji breakdown.

import { useEffect, useRef, useState } from "react";
import { Heart } from "lucide-react";
import { cn } from "@/lib/utils";

// Single source of truth for every long-press reaction picker in
// the app — used by:
//   • The For You / timeline post Heart (this file's <ReactionButton>)
//   • The ClipViewerModal main rail Heart (<ClipReactionButton>)
//   • Per-comment hearts inside <InteractiveCommentsSheet>
// Adding or removing an emoji here updates every surface at once,
// so the picker is identical regardless of where it pops.
//
// Order is "popular first" — ❤️ stays the lead because it's the
// short-tap default, then the other big-usage reactions (laugh,
// fire, 100, clap), then the lower-frequency long-tail.
export const REACTION_EMOJIS = [
  "❤️",
  "😂",
  "🔥",
  "💯",
  "👏",
  "😢",
  "😡",
  "💀",
  "👍",
  "👎",
  "⭕",
] as const;
export type ReactionEmoji = (typeof REACTION_EMOJIS)[number];

const LONG_PRESS_MS = 450;

export function ReactionButton({
  liked,
  reactionEmoji,
  count,
  onSetReaction,
  onClear,
}: {
  liked: boolean;
  /** Which emoji the viewer reacted with (or null when not reacted). */
  reactionEmoji: string | null;
  count: number;
  /** Called with the chosen emoji — also handles toggling the heart on
   *  short-tap (caller decides whether to clear or apply). */
  onSetReaction: (emoji: ReactionEmoji) => void;
  /** Called when the viewer short-taps an already-liked button. */
  onClear: () => void;
}) {
  const [pickerOpen, setPickerOpen] = useState(false);
  const longPressTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const fireLongPress = useRef(false);
  const rootRef = useRef<HTMLDivElement>(null);

  // Close picker on outside tap / Esc.
  useEffect(() => {
    if (!pickerOpen) return;
    function onDocPointer(e: PointerEvent) {
      if (!rootRef.current) return;
      if (!rootRef.current.contains(e.target as Node)) setPickerOpen(false);
    }
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") setPickerOpen(false);
    }
    document.addEventListener("pointerdown", onDocPointer);
    window.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onDocPointer);
      window.removeEventListener("keydown", onKey);
    };
  }, [pickerOpen]);

  // Touch-only long-press detection. Pointer events with `pointerType`
  // would also fire for mouse, but we want desktop to keep its
  // single-tap behavior. We gate on touchstart so a desktop user
  // holding the mouse button never triggers the picker.
  function onTouchStart() {
    fireLongPress.current = false;
    if (longPressTimer.current) clearTimeout(longPressTimer.current);
    longPressTimer.current = setTimeout(() => {
      fireLongPress.current = true;
      setPickerOpen(true);
    }, LONG_PRESS_MS);
  }
  function onTouchEnd() {
    if (longPressTimer.current) {
      clearTimeout(longPressTimer.current);
      longPressTimer.current = null;
    }
  }
  function onTouchCancel() {
    if (longPressTimer.current) {
      clearTimeout(longPressTimer.current);
      longPressTimer.current = null;
    }
  }

  function handleClick(e: React.MouseEvent) {
    // Suppress the click that follows the long-press release on mobile
    // browsers (they synthesize a click after touchend even when the
    // long-press timer fired). Without this, the picker would open and
    // immediately race a click event that toggles the heart.
    if (fireLongPress.current) {
      fireLongPress.current = false;
      e.preventDefault();
      return;
    }
    if (liked) {
      onClear();
    } else {
      onSetReaction("❤️");
    }
  }

  return (
    <div ref={rootRef} className="relative inline-flex">
      <button
        type="button"
        onClick={handleClick}
        onTouchStart={onTouchStart}
        onTouchEnd={onTouchEnd}
        onTouchCancel={onTouchCancel}
        onContextMenu={(e) => e.preventDefault()}
        aria-label={liked ? "Remove reaction" : "Like"}
        className={cn(
          "flex items-center gap-1.5 text-sm transition group select-none",
          liked ? "text-red-500" : "text-ink-400 hover:text-red-400"
        )}
      >
        <span className="h-8 w-8 rounded-full inline-flex items-center justify-center transition group-hover:bg-ink-800/60">
          {liked && reactionEmoji && reactionEmoji !== "❤️" ? (
            <span className="text-[16px] leading-none">{reactionEmoji}</span>
          ) : (
            <Heart size={16} fill={liked ? "currentColor" : "none"} />
          )}
        </span>
        {count > 0 && <span className="text-xs">{formatCount(count)}</span>}
      </button>

      {pickerOpen && (
        <div
          role="menu"
          aria-label="Pick a reaction"
          className="absolute z-30 -top-12 left-1/2 -translate-x-1/2 px-2 py-1.5 rounded-full border border-ink-500 bg-ink-800 shadow-2xl flex items-center gap-1 animate-sigma-fade-in"
        >
          {REACTION_EMOJIS.map((e) => (
            <button
              key={e}
              type="button"
              role="menuitem"
              onClick={() => {
                setPickerOpen(false);
                onSetReaction(e);
              }}
              className={cn(
                "h-8 w-8 rounded-full inline-flex items-center justify-center text-[18px] leading-none transition active:scale-95",
                reactionEmoji === e
                  ? "bg-red-500/20"
                  : "hover:bg-ink-800"
              )}
              aria-label={`React with ${e}`}
            >
              {e}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

/**
 * Facebook-style reaction summary row — small chips under the post body
 * showing the top emojis + their counts. Empty array → renders nothing.
 */
export function ReactionSummary({
  reactions,
  viewerEmoji,
}: {
  reactions: { emoji: string; count: number }[];
  viewerEmoji: string | null;
}) {
  const visible = reactions.filter((r) => r.count > 0);
  if (visible.length === 0) return null;
  return (
    <div className="mt-2 flex flex-wrap gap-1.5">
      {visible.slice(0, 9).map((r) => (
        <span
          key={r.emoji}
          className={cn(
            "inline-flex items-center gap-1 px-2 py-0.5 rounded-full border text-[11px] tabular-nums",
            viewerEmoji === r.emoji
              ? "border-red-500/60 bg-red-500/10 text-white"
              : "border-ink-600 bg-ink-900/40 text-ink-200"
          )}
        >
          <span className="text-[13px] leading-none">{r.emoji}</span>
          <span className="font-bold">{formatCount(r.count)}</span>
        </span>
      ))}
    </div>
  );
}

function formatCount(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}K`;
  return String(n);
}
