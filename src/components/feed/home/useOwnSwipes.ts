"use client";

// useOwnSwipes — a strip that scrolls sideways keeps its own swipes.
//
// The feed page cycles its three surfaces (Trenches, Feed, Thesis) on a
// sideways swipe ANYWHERE on the page: FeedTabs listens for touches on its
// root, natively, and reads any drag of 60px that travelled further across
// than down as "switch". A banner carousel or a row of tabs is swiped sideways
// all day, so without this one drag would both move the strip and flip the
// whole page under it.
//
// The page's listener is a NATIVE one on an ancestor, below React's root, so a
// React handler's stopPropagation would run too late to keep a touch from it.
// These are native listeners on the strip itself, which the touch reaches
// first. All four are stopped, not just the start: the page reads the distance
// on touchend from what its own start and moves recorded, and an end with no
// start would be judged on the last swipe's leftovers.
//
// Scrolling itself is untouched — the listeners are passive and cancel
// nothing. Pointer events still travel, so a host's pointer handlers work.

import { useEffect, type RefObject } from "react";

const TOUCHES = ["touchstart", "touchmove", "touchend", "touchcancel"] as const;

const keep = (e: Event) => e.stopPropagation();

/** `mounted`: pass false while the strip's element is not rendered, so the
 *  listeners attach when it appears (a ref does not re-run an effect). */
export function useOwnSwipes(ref: RefObject<HTMLElement | null>, mounted = true): void {
  useEffect(() => {
    const el = ref.current;
    if (!el || !mounted) return;
    for (const type of TOUCHES) el.addEventListener(type, keep, { passive: true });
    return () => {
      for (const type of TOUCHES) el.removeEventListener(type, keep);
    };
  }, [ref, mounted]);
}
