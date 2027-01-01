"use client";

// A finger that rests on something: on a message it opens what can be done with it (MessageMenu).
// One that moves scrolls, and one that is off again soon has tapped.

import { useEffect, useMemo, useRef, type MouseEvent, type PointerEvent } from "react";

const HOLD_MS = 380;
/** A finger is never quite still. */
const STILL_PX = 10;

/** The handlers for what is rested on. `onHold` is given that element, and the finger is still on
 *  it then: the tap it would end in is taken away. A mouse has its right button for it. */
export function useLongPress(onHold: ((on: HTMLElement) => void) | undefined) {
  const latest = useRef(onHold);
  useEffect(() => {
    latest.current = onHold;
  });
  const timer = useRef(0);
  useEffect(() => () => window.clearTimeout(timer.current), []);

  return useMemo(() => {
    let from: { x: number; y: number } | null = null;
    let held = false;
    const off = () => {
      window.clearTimeout(timer.current);
      from = null;
    };
    const hold = (on: HTMLElement) => {
      off();
      held = true;
      latest.current?.(on);
    };
    return {
      onPointerDown: (e: PointerEvent<HTMLElement>) => {
        held = false;
        off();
        if (!latest.current || e.button !== 0 || !e.isPrimary) return;
        const on = e.currentTarget;
        from = { x: e.clientX, y: e.clientY };
        timer.current = window.setTimeout(() => hold(on), HOLD_MS);
      },
      onPointerMove: (e: PointerEvent<HTMLElement>) => {
        if (from && Math.hypot(e.clientX - from.x, e.clientY - from.y) > STILL_PX) off();
      },
      onPointerUp: off,
      onPointerCancel: off,
      // Android has a menu of its own for it, which comes a moment later.
      onContextMenu: (e: MouseEvent<HTMLElement>) => {
        if (!latest.current) return;
        e.preventDefault();
        if (!held) hold(e.currentTarget);
      },
      onClickCapture: (e: MouseEvent<HTMLElement>) => {
        if (!held) return;
        held = false;
        e.preventDefault();
        e.stopPropagation();
      },
    };
  }, []);
}
