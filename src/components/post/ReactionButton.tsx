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

import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { createPortal } from "react-dom";
import { Heart } from "lucide-react";
import { countShort } from "@/components/token/phone/tabMath";
import x from "@/components/token/phone/tokenTabs.module.css";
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
// The list lives in src/lib/reactionEmojis.ts (a plain module server code
// can import); re-exported here so every existing consumer is unmoved.
import { REACTION_EMOJIS, type ReactionEmoji } from "@/lib/reactionEmojis";
export { REACTION_EMOJIS, type ReactionEmoji };

export const LONG_PRESS_MS = 450;

/** Breathing room from the viewport edge — the value EmojiReactionPopover
 *  and PortalDropdown both use. */
const VIEWPORT_PAD = 8;
/** Gap between the heart pill and the picker. 2px is what the old
 *  `-top-12` produced against the 46px-tall row; kept so the picker sits
 *  exactly where it always did. */
const GAP = 2;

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
  phone = false,
}: {
  /** Drawn as the phone's row of actions has it (post/phone/PhonePost). */
  phone?: boolean;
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
  /** The portaled picker panel — measured for placement, and the "inside"
   *  half of the outside-tap test (it is no longer a DOM descendant of
   *  rootRef, so without this a tap on an emoji reads as "outside", closes
   *  the picker, and the chip unmounts before its click ever fires). */
  const pickerRef = useRef<HTMLDivElement>(null);
  /** null until the first measure — rendered `visibility: hidden` until
   *  then so the row never flashes at (0,0). */
  const [pos, setPos] = useState<{ top: number; left: number } | null>(null);
  // Shared detector — the SAME hook MarketEngagementRow's heart uses.
  const { consumeLongPress, handlers: longPress } = useLongPressReaction(() =>
    setPickerOpen(true)
  );

  /** The heart pill's live rect — the origin of the reward animation. On a
   *  phone it is the heart's own: the button there is a quarter of the row. */
  const heartRect = () =>
    ((phone && btnRef.current?.querySelector("svg")) || btnRef.current)?.getBoundingClientRect() ?? null;

  /** Place the portaled picker. Reproduces the old inline offsets exactly —
   *  left edge 8px left of the heart wrapper (so the picker's px-2 padding
   *  puts the FIRST emoji flush above the heart icon) and a 2px gap above
   *  the pill (what `-top-12` came to against this 46px row) — then adds
   *  the flip + clamp the absolute version never had. */
  const recompute = useCallback(() => {
    const anchor = rootRef.current;
    const picker = pickerRef.current;
    if (!anchor || !picker) return;
    const a = anchor.getBoundingClientRect();
    // ⚠️ offsetWidth/offsetHeight, NOT getBoundingClientRect(). The panel
    // carries `animate-sigma-pop-in`, which is a 140ms scale(0.92) → scale(1)
    // keyframe (globals.css) — and getBoundingClientRect returns the
    // TRANSFORMED box. Measuring it here catches the 0.92 frame (the first
    // measure runs in useLayoutEffect, before the animation has advanced),
    // reporting a 408px row as 377px and shoving the placement ~16px off.
    // offsetWidth/offsetHeight are the untransformed layout box, so the
    // animation can play without moving the picker. The anchor has no
    // transform, so its rect is safe.
    const pw = picker.offsetWidth;
    const ph = picker.offsetHeight;
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    let top = a.top - ph - GAP;
    if (top < VIEWPORT_PAD) {
      // Flip BELOW the pill — the axis the old hard-coded `-top-12` had no
      // answer for.
      const below = a.bottom + GAP;
      top =
        below + ph <= vh - VIEWPORT_PAD
          ? below
          : Math.max(VIEWPORT_PAD, vh - ph - VIEWPORT_PAD);
    }
    const left = Math.max(
      VIEWPORT_PAD,
      Math.min(a.left - 8, vw - pw - VIEWPORT_PAD)
    );
    setPos((prev) =>
      prev && prev.top === top && prev.left === left ? prev : { top, left }
    );
  }, []);

  // First measure before paint.
  useLayoutEffect(() => {
    if (!pickerOpen) {
      setPos(null);
      return;
    }
    recompute();
  }, [pickerOpen, recompute]);

  // Stay glued to the heart while the feed scrolls / the window resizes.
  // Capture phase: the scroller is an ancestor div, not the window.
  useEffect(() => {
    if (!pickerOpen) return;
    const onChange = () => recompute();
    window.addEventListener("resize", onChange);
    window.addEventListener("scroll", onChange, true);
    return () => {
      window.removeEventListener("resize", onChange);
      window.removeEventListener("scroll", onChange, true);
    };
  }, [pickerOpen, recompute]);

  // Close picker on outside tap / Esc.
  useEffect(() => {
    if (!pickerOpen) return;
    function onDocPointer(e: PointerEvent) {
      const target = e.target as Node;
      if (rootRef.current?.contains(target)) return;
      if (pickerRef.current?.contains(target)) return;
      setPickerOpen(false);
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
    <div ref={rootRef} className="relative inline-flex" style={phone ? { width: "24%" } : undefined}>
      {phone ? (
        <button
          ref={btnRef}
          type="button"
          onClick={handleClick}
          {...longPress}
          aria-label={liked ? "Remove reaction" : "Like"}
          className={cn(x.act, liked && x.actLit, "select-none")}
          style={{ width: "100%", WebkitTouchCallout: "none" }}
        >
          {liked && reactionEmoji && reactionEmoji !== "❤️" ? (
            <span className="text-[16px] leading-none">{reactionEmoji}</span>
          ) : (
            <Heart size={16} strokeWidth={2} fill={liked ? "currentColor" : "none"} aria-hidden="true" />
          )}
          {count > 0 && <span className="tabular-nums">{countShort(count)}</span>}
        </button>
      ) : (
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
      )}

      {pickerOpen &&
        typeof document !== "undefined" &&
        createPortal(
          <div
            ref={pickerRef}
            role="menu"
            aria-label="Pick a reaction"
            // PORTALED + position:fixed, placed by `recompute` above.
            //
            // It used to be `absolute z-30 -top-12 left-0` inside the heart's
            // `relative inline-flex` wrapper — which put it inside
            // [data-testid="feed-scroll-region"] (overflow-y:auto), on a hard
            // upward offset with no flip. Any post whose heart pill sat within
            // ~48px of the top of the scroller lost the picker to the clip box:
            // measured at 1440×790 with the pill at y=353 against a clip top of
            // 333, the picker rendered at 305→351 and ALL ELEVEN emoji returned
            // a foreign node from document.elementFromPoint — every one of them
            // dead. An overflow clip ignores z-index, so the tier was never the
            // fix. The comment block that used to live here recorded exactly
            // this bug being found and fixed on the HORIZONTAL axis (the row
            // ran out the left edge of the same container); the vertical axis
            // was left on the hard `-top-12`. Both axes are now handled the
            // same way the house popovers do it — EmojiReactionPopover and
            // PostActionsMenu's PortalDropdown — flip + clamp against the
            // viewport.
            //
            // ⚠️ THE ANIMATION IS PART OF THE POSITIONING. `animate-sigma-fade-in`
            // hard-codes `transform: translate(-50%, 0)` with `forwards` fill
            // (globals.css) because it was written for `left-1/2`-centred
            // popovers — it OVERRIDES the inline coordinates.
            // `animate-sigma-pop-in` is the translate-free variant that exists
            // for precisely this case. Do not swap it back.
            //
            // `w-72` and `-ml-2` are GONE, and they had to go together: both
            // existed only because an `absolute` box shrink-to-fits against its
            // containing block, and that block was the ~67px heart wrapper —
            // `w-72` forced wrapping room, `-ml-2` cancelled the px-2 padding to
            // line the first emoji up with the heart icon. A FIXED box sizes
            // against the viewport instead, so the width is natural again; the
            // 8px the margin used to supply is now part of the computed `left`,
            // which is what keeps the first emoji flush over the heart.
            style={{
              position: "fixed",
              top: pos ? pos.top : 0,
              left: pos ? pos.left : 0,
              visibility: pos ? "visible" : "hidden",
            }}
            // MOBILE (<768px): the 410px single row runs off a 375px viewport,
            // so it still wraps onto a second line rather than overflowing.
            className="z-[210] px-2 py-1.5 rounded-full border border-ink-500 bg-ink-800 shadow-2xl flex items-center gap-1 animate-sigma-pop-in max-md:max-w-[calc(100vw-1.5rem)] max-md:flex-wrap max-md:justify-start max-md:rounded-2xl"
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
          </div>,
          document.body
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
