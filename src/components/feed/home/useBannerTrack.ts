"use client";

// How a paged carousel moves: TrendingBanners' own behaviour, for one with other banners in
// it. A swipe moves one banner and nothing else on the page. It steps on by itself every few
// seconds: not while a finger is on it or for a while after, nor while it cannot be seen,
// and never for a reader who asked for reduced motion.

import { useCallback, useEffect, useRef } from "react";
import { useMouseDragScroll } from "./useMouseDragScroll";
import { useOwnSwipes } from "./useOwnSwipes";

const ADVANCE_MS = 5_000;
const HOLD_MS = 8_000;
const SETTLE_MS = 500;

/** From one banner's left edge to the next one's. */
function stepOf(track: HTMLElement): number {
  const first = track.firstElementChild as HTMLElement | null;
  if (!first) return 0;
  return first.offsetWidth + (Number.parseFloat(getComputedStyle(track).columnGap) || 0);
}

export function useBannerTrack(count: number) {
  const holdUntil = useRef(0);
  const hold = useCallback(() => {
    holdUntil.current = Date.now() + HOLD_MS;
  }, []);
  // Snapping would pull the strip back on every move of a mouse that drags it.
  const { ref, handlers } = useMouseDragScroll<HTMLDivElement>({
    onGrab: (el) => {
      el.style.scrollSnapType = "none";
    },
    onRelease: (el) => {
      const step = stepOf(el);
      if (step > 0) el.scrollTo({ left: Math.round(el.scrollLeft / step) * step, behavior: "smooth" });
      window.setTimeout(() => {
        el.style.scrollSnapType = "";
      }, SETTLE_MS);
    },
  });
  useOwnSwipes(ref, count > 0);
  useEffect(() => {
    const el = ref.current;
    if (!el || count < 2) return;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    let onScreen = true;
    const io =
      typeof IntersectionObserver === "undefined"
        ? null
        : new IntersectionObserver(([entry]) => {
            onScreen = entry.isIntersecting;
          });
    io?.observe(el);
    const id = window.setInterval(() => {
      if (!onScreen || document.hidden || Date.now() < holdUntil.current) return;
      const step = stepOf(el);
      if (step <= 0) return;
      const next = Math.round(el.scrollLeft / step) + 1;
      el.scrollTo({ left: next >= count ? 0 : next * step, behavior: "smooth" });
    }, ADVANCE_MS);
    return () => {
      window.clearInterval(id);
      io?.disconnect();
    };
  }, [count, ref]);
  return { ref, hold, handlers };
}
