"use client";

// The slide bar at the foot of the phone buy screen (the founder's reference,
// 2026-12-23: a 56px bar with a 48px thumb at its left carrying two chevrons,
// and the words in its middle). "The bottom ... has a slide to buy button and
// this doubles as a slide to sell button": one control, green for a buy and
// rose for a sell.
//
// Sliding the thumb to the far end confirms; letting go short of it springs
// back and nothing happens. A tap never confirms. The thumb is also a button,
// so a keyboard or a screen reader can confirm with Enter or Space.
//
// While it is not ready (no amount yet, or the trade is not open) the thumb
// does not move, and a touch on it calls onBlockedTap so the page can say why.

import { useCallback, useEffect, useRef, useState, type KeyboardEvent, type PointerEvent as ReactPointerEvent } from "react";
import { ChevronsRight, LoaderCircle } from "lucide-react";
import { cn } from "@/lib/utils";
import { SLIDE_COMMIT, slideProgress, type TradeSide } from "./phoneTradeMath";
import s from "./phoneTrade.module.css";

/** The thumb's width and the gap either side of it, inside the bar's border. */
const THUMB = 48;
const INSET = 3;

export function SlideToConfirm({
  label,
  side,
  blue = false,
  red = false,
  ready,
  busy,
  onConfirm,
  onBlockedTap,
}: {
  label: string;
  side: TradeSide;
  /** Blue in place of a buy's green: the Yes of a thesis market. */
  blue?: boolean;
  /** Big Red's own red: the slide that fires its pot. */
  red?: boolean;
  /** There is an order to confirm. */
  ready: boolean;
  /** The order is on its way: the thumb waits at the far end. */
  busy: boolean;
  onConfirm: () => void;
  onBlockedTap?: () => void;
}) {
  const bar = useRef<HTMLDivElement | null>(null);
  const [dx, setDx] = useState(0);
  const [dragging, setDragging] = useState(false);
  const grip = useRef<{ x: number; track: number } | null>(null);
  const at = useRef(0);

  const trackOf = useCallback(() => Math.max(0, (bar.current?.clientWidth ?? 0) - THUMB - INSET * 2), []);
  const place = useCallback((next: number) => {
    at.current = next;
    setDx(next);
  }, []);

  // Home again whenever nothing is in flight and no finger is on it.
  useEffect(() => {
    if (!busy && !dragging) place(0);
  }, [busy, dragging, place]);

  const down = (e: ReactPointerEvent<HTMLButtonElement>) => {
    if (!ready || busy) {
      if (!busy) onBlockedTap?.();
      return;
    }
    grip.current = { x: e.clientX, track: trackOf() };
    setDragging(true);
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // Not captured: the slide still follows while the finger stays on it.
    }
  };
  const move = (e: ReactPointerEvent<HTMLButtonElement>) => {
    const g = grip.current;
    if (!g) return;
    place(Math.max(0, Math.min(g.track, e.clientX - g.x)));
  };
  const up = () => {
    const g = grip.current;
    grip.current = null;
    if (!g) return;
    const confirmed = slideProgress(at.current, g.track) >= SLIDE_COMMIT;
    if (confirmed) place(g.track);
    setDragging(false);
    if (confirmed) onConfirm();
  };
  /** The finger was taken away from it (a call, the way home). It let go of nothing. */
  const taken = () => {
    grip.current = null;
    setDragging(false);
  };
  const key = (e: KeyboardEvent<HTMLButtonElement>) => {
    if (e.key !== "Enter" && e.key !== " ") return;
    e.preventDefault();
    if (ready && !busy) onConfirm();
    else if (!busy) onBlockedTap?.();
  };

  const track = trackOf();
  const shown = busy ? track : dx;
  // It ends with the thumb, and at the far end with the bar itself.
  const fill = shown > 0 ? shown + THUMB + INSET + (INSET * shown) / track : 0;
  return (
    <div
      ref={bar}
      // On its way it keeps its colour: what was slid is what is happening.
      className={cn(s.slide, (ready || busy) && s.slideReady, side === "sell" && s.slideSell, blue && s.slideYes, red && s.slideRed, !dragging && s.slideBack)}
    >
      <div className={s.slideFill} style={{ width: fill }} aria-hidden="true" />
      <div className={s.slideLabel} aria-hidden="true">
        {label}
      </div>
      <button
        type="button"
        className={s.slideThumb}
        style={{ transform: `translateX(${shown}px)` }}
        aria-label={label}
        aria-disabled={!ready || busy}
        onPointerDown={down}
        onPointerMove={move}
        onPointerUp={up}
        onPointerCancel={taken}
        onKeyDown={key}
      >
        {busy ? (
          <LoaderCircle size={22} strokeWidth={2.4} className={s.slideSpin} />
        ) : (
          <ChevronsRight size={24} strokeWidth={2.6} />
        )}
      </button>
    </div>
  );
}
