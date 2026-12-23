"use client";

// useMouseDragScroll — drag a horizontal strip with the mouse.
//
// The phone homepage's two strips (the banner carousel and the category tabs)
// scroll natively: touch, trackpad, wheel and keyboard are untouched, and the
// platform's own momentum is better than anything rebuilt here. A mouse has no
// way to swipe, though, and the page is also read on a laptop at phone width,
// so a mouse drag is added ON TOP, exactly as the centre dock's chip rail does
// it (creators/PanelChrome FilterChipRail): mouse only, and a 4px threshold so
// a drag never swallows the click on the thing it started on.

import {
  useCallback,
  useRef,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
} from "react";

const THRESHOLD_PX = 4;

export function useMouseDragScroll<T extends HTMLElement>(opts?: {
  /** The drag has passed the threshold. */
  onGrab?: (el: T) => void;
  /** A drag (not a click) has ended. */
  onRelease?: (el: T) => void;
}) {
  const ref = useRef<T>(null);
  const drag = useRef<{ x: number; left: number; moved: boolean } | null>(null);
  // True from a drag's first movement until the click that ends it (or the
  // next press): that one click is the drag's, not the user's.
  const swallow = useRef(false);
  const onGrab = opts?.onGrab;
  const onRelease = opts?.onRelease;

  const onPointerDown = useCallback((e: ReactPointerEvent<T>) => {
    swallow.current = false;
    if (e.pointerType !== "mouse" || e.button !== 0) return;
    const el = ref.current;
    if (!el) return;
    drag.current = { x: e.clientX, left: el.scrollLeft, moved: false };
  }, []);

  const onPointerMove = useCallback(
    (e: ReactPointerEvent<T>) => {
      const el = ref.current;
      const d = drag.current;
      if (!el || !d) return;
      const dx = e.clientX - d.x;
      if (!d.moved) {
        if (Math.abs(dx) < THRESHOLD_PX) return;
        d.moved = true;
        swallow.current = true;
        onGrab?.(el);
      }
      el.scrollLeft = d.left - dx;
    },
    [onGrab]
  );

  const end = useCallback(() => {
    const el = ref.current;
    const d = drag.current;
    drag.current = null;
    if (el && d?.moved) onRelease?.(el);
  }, [onRelease]);

  const onClickCapture = useCallback((e: ReactMouseEvent<T>) => {
    if (!swallow.current) return;
    swallow.current = false;
    e.preventDefault();
    e.stopPropagation();
  }, []);

  return {
    ref,
    handlers: {
      onPointerDown,
      onPointerMove,
      onPointerUp: end,
      onPointerLeave: end,
      onPointerCancel: end,
      onClickCapture,
    },
  };
}
