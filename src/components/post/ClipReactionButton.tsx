"use client";

// Vertical-rail Like button with TikTok-style stacked reactions.
//
// Visuals:
//   • The Heart icon ALWAYS renders in the icon cell — short-tap
//     toggles ❤️ via `onToggleLike`. The heart is the persistent
//     primary control; nothing replaces it visually.
//   • Long-press for ~450ms pops a vertical emoji column above
//     the heart (rendered by <EmojiReactionPopover>).
//   • Tapping any emoji in the picker adds it to the user's
//     reaction stack — a column of small bubbles that grows
//     downward from below the count. Tapping a chip in the
//     stack (or re-tapping a selected emoji in the picker)
//     removes that reaction.
//
// Reuses REACTION_EMOJIS from `<ReactionButton>` so the picker
// inventory matches the timeline / profile pickers.
//
// Honesty switches (the reel's rule: nothing may look done that wasn't):
//   • `pickerEnabled` — the multi-emoji stack is LOCAL state only. The
//     server keeps one reaction per (viewer, post), so on a real clip the
//     stack cannot persist; the caller turns the long-press picker off
//     there and only demo fixtures keep it.
//   • `disabled` — a real clip with no backing Post has nothing to write
//     a like against: the heart renders greyed with no count and ignores
//     taps instead of lighting up for nothing.

import { useRef, useState } from "react";
import { Heart } from "lucide-react";
import { cn } from "@/lib/utils";
import { type ReactionEmoji } from "./ReactionButton";
import { EmojiReactionPopover } from "./EmojiReactionPopover";

const LONG_PRESS_MS = 450;

interface Props {
  liked: boolean;
  /** Stack of emojis the viewer has picked beyond ❤️ (TikTok-
   *  style). Each one renders as a small bubble below the count.
   *  Order is "first picked, top of the stack". */
  userReactions: string[];
  count: number;
  /** Toggles the ❤️ like on short-tap. Caller flips `liked` and
   *  bumps the count. */
  onToggleLike: () => void;
  /** Add the emoji to the user's reaction stack if not present;
   *  remove it if it's already there. Called by the picker AND
   *  by tapping an existing chip in the stack. */
  onTogglePickedEmoji: (emoji: ReactionEmoji) => void;
  /** Tailwind class string for formatting the count label. Lets
   *  the modal use the same drop-shadow recipe other ActionButtons
   *  use without re-deriving it here. */
  countClassName?: string;
  /** Long-press opens the emoji picker. Default true; the reel passes
   *  false wherever the picked stack could not persist. */
  pickerEnabled?: boolean;
  /** Read-only: greyed, no count, taps do nothing. `disabledReason` is
   *  the tooltip / accessible name explaining why. */
  disabled?: boolean;
  disabledReason?: string;
}

