"use client";

// drawerContentMount — the shared mounting mechanic behind the Live Room's two
// bottom drawers (ChatDrawer + DecksDrawer).
//
// THE PROBLEM IT FIXES. Both drawers "close" by sliding their panel off the
// bottom (transform: translateY(100%)) and switching off hit-testing. The panel
// itself stayed mounted, so a CLOSED drawer kept ~1,100 of the room's ~2,650 DOM
// nodes alive — all six deck tabs' cue cards and every chat row — and the Live
// Chat tab stayed subscribed to the 2.4s ambient stream, re-rendering 60 rows
// behind a drawer nobody could see.
//
// THE FIX. The panel and its transform are untouched: the slide still happens on
// the same always-mounted element, so the open/close animation is exactly what
// it was. Only the CONTENT inside the panel is mounted conditionally:
//
//   • OPENING is immediate — `open` alone renders the content in the SAME commit
//     that flips the transform, so there is never a frame of an empty drawer
//     sliding in.
//   • CLOSING is DEFERRED — the content stays mounted for the full slide
//     duration, so the drawer animates away *with* its content, and only then
//     unmounts (off-screen, invisible, nothing to see).
//
// STATE MUST SURVIVE. Anything the unmounted subtree owned — drafts, stage-chat
// history, scroll offsets — is checkpointed into a StickyBag ref that lives in
// the always-mounted drawer shell. See useStickyState / useStickyScrollTop.
// (The Live Chat log itself needs nothing: it already lives in the module-level
// liveChatStore, and unsubscribing is the point — with no subscribers left the
// store stops its interval entirely.)

import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type Dispatch,
  type RefObject,
  type SetStateAction,
} from "react";

/** The drawers' slide duration. Keep in lockstep with the `transition:
 *  transform …ms` on ChatDrawer's and DecksDrawer's sliding panel — if this is
 *  shorter the content vanishes mid-slide. */
export const DRAWER_SLIDE_MS = 320;

/** A frame or two of slack on top of the slide. The timer and the transition
 *  both start on the same commit, and setTimeout is never EARLY — so without a
 *  cushion the unmount can land a frame before the transition's last (sub-pixel)
 *  step and pop the content away while a hair of the panel is still on screen. */
const UNMOUNT_CUSHION_MS = 60;

/**
 * True while a drawer's content should be in the DOM: immediately on open, and
 * for one slide-out afterwards on close. Returns `open || <still animating>`,
 * so the render that opens the drawer already carries its content.
 */
export function useDrawerContentMounted(
  open: boolean,
  slideMs: number = DRAWER_SLIDE_MS
): boolean {
  // Only ever needed to keep the content alive through the CLOSE animation;
  // `open` covers the open direction on its own (see the return).
  const [slidingOut, setSlidingOut] = useState(false);

  useEffect(() => {
    if (open) {
      setSlidingOut(true);
      return;
    }
    const t = setTimeout(() => setSlidingOut(false), slideMs + UNMOUNT_CUSHION_MS);
    return () => clearTimeout(t);
  }, [open, slideMs]);

  return open || slidingOut;
}

/* ── Sticky state — survives the close→open unmount ───────────────────── */

/** A key/value checkpoint owned by an always-mounted ancestor. */
export type StickyBag = RefObject<Record<string, unknown>>;

/** Create the bag. Call it in the drawer SHELL (the component that stays
 *  mounted), never inside the content that unmounts. */
export function useStickyBag(): StickyBag {
  return useRef<Record<string, unknown>>({});
}

/**
 * useState whose latest committed value is mirrored into `bag`, and which
 * initialises FROM the bag when one is present. A component that is unmounted
 * while its drawer is closed therefore comes back with the same draft / list /
 * toggle it had when it went away.
 *
 * With no bag (e.g. the cue-card review catalog mounts these tabs standalone)
 * this is plain useState.
 */
export function useStickyState<T>(
  bag: StickyBag | null | undefined,
  key: string,
  initial: T
): [T, Dispatch<SetStateAction<T>>] {
  const [value, setValue] = useState<T>(() =>
    bag && key in bag.current ? (bag.current[key] as T) : initial
  );
  // Checkpoint after commit (never during render) so only values React actually
  // kept are remembered.
  useEffect(() => {
    if (bag) bag.current[key] = value;
  }, [bag, key, value]);
  return [value, setValue];
}

/**
 * Remember a scroller's offset across the same unmount. Restores in a layout
 * effect on mount (before paint, so there is no visible jump) and records on
 * every scroll. Returns the `onScroll` handler to put on the scroller.
 *
 * `fallback` is where to land the FIRST time, with nothing remembered yet —
 * "bottom" for chat logs, "top" for card decks.
 */
export function useStickyScrollTop(
  bag: StickyBag | null | undefined,
  key: string,
  ref: RefObject<HTMLElement | null>,
  fallback: "top" | "bottom" = "top"
): () => void {
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const saved = bag?.current[key];
    el.scrollTop =
      typeof saved === "number"
        ? saved
        : fallback === "bottom"
          ? el.scrollHeight
          : 0;
    // Mount-only: this restores the offset the drawer was closed at. Later
    // scrolling is recorded by onScroll below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return useCallback(() => {
    const el = ref.current;
    if (el && bag) bag.current[key] = el.scrollTop;
  }, [bag, key, ref]);
}
