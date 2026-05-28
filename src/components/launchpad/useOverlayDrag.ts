"use client";

// useOverlayDrag — pointer-drag for a bubble floated over the live video
// (the ticker overlay + any pinned-item overlay). The host can grab a
// bubble and drop it anywhere within the video frame; the resolved
// position is reported up so the owner can persist it (and override the
// default stacking). Works with mouse + touch via Pointer Events.
//
// The bubble is `position: absolute` inside the video frame (its
// offsetParent). While idle the bubble keeps its default CSS anchor
// (e.g. bottom-right stacking); once dragged it switches to explicit
// left/top px clamped to the frame.

import {
  useCallback,
  useRef,
  useState,
  type CSSProperties,
  type PointerEvent as ReactPointerEvent,
} from "react";

export interface OverlayPos {
  x: number;
  y: number;
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}

export function useOverlayDrag({
  enabled,
  position,
  onDragMove,
}: {
  /** Host-only — when false the bubble is static (no handlers/cursor). */
  enabled: boolean;
  /** Current explicit position (px from the frame's top-left), or null to
   *  use the bubble's default CSS anchor. */
  position: OverlayPos | null;
  /** Fired continuously during a drag with the clamped position. */
  onDragMove: (pos: OverlayPos) => void;
}) {
  const [dragging, setDragging] = useState(false);
  // Drag geometry captured on pointer-down. Refs (not state) — only read
  // mid-gesture, no render dependency on intermediate values.
  const geomRef = useRef<{
    grabDX: number;
    grabDY: number;
    parentLeft: number;
    parentTop: number;
    parentW: number;
    parentH: number;
    w: number;
    h: number;
  } | null>(null);
  // True once the pointer actually moved during a press — lets the click
  // handler tell a drag-release apart from a real tap (so dropping a
  // bubble doesn't also fire its activate/route action).
  const movedRef = useRef(false);

  const onPointerDown = useCallback(
    (e: ReactPointerEvent) => {
      if (!enabled) return;
      // Don't start a drag from an interactive control (the dismiss X).
      if ((e.target as HTMLElement).closest("[data-no-drag]")) return;
      const el = e.currentTarget as HTMLElement;
      const parent = el.offsetParent as HTMLElement | null;
      if (!parent) return;
      const elRect = el.getBoundingClientRect();
      const pRect = parent.getBoundingClientRect();
      geomRef.current = {
        grabDX: e.clientX - elRect.left,
        grabDY: e.clientY - elRect.top,
        parentLeft: pRect.left,
        parentTop: pRect.top,
        parentW: pRect.width,
        parentH: pRect.height,
        w: elRect.width,
        h: elRect.height,
      };
      movedRef.current = false;
      try {
        el.setPointerCapture(e.pointerId);
      } catch {
        // setPointerCapture can throw if the pointer is already gone.
      }
      setDragging(true);
    },
    [enabled]
  );

  const onPointerMove = useCallback(
    (e: ReactPointerEvent) => {
      const g = geomRef.current;
      if (!g) return;
      const x = clamp(
        e.clientX - g.parentLeft - g.grabDX,
        0,
        Math.max(0, g.parentW - g.w)
      );
      const y = clamp(
        e.clientY - g.parentTop - g.grabDY,
        0,
        Math.max(0, g.parentH - g.h)
      );
      movedRef.current = true;
      onDragMove({ x, y });
    },
    [onDragMove]
  );

  const endDrag = useCallback((e: ReactPointerEvent) => {
    if (!geomRef.current) return;
    try {
      (e.currentTarget as HTMLElement).releasePointerCapture(e.pointerId);
    } catch {
      // ignore — capture may have already been released
    }
    geomRef.current = null;
    setDragging(false);
  }, []);

  // Call from the bubble's onClick: returns true (and resets) when the
  // click is really the tail of a drag, so the caller can skip activate.
  const consumeClick = useCallback(() => {
    if (movedRef.current) {
      movedRef.current = false;
      return true;
    }
    return false;
  }, []);

  const handlers = enabled
    ? {
        onPointerDown,
        onPointerMove,
        onPointerUp: endDrag,
        onPointerCancel: endDrag,
      }
    : {};

  const dragStyle: CSSProperties = {};
  if (position) {
    dragStyle.left = position.x;
    dragStyle.top = position.y;
    dragStyle.right = "auto";
    dragStyle.bottom = "auto";
  }
  if (enabled) {
    dragStyle.touchAction = "none";
    dragStyle.cursor = dragging ? "grabbing" : "grab";
  }

  return { handlers, dragStyle, dragging, consumeClick };
}
