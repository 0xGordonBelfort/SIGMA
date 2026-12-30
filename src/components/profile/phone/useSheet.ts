"use client";

// A drawer that stands over the page and goes by its scrim or by a drag on its top, as the
// holder's drawer on a token page does (token/phone/HolderDrawer).

import { useCallback, useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";

const CLOSE_AFTER_PX = 96;
const LEAVE_MS = 220;

export function useSheet(onClose: () => void) {
  const sheet = useRef<HTMLDivElement>(null);
  const drag = useRef<{ y: number; by: number } | null>(null);
  const gone = useRef<number | null>(null);
  const [leaving, setLeaving] = useState(false);
  useEffect(() => () => window.clearTimeout(gone.current ?? undefined), []);

  const close = useCallback(() => {
    if (gone.current !== null) return;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return onClose();
    setLeaving(true);
    gone.current = window.setTimeout(onClose, LEAVE_MS);
  }, [onClose]);

  const drop = () => {
    const by = drag.current?.by ?? 0;
    const node = sheet.current;
    drag.current = null;
    if (!node) return;
    if (by > CLOSE_AFTER_PX) return close();
    node.style.transition = "transform 0.18s ease-out";
    node.style.transform = "";
    window.setTimeout(() => (node.style.transition = ""), 200);
  };
  const grip = {
    onPointerDown: (e: ReactPointerEvent<HTMLElement>) => {
      drag.current = { y: e.clientY, by: 0 };
      try {
        e.currentTarget.setPointerCapture(e.pointerId);
      } catch {
        // Not captured: the drag still follows while the finger stays on it.
      }
    },
    onPointerMove: (e: ReactPointerEvent<HTMLElement>) => {
      const d = drag.current;
      if (!d || !sheet.current) return;
      d.by = Math.max(0, e.clientY - d.y);
      sheet.current.style.transform = d.by > 0 ? `translateY(${d.by}px)` : "";
    },
    onPointerUp: drop,
    onPointerCancel: drop,
  };
  return { sheet, leaving, close, grip };
}
