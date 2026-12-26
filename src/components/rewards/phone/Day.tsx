"use client";

// The day as the Golden hour is picked on it: a mark for each hour on the
// reader's own clock, the chosen one gold. The dashboard's drawer moves a live
// token's hour on it (GoldHour.tsx), and the create page sets a new one's.

import { useMemo, useRef, useState, type KeyboardEvent, type PointerEvent as ReactPointerEvent } from "react";
import { GOLD_HOURS_UTC, localHourLabel } from "@/components/launchpad/GoldHourPicker";
import { cn } from "@/lib/utils";
import c from "./controls.module.css";

/** Where a UTC hour starts on the reader's own clock, in minutes of the day. */
function startsAt(hourUtc: number): number {
  const now = new Date();
  const at = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), hourUtc));
  return at.getHours() * 60 + at.getMinutes();
}

/** "1:00 – 2:00 PM", on the reader's own clock. The range comes with thin
 *  spaces, too thin at this size, and one that ends at midnight would come with
 *  both its dates. */
export function windowWords(hourUtc: number): string {
  const now = new Date();
  const from = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), hourUtc));
  const to = new Date(from.getTime() + 3_600_000);
  const clock = new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" });
  const range = from.getDate() === to.getDate() ? clock.formatRange(from, to) : `${clock.format(from)} – ${clock.format(to)}`;
  return range.replace(/[\u2009\u202f\u00a0]/g, " ");
}

/** The day: a mark for each hour, the chosen one gold. A finger anywhere on it
 *  takes the gold there, and it follows the finger; the arrow keys step it. */
export function Day({ was, on, onPick }: { was: number | null; on: number | null; onPick: ((hourUtc: number) => void) | null }) {
  // A zone half an hour off the hour starts its day inside a UTC hour, so the
  // hours stand in the order they come up on the reader's own clock.
  const order = useMemo(() => [...GOLD_HOURS_UTC].sort((a, b) => startsAt(a) - startsAt(b)), []);
  const bar = useRef<HTMLDivElement>(null);
  const [held, setHeld] = useState(false);
  const at = on === null ? -1 : order.indexOf(on);
  const go = (place: number) => {
    const next = order[Math.max(0, Math.min(23, place))];
    if (onPick && next !== undefined && next !== on) onPick(next);
  };
  const under = (clientX: number) => {
    const box = bar.current?.getBoundingClientRect();
    if (box && box.width > 0) go(Math.floor(((clientX - box.left) / box.width) * 24));
  };
  const down = (e: ReactPointerEvent<HTMLDivElement>) => {
    setHeld(true);
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // Not captured: it still follows while the finger stays on it.
    }
    under(e.clientX);
  };
  const key = (e: KeyboardEvent<HTMLDivElement>) => {
    const step = e.key === "ArrowRight" || e.key === "ArrowUp" ? 1 : e.key === "ArrowLeft" || e.key === "ArrowDown" ? -1 : null;
    const to = step !== null ? at + step : e.key === "Home" ? 0 : e.key === "End" ? 23 : null;
    if (to === null) return;
    e.preventDefault();
    go(to);
  };
  return (
    <div>
      <div
        ref={bar}
        role="slider"
        tabIndex={onPick ? 0 : -1}
        aria-label="Golden hour"
        aria-disabled={onPick ? undefined : true}
        aria-valuemin={0}
        aria-valuemax={23}
        aria-valuenow={Math.max(0, at)}
        aria-valuetext={on === null ? "No hour" : windowWords(on)}
        className={cn(c.day, !onPick && c.dayStill)}
        onPointerDown={onPick ? down : undefined}
        onPointerMove={(e) => held && under(e.clientX)}
        onPointerUp={() => setHeld(false)}
        onPointerCancel={() => setHeld(false)}
        onKeyDown={onPick ? key : undefined}
      >
        {order.map((h) => (
          <span key={h} className={c.slot} aria-hidden="true">
            <i className={cn(h === on ? c.slotOn : h === was && c.slotWas)} />
          </span>
        ))}
      </div>
      <div className={c.axis} aria-hidden="true">
        {[0, 6, 12, 18].map((place) => (
          <span key={place}>{localHourLabel(order[place]!).replace(":00", "")}</span>
        ))}
      </div>
    </div>
  );
}
