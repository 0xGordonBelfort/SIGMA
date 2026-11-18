"use client";

// PanelChrome — the tab row and the chip rail that sit at the top of every
// center-dock panel.
//
// The LAYOUT is lifted from the reference app (a horizontally scrollable
// tab strip; a drag-to-scroll chip rail with a fade mask on the right edge
// so a clipped chip reads as "more this way"). The LOOK is ours: the
// locked two-tone palette, and the platform's green active pill from the
// Terminal's screener strip. The reference app's own palette is not used
// anywhere in this directory.

import { useCallback, useRef, type PointerEvent as ReactPointerEvent } from "react";
import { cn } from "@/lib/utils";

/** The panel's Memes / Stocks / NFTs row (it was Tokens / Alerts /
 *  Leaderboard / Feed until 2026-10-09 — generic over the key type, so the
 *  relabel needed nothing here but this line).
 *
 *  Active state is carried by WEIGHT AND COLOUR, not a pill — a pill here
 *  would compete with the green chip directly below it, and the panel
 *  header is only 36px tall. */
export function PanelTabRow<K extends string>({
  tabs,
  active,
  onChange,
}: {
  tabs: ReadonlyArray<readonly [K, string]>;
  active: K;
  onChange: (k: K) => void;
}) {
  return (
    <div
      role="tablist"
      aria-label="Panel view"
      // self-stretch: the strip spans the header's full height, so the
      // tabs' invisible hit areas below are not clipped by overflow-y.
      className="no-scrollbar flex min-w-0 flex-1 items-center gap-2 self-stretch overflow-x-auto overflow-y-hidden"
      style={{ scrollbarWidth: "none" }}
    >
      {tabs.map(([key, label], i) => (
        <div key={key} className="flex flex-none items-center gap-2">
          {i > 0 && <span aria-hidden className="h-4 w-px bg-ink-700/60" />}
          <button
            type="button"
            role="tab"
            aria-selected={active === key}
            onClick={() => onChange(key)}
            className={cn(
              "relative flex-none whitespace-nowrap text-[12px] font-bold tracking-tight transition-colors",
              // Hit area: the label is 18px tall; an invisible ::before
              // fills the header height and half of each side gap. No
              // visual change.
              "before:absolute before:-inset-x-2 before:-inset-y-[11px] before:content-['']",
              "focus:outline-none focus-visible:underline focus-visible:underline-offset-4",
              active === key
                ? "text-white"
                : "text-ink-400 hover:text-ink-200"
            )}
          >
            {label}
          </button>
        </div>
      ))}
    </div>
  );
}

/** Drag-to-scroll horizontal chip rail.
 *
 *  Pointer-drag is opt-in on top of native overflow scrolling, never a
 *  replacement for it: wheel, trackpad, touch and keyboard all still work
 *  untouched. The 4px movement threshold is what keeps a drag from
 *  swallowing the click on the chip you started the drag from. */
export function FilterChipRail({
  chips,
  active,
  onChange,
}: {
  chips: ReadonlyArray<readonly [string, string]>;
  active: string;
  onChange: (k: string) => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const drag = useRef<{ x: number; left: number; moved: boolean } | null>(null);

  const onPointerDown = useCallback((e: ReactPointerEvent<HTMLDivElement>) => {
    // Mouse only. Touch and pen keep the platform's own momentum scrolling,
    // which is better than anything reimplemented here.
    if (e.pointerType !== "mouse") return;
    const el = ref.current;
    if (!el) return;
    drag.current = { x: e.clientX, left: el.scrollLeft, moved: false };
  }, []);

  const onPointerMove = useCallback((e: ReactPointerEvent<HTMLDivElement>) => {
    const el = ref.current;
    const d = drag.current;
    if (!el || !d) return;
    const dx = e.clientX - d.x;
    if (!d.moved && Math.abs(dx) < 4) return;
    d.moved = true;
    el.scrollLeft = d.left - dx;
  }, []);

  const endDrag = useCallback(() => {
    drag.current = null;
  }, []);

  return (
    <div className="relative shrink-0">
      <div
        ref={ref}
        className={cn(
          "no-scrollbar flex items-center gap-1.5 overflow-x-auto overflow-y-hidden",
          "whitespace-nowrap px-3 pb-2 pt-1.5 select-none",
          "cursor-grab active:cursor-grabbing"
        )}
        style={{ scrollbarWidth: "none" }}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={endDrag}
        onPointerLeave={endDrag}
        onPointerCancel={endDrag}
      >
        {chips.map(([key, label]) => (
          <button
            key={key}
            type="button"
            role="tab"
            aria-selected={active === key}
            onClick={() => {
              // Swallow the click that ends a drag, not every click.
              if (drag.current?.moved) return;
              onChange(key);
            }}
            className={cn(
              "inline-flex h-7 flex-none items-center rounded-lg px-2.5",
              "text-[10.5px] font-extrabold uppercase tracking-wider transition-colors",
              "focus:outline-none focus-visible:ring-2 focus-visible:ring-white",
              active === key
                ? "bg-green-500 text-black"
                : "border border-ink-700/70 text-ink-300 hover:bg-green-500/10 hover:text-white"
            )}
          >
            {label}
          </button>
        ))}
      </div>
      {/* Right-edge fade: a chip cut off by the scroll port reads as
          "there is more", which a hard crop does not. Matches the vessel
          tone so it disappears into the panel rather than banding. */}
      <div
        aria-hidden
        className="pointer-events-none absolute inset-y-0 right-0 w-6 bg-gradient-to-l from-ink-900 to-transparent"
      />
    </div>
  );
}