export function ClipReactionButton({
  liked,
  userReactions,
  count,
  onToggleLike,
  onTogglePickedEmoji,
  countClassName,
  pickerEnabled = true,
  disabled = false,
  disabledReason,
}: Props) {
  const [pickerOpen, setPickerOpen] = useState(false);
  const longPressTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const fireLongPress = useRef(false);
  // Anchor ref for the popover — points at the heart button so
  // the column appears immediately above it.
  const buttonRef = useRef<HTMLButtonElement>(null);

  // Long-press detection — wired to BOTH touch and mouse so the
  // picker opens consistently on desktop (mouse-down + hold) and
  // mobile (touch-and-hold). Holds for ~450ms before the picker
  // pops; release earlier and the press is treated as a regular
  // click that toggles ❤️ via `handleClick`.
  function startLongPress() {
    fireLongPress.current = false;
    if (!pickerEnabled || disabled) return;
    if (longPressTimer.current) clearTimeout(longPressTimer.current);
    longPressTimer.current = setTimeout(() => {
      fireLongPress.current = true;
      setPickerOpen(true);
    }, LONG_PRESS_MS);
  }
  function clearLongPress() {
    if (longPressTimer.current) {
      clearTimeout(longPressTimer.current);
      longPressTimer.current = null;
    }
  }

  function handleClick(e: React.MouseEvent) {
    // Drop the synthetic click that follows a long-press touchend
    // on mobile browsers — without this, the picker would open
    // and immediately race a click event that toggles the heart.
    if (fireLongPress.current) {
      fireLongPress.current = false;
      e.preventDefault();
      return;
    }
    e.stopPropagation();
    onToggleLike();
  }

  return (
    <div className="relative flex flex-col items-center gap-0.5">
      <button
        ref={buttonRef}
        type="button"
        disabled={disabled}
        title={disabled ? disabledReason : undefined}
        onClick={handleClick}
        // Desktop: mouse-down arms the long-press timer.
        onMouseDown={startLongPress}
        onMouseUp={clearLongPress}
        onMouseLeave={clearLongPress}
        // Mobile: touch-and-hold arms the same timer.
        onTouchStart={startLongPress}
        onTouchEnd={clearLongPress}
        onTouchCancel={clearLongPress}
        onContextMenu={(e) => e.preventDefault()}
        aria-label={
          disabled
            ? (disabledReason ?? "Likes unavailable")
            : liked
              ? "Unlike clip"
              : "Like clip"
        }
        aria-pressed={disabled ? undefined : liked}
        className={cn(
          "h-10 w-10 rounded-full bg-black/55 backdrop-blur border border-white/25 inline-flex items-center justify-center transition group-hover:bg-black/80 active:scale-95 select-none",
          liked ? "text-red-500" : "text-white",
          disabled && "opacity-50 cursor-not-allowed active:scale-100"
        )}
      >
        <Heart size={22} fill={liked ? "currentColor" : "none"} />
      </button>
      <span
        className={cn(
          "text-[10px] font-extrabold tabular-nums drop-shadow",
          liked ? "text-red-500" : "text-white",
          disabled && "opacity-50",
          countClassName
        )}
        style={{ textShadow: "0 1px 3px rgba(0,0,0,0.7)" }}
      >
        {/* No backing row, no number — a 0 would read as a real count. */}
        {disabled ? "—" : formatViewerCount(count)}
      </span>

      {/* Stacked reaction emojis — TikTok-style chips below the
          count. Each chip is a small circular button matching the
          rail's frosted-black aesthetic. Tapping a chip removes
          it from the stack (same toggle handler the picker uses,
          which keeps the picker's selected highlights in sync). */}
      {userReactions.length > 0 && (
        <div
          className="mt-1 flex flex-col items-center gap-1"
          aria-label="Your reactions"
        >
          {userReactions.map((emoji) => (
            <button
              key={emoji}
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onTogglePickedEmoji(emoji as ReactionEmoji);
              }}
              aria-label={`Remove ${emoji} reaction`}
              className="h-7 w-7 rounded-full bg-black/55 backdrop-blur border border-white/25 inline-flex items-center justify-center text-[14px] leading-none transition hover:bg-black/85 active:scale-95"
            >
              {emoji}
            </button>
          ))}
        </div>
      )}

      {/* Picker — vertical column ABOVE the heart, horizontally
          centered on it. Portaled to <body> so the modal's
          `overflow-hidden` can't clip it; flips below + clamps to
          viewport when there's not enough room above. */}
      {pickerOpen && pickerEnabled && !disabled && (
        <EmojiReactionPopover
          anchorRef={buttonRef}
          selectedEmojis={userReactions}
          side="top"
          onPick={(e) => {
            // Don't auto-close — keep the picker open so the user
            // can pick multiple emojis in one long-press session.
            // Outside-tap or Esc dismisses.
            onTogglePickedEmoji(e);
          }}
          onClose={() => setPickerOpen(false)}
        />
      )}
    </div>
  );
}

function formatViewerCount(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}K`;
  return String(n);
}
