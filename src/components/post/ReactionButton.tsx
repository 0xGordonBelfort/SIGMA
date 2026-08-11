"use client";

// Long-press reaction picker for the like button.
//
// Behavior:
//   - Single tap/click toggles ❤️ on EVERY input type — muscle memory
//     and screen-reader semantics unchanged.
//   - Press-and-HOLD for ~450ms pops the 11-emoji picker above the
//     button. Tapping any emoji sets it as the reaction (replacing the
//     previous one if any).
//
// Long CLICK, not just long TAP: this used to gate on `touchstart`, so
// the picker was reachable on phones only and a desktop mouse-hold did
// nothing. It now gates on POINTER events, which cover mouse, pen and
// touch from one code path, with `pointerType`-agnostic timing. The
// synthesized click that follows the hold is still swallowed by the
// `fireLongPress` guard so releasing never also toggles the heart.
//
// Counts: API treats every emoji as one "like" so the points engine
// stays unchanged (one Like row per liker per post, no double-counting
// on emoji swap). The button label shows the total reaction count;
// the Facebook-style pile beneath the post (rendered separately by
// <ReactionSummary>) shows the top-3 emoji + the total.
//
// The DIAMOND REWARD (heart flutter + diamond explosion) is fired by the
// HOST, not here — this component only reports WHERE the press happened
// via the second `onSetReaction` argument (the heart pill's rect), so
// the host can hand it to the rewards bus as `heartRect`. Passing the
// rect back through the existing callback is a smaller seam than
// forwarding a ref out of a component that owns its own DOM.

import { useCallback, useEffect, useRef, useState } from "react";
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

export const LONG_PRESS_MS = 450;

/**
 * THE long-press detector for every reaction heart in the app.
 *
 * Extracted from <ReactionButton> so the market / token engagement row
 * (MarketEngagementRow) opens the SAME picker with the SAME timing
 * instead of growing a second, subtly-different implementation. Both
 * hosts spread `handlers` onto their heart <button> and call
 * `consumeLongPress()` first thing in their click handler.
 *
 * POINTER-based (not touch-based): one code path covers mouse, pen and
 * touch, so a desktop mouse-HOLD opens the picker exactly like a phone
 * touch-and-hold. Browsers synthesize a click on pointerup even after
 * the hold fired, which is what `consumeLongPress()` swallows — without
 * it, releasing the hold would open the picker AND toggle the heart.
 */
