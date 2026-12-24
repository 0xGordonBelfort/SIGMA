"use client";

// A sliding bar: one value picked from a row of places by sliding a handle
// along a bar (founder, 2026-12-23: "you should have a sliding bar to pick
// between 24 hours and 30 days. As it sits we only have a few basic
// options.").
//
// ITS LOOK IS THE DESKTOP PERPS TICKET'S MARGIN SLIDER (features/perps/
// PerpsTicket.tsx, the bar under its Size field). Two drawings of his own
// were tried here first and sent back the same hour: a tall pane with the
// value on a wide thumb ("Looks too bulky to understand what the time frame
// is"), then a hairline track. Then: "[Reference] the slider we have on perps
// for margin in the desktop side. Bring that look to this mobile layout".
// So, part for part, as that ticket draws it:
//   the bar     a field as tall as the drawer's others;
//   the fill    a green tint from the bar's left to the handle;
//   the ticks   small marks at fixed places along it (the ticket's stand at
//               its quarters; the caller says where these stand);
//   the handle  a thin green bar, kept inside the bar's ends.
// The value is written in the box that stands beside it, as the ticket's
// percent box does: the caller draws that box.
//
// A touch anywhere on the bar takes the handle there and it then follows the
// finger; the arrow keys step it, Home and End take it to the ends. It is a
// slider to a screen reader, with the value read in words.

import { useCallback, useRef, useState, type KeyboardEvent, type PointerEvent as ReactPointerEvent } from "react";
import { cn } from "@/lib/utils";
import s from "./phoneTrade.module.css";

export function SlideBar({
  label,
  count,
  index,
  onChange,
  valueText,
  ticks = [],
  tone = "up",
}: {
  /** What the bar sets, for a screen reader ("Closes in"). */
  label: string;
  /** How many places the bar has. */
  count: number;
  /** The place the handle is on, from 0. */
  index: number;
  onChange: (index: number) => void;
  /** The value in words ("7 days"). */
  valueText: string;
  /** The places that carry a small mark. */
  ticks?: readonly number[];
  /** The fill's and the handle's colour: green as the ticket's is, or rose
   *  for a bar that sets a sell or a stop (the chart's order drawers). */
  tone?: "up" | "down";
}) {
  const bar = useRef<HTMLDivElement | null>(null);
  const [held, setHeld] = useState(false);
  const last = Math.max(1, count - 1);
  const at = Math.max(0, Math.min(last, index));
  const pct = (at / last) * 100;

  const go = useCallback(
    (next: number) => {
      const to = Math.max(0, Math.min(last, Math.round(next)));
      if (to !== at) onChange(to);
    },
    [at, last, onChange]
  );
  /** The place under a finger. */
  const placeAt = useCallback(
    (clientX: number) => {
      const node = bar.current;
      if (!node) return;
      const box = node.getBoundingClientRect();
      if (!(box.width > 0)) return;
      go(((clientX - box.left) / box.width) * last);
    },
    [go, last]
  );

  const down = (e: ReactPointerEvent<HTMLDivElement>) => {
    setHeld(true);
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // Not captured: the bar still follows while the finger stays on it.
    }
    placeAt(e.clientX);
  };
  const move = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (held) placeAt(e.clientX);
  };
  const up = () => setHeld(false);
  const key = (e: KeyboardEvent<HTMLDivElement>) => {
    const step =
      e.key === "ArrowRight" || e.key === "ArrowUp"
        ? 1
        : e.key === "ArrowLeft" || e.key === "ArrowDown"
          ? -1
          : e.key === "PageUp"
            ? 7
            : e.key === "PageDown"
              ? -7
              : null;
    if (step !== null) {
      e.preventDefault();
      go(at + step);
    } else if (e.key === "Home") {
      e.preventDefault();
      go(0);
    } else if (e.key === "End") {
      e.preventDefault();
      go(last);
    }
  };

  return (
    <div
      ref={bar}
      role="slider"
      tabIndex={0}
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={last}
      aria-valuenow={at}
      aria-valuetext={valueText}
      className={cn(s.bar, held && s.barHeld, tone === "down" && s.barDown)}
      onPointerDown={down}
      onPointerMove={move}
      onPointerUp={up}
      onPointerCancel={up}
      onKeyDown={key}
    >
      <span className={s.barFill} style={{ width: `${pct}%` }} aria-hidden="true" />
      {ticks.map((place) => (
        <span key={place} className={s.barTick} style={{ left: `${(Math.max(0, Math.min(last, place)) / last) * 100}%` }} aria-hidden="true" />
      ))}
      {/* Kept inside the bar's two ends, as the ticket's is. */}
      <span className={s.barHandle} style={{ left: `clamp(4px, ${pct}%, calc(100% - 4px))` }} aria-hidden="true" />
    </div>
  );
}
