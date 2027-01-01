"use client";

// Back with a swipe from the left edge. Founder, 2026-12-30, of a conversation: it is hard to tell
// how to get out of one, and "an edge-swipe-back gesture" is to do what the button does.
//
// Safari has that swipe itself wherever there is a page to go back to. It takes the finger for it,
// and a page is told so (`touchcancel`) before this one has moved at all: then Safari's own goes
// on alone. Where it has none (the page was opened by its own link), and a little further in from
// the edge, the page follows the finger here. The page this is on is panned up and down only
// (`touch-action: pan-y`, chat.module.css), so the browser leaves a sideways finger to it.

import { useEffect, useRef, type RefObject } from "react";

/** How far from the edge it may begin. */
const EDGE_PX = 36;
/** Before this it is not a swipe yet: Safari has its own under way by then. */
const START_PX = 14;
/** As much of the screen as leaves the page, or a quick flick of less. */
const FAR = 0.34;
const FLICK_PX_PER_MS = 0.45;
const SLIDE = "transform 0.2s cubic-bezier(0.2, 0.8, 0.2, 1)";
/** The way back is the page's own affair, and can take its time on a slow line: if nothing has come
 *  of it by then, it stands there again. */
const STAYED_MS = 5_000;

export function useSwipeBack(page: RefObject<HTMLElement | null>, onBack: (() => void) | undefined) {
  const back = useRef(onBack);
  useEffect(() => {
    back.current = onBack;
  });
  const on = onBack !== undefined;
  useEffect(() => {
    const el = page.current;
    if (!el || !on) return;
    let from: { x: number; y: number; at: number } | null = null;
    let going = false;
    let timer = 0;
    const place = (x: number, slide: boolean) => {
      el.style.transition = slide ? SLIDE : "";
      el.style.transform = x > 0 ? `translateX(${x}px)` : "";
    };
    const home = (slide: boolean) => {
      if (going) place(0, slide);
      from = null;
      going = false;
    };
    const down = (e: TouchEvent) => {
      const t = e.touches[0];
      // What stands over the page in React's tree, a drawer, is not in it on the screen.
      const mine = e.touches.length === 1 && t.clientX <= EDGE_PX && el.contains(e.target as Node);
      home(false);
      if (mine) from = { x: t.clientX, y: t.clientY, at: e.timeStamp };
    };
    const move = (e: TouchEvent) => {
      if (!from) return;
      const x = e.touches[0].clientX - from.x;
      const y = Math.abs(e.touches[0].clientY - from.y);
      if (!going) {
        if (y > START_PX && y > x) from = null;
        if (x < START_PX || x < y) return;
        going = true;
      }
      place(Math.max(0, x - START_PX), false);
    };
    const up = (e: TouchEvent) => {
      if (!from || !going) return home(false);
      const x = e.changedTouches[0].clientX - from.x;
      const quick = x / Math.max(1, e.timeStamp - from.at);
      if (x < el.clientWidth * FAR && !(x > 48 && quick > FLICK_PX_PER_MS)) return home(true);
      from = null;
      going = false;
      place(el.clientWidth, true);
      back.current?.();
      timer = window.setTimeout(() => place(0, false), STAYED_MS);
    };
    const taken = () => home(false);
    const quietly = { passive: true } as const;
    el.addEventListener("touchstart", down, quietly);
    el.addEventListener("touchmove", move, quietly);
    el.addEventListener("touchend", up, quietly);
    el.addEventListener("touchcancel", taken, quietly);
    return () => {
      window.clearTimeout(timer);
      el.removeEventListener("touchstart", down);
      el.removeEventListener("touchmove", move);
      el.removeEventListener("touchend", up);
      el.removeEventListener("touchcancel", taken);
      place(0, false);
    };
  }, [page, on]);
}