export function useLongPressReaction(onLongPress: () => void) {
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const fired = useRef(false);
  // Keep the latest callback without re-arming the handlers each render.
  const cb = useRef(onLongPress);
  cb.current = onLongPress;

  const cancel = useCallback(() => {
    if (timer.current) {
      clearTimeout(timer.current);
      timer.current = null;
    }
  }, []);

  // Never leave a timer running past unmount (it would setState on a
  // dead component when a row scrolls out mid-press).
  useEffect(() => cancel, [cancel]);

  const onPointerDown = useCallback(
    (e: React.PointerEvent) => {
      // Primary button only — a right/middle-click hold must not arm the
      // picker (right-click also opens the context menu we preventDefault).
      if (e.button !== 0) return;
      fired.current = false;
      cancel();
      timer.current = setTimeout(() => {
        timer.current = null;
        fired.current = true;
        cb.current();
      }, LONG_PRESS_MS);
    },
    [cancel]
  );

  /** True when the click that just arrived is the tail of a long press —
   *  the caller must then do NOTHING (the picker is already open). */
  const consumeLongPress = useCallback(() => {
    if (!fired.current) return false;
    fired.current = false;
    return true;
  }, []);

  return {
    consumeLongPress,
    handlers: {
      onPointerDown,
      onPointerUp: cancel,
      onPointerLeave: cancel,
      onPointerCancel: cancel,
      onContextMenu: (e: React.MouseEvent) => e.preventDefault(),
    },
  };
}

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
   *  short-tap (caller decides whether to clear or apply).
   *
   *  `heartRect` is the live bounding box of the heart pill at press
   *  time. The host feeds it to the diamond-rewards bus so the heart
   *  cue flutters up from the button the user actually pressed (the
   *  picker's own emoji buttons report the HEART's rect too, not their
   *  own — the cue always rises off the pill). Optional so existing
   *  callers that ignore it keep compiling. */
  onSetReaction: (emoji: ReactionEmoji, heartRect?: DOMRect | null) => void;
  /** Called when the viewer short-taps an already-liked button. */
  onClear: () => void;
}) {
  const [pickerOpen, setPickerOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const btnRef = useRef<HTMLButtonElement>(null);
  // Shared detector — the SAME hook MarketEngagementRow's heart uses.
  const { consumeLongPress, handlers: longPress } = useLongPressReaction(() =>
    setPickerOpen(true)
  );

  /** The heart pill's live rect — the origin of the reward animation. */
  const heartRect = () => btnRef.current?.getBoundingClientRect() ?? null;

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

  function handleClick(e: React.MouseEvent) {
    // Suppress the click that follows the long-press release. Browsers
    // synthesize a click on pointerup (and after touchend) even when the
    // long-press timer already fired — without this, the picker would
    // open and immediately race a click that toggles the heart.
    if (consumeLongPress()) {
      e.preventDefault();
      return;
    }
    if (liked) {
      onClear();
    } else {
      onSetReaction("❤️", heartRect());
    }
  }

  return (
    <div ref={rootRef} className="relative inline-flex">
      <button
        ref={btnRef}
        type="button"
        onClick={handleClick}
        {...longPress}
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
          // ANCHORED LEFT, NOT CENTERED. The row is 11 × 32px chips + 10 × 4px
          // gaps + 16px padding ≈ 410px. `left-1/2 -translate-x-1/2` centred
          // that on the heart — but the heart is the FIRST control in the
          // engagement row, and the timeline column's scroll container starts
          // ~56px to its left, so ~157px of picker rendered outside that
          // `overflow: auto` box and the leading emoji were clipped away.
          // `left-0` anchors the picker's left edge to the heart's, `-ml-2`
          // cancels the px-2 padding so the FIRST emoji sits exactly above the
          // heart icon (both 32px, so they stack pixel-flush), and the rest
          // extend right into the row's empty space.
          //
          // ⚠️ THE ANIMATION IS PART OF THE POSITIONING. `animate-sigma-fade-in`
          // hard-codes `transform: translate(-50%, 0)` with `forwards` fill
          // (globals.css) because it was written for `left-1/2`-centred
          // popovers — it OVERRIDES the utility classes, so dropping
          // `-translate-x-1/2` alone left the picker exactly where it was.
          // `animate-sigma-pop-in` is the translate-free variant that exists
          // for precisely this case. Do not swap it back.
          //
          // MOBILE (<768px): the 410px single row runs off a 375px viewport —
          // it starts ~64px in, so the trailing emoji land past the right edge
          // with no scroller to reach them (and the page gains horizontal
          // overflow). max-md: wraps the row onto a second line instead.
          //
          // ⚠️ `w-72` IS LOAD-BEARING, NOT DECORATION. This box is `absolute`
          // with no `right`, so its width is shrink-to-fit against the
          // containing block — the `relative inline-flex` heart wrapper, which
          // is only ~67px wide. `max-w` alone CANNOT widen it: with wrapping on
          // it collapsed to one 32px chip per row (11 rows, 406px tall). An
          // explicit width is the only thing that gives wrapping room. 288px
          // fits 7 chips per row → 2 rows (~82px), which is what the -top-[92px]
          // offset is sized for, and 64px + 288px = 352px still clears 375.
          // The max-w stays as a belt-and-braces clamp for deeper indents.
          className="absolute z-30 -top-12 left-0 -ml-2 px-2 py-1.5 rounded-full border border-ink-500 bg-ink-800 shadow-2xl flex items-center gap-1 animate-sigma-pop-in max-md:w-72 max-md:max-w-[calc(100vw-1.5rem)] max-md:flex-wrap max-md:justify-start max-md:rounded-2xl max-md:-top-[92px]"
        >
          {REACTION_EMOJIS.map((e) => (
            <button
              key={e}
              type="button"
              role="menuitem"
              onClick={() => {
                // Capture the heart pill's rect BEFORE closing — the
                // reward cue always rises off the pill, never off the
                // picker chip that was tapped.
                const r = heartRect();
                setPickerOpen(false);
                onSetReaction(e, r);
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

/** Facebook caps its reaction pile at three faces before the count. */
const PILE_MAX = 3;

/**
 * Facebook-style reaction PILE — up to three OVERLAPPING emoji discs,
 * most-used first, with the TOTAL reaction count beside them. Empty
 * array → renders nothing, so untouched posts stay clean.
 *
 * This replaces the old one-chip-per-emoji wrap row (which could print
 * nine separate bordered chips with nine separate numbers). Facebook's
 * grammar is a single compact cluster: the faces tell you WHAT people
 * felt, the one number tells you HOW MANY — so the count here is the
 * SUM across every emoji, not a per-emoji breakdown.
 *
 * Stacking details: the leading (most-used) disc sits ON TOP, so the
 * z-index counts DOWN across the row; each disc carries a ring in the
 * surface colour so the overlap reads as separation rather than mush.
 * The viewer's own emoji keeps a red-tinted ring so they can still see
 * which one is theirs at a glance.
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
  // Total is the sum over ALL emoji — including the ones that didn't
  // make the top-3 pile, exactly like Facebook.
  const total = visible.reduce((sum, r) => sum + r.count, 0);
  const pile = [...visible]
    .sort((a, b) => b.count - a.count)
    .slice(0, PILE_MAX);
  return (
    <div className="mt-2 flex items-center gap-1.5" data-reaction-pile>
      <span className="flex items-center">
        {pile.map((r, i) => (
          <span
            key={r.emoji}
            title={`${r.emoji} ${formatCount(r.count)}`}
            data-reaction-pile-emoji={r.emoji}
            className={cn(
              "inline-flex h-[18px] w-[18px] items-center justify-center rounded-full bg-ink-800 text-[11px] leading-none ring-1",
              // Overlap every disc after the first.
              i > 0 && "-ml-1.5",
              viewerEmoji === r.emoji ? "ring-red-500/70" : "ring-ink-600"
            )}
            // Most-used disc on top; each subsequent one tucks behind.
            style={{ zIndex: PILE_MAX - i }}
          >
            {r.emoji}
          </span>
        ))}
      </span>
      <span className="text-[11px] font-bold tabular-nums text-ink-300">
        {formatCount(total)}
      </span>
    </div>
  );
}

function formatCount(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}K`;
  return String(n);
}
