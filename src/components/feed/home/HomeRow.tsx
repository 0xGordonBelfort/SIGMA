"use client";

// The phone homepage's second row, the same under each of its three tabs: the
// star, which is the Watchlist, then that tab's own pills.
//
// Founder, 2026-12-25: "I want to take watchlist and make it just a star symbol
// button and put it in place [of] the filter button ... Second line will now be
// a star and then continue on with trending etc". (Watchlist had been the first
// tab of the row above; the filter control has gone up there.)
//
// THE STAR SHOWS WHAT IS STARRED UNDER THE TAB IT STANDS IN: tokens and stocks
// on Tokens, pairs on Perps, markets on Thesis. Lit, no pill is; a second tap,
// or a tap on any pill, puts the list back.
//
// Each tab keeps its own choice per device, read AFTER mount so the server's
// HTML and the first paint agree.

import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { Star } from "lucide-react";
import { cn } from "@/lib/utils";
import s from "./home.module.css";
import { useMouseDragScroll } from "./useMouseDragScroll";
import { useOwnSwipes } from "./useOwnSwipes";

/** The star's own key, beside the pills': what a device keeps while it is lit,
 *  and the end of the button's id. */
export const STARRED = "watchlist";

/** Room kept between the pill in use and the row's faded edges. */
const EDGE_ROOM_PX = 26;

/** Kept as they are written: a constant, never built while rendering. */
export type HomePills<K extends string> = readonly (readonly [key: K, label: string])[];

export interface HomeRowState<K extends string> {
  /** The pill in use, or the one the star goes back to. */
  pill: K;
  starred: boolean;
  pick: (pill: K) => void;
  star: () => void;
}

/** `kept`: where the device keeps the choice. A `sigma:` key, so the sign-out
 *  sweep (clearUserLocalState) takes it with the rest. */
export function useHomeRow<K extends string>(kept: string, pills: HomePills<K>): HomeRowState<K> {
  const [pill, setPill] = useState<K>(pills[0][0]);
  const [starred, setStarred] = useState(false);
  useEffect(() => {
    try {
      const last = window.localStorage.getItem(kept);
      const known = pills.find(([key]) => key === last);
      if (last === STARRED) setStarred(true);
      else if (known) setPill(known[0]);
    } catch {
      /* storage blocked: it opens on the first pill */
    }
  }, [kept, pills]);
  const keep = useCallback(
    (choice: string) => {
      try {
        window.localStorage.setItem(kept, choice);
      } catch {
        /* storage blocked: the choice lasts the visit */
      }
    },
    [kept]
  );
  const pick = useCallback(
    (next: K) => {
      setPill(next);
      setStarred(false);
      keep(next);
    },
    [keep]
  );
  const star = useCallback(() => {
    setStarred(!starred);
    keep(starred ? pill : STARRED);
  }, [starred, pill, keep]);
  return { pill, starred, pick, star };
}

/** What the list under the row is named by. */
export const rowLabelId = <K extends string>(listId: string, row: HomeRowState<K>) => `${listId}-${row.starred ? STARRED : row.pill}`;

export function HomeRow<K extends string>({
  label,
  listId,
  pills,
  row,
  star = true,
  end,
}: {
  label: string;
  /** The list it switches. */
  listId: string;
  pills: HomePills<K>;
  row: HomeRowState<K>;
  /** Nothing can be starred in the lists of some rows (feed/phone/LiveGrid). */
  star?: boolean;
  /** A button at the end of the row, which the pills do not scroll. */
  end?: ReactNode;
}) {
  const { ref, handlers } = useMouseDragScroll<HTMLDivElement>();
  // A swipe along the pills scrolls the pills; the page's own sideways swipe
  // (it switches Trenches, Feed and Thesis) never hears it.
  useOwnSwipes(ref);

  // Keep the pill in use in view: the least scroll that shows all of it. A row
  // that has just appeared is placed at once (it is where the row starts, not
  // a move); a pick inside it glides.
  const placed = useRef(false);
  useEffect(() => {
    const strip = ref.current;
    const pill = strip?.querySelector<HTMLElement>('[aria-selected="true"]');
    if (!strip || !pill) return;
    const stripBox = strip.getBoundingClientRect();
    const pillBox = pill.getBoundingClientRect();
    let left = strip.scrollLeft;
    // Where the pill ends when the row stands at its start.
    const endAtStart = pillBox.right - stripBox.left + strip.scrollLeft;
    if (endAtStart + EDGE_ROOM_PX <= strip.clientWidth) {
      // It fits with the row at its start, so the row goes back there: the
      // first pill is never left half under the star for nothing.
      left = 0;
    } else if (pillBox.left < stripBox.left + EDGE_ROOM_PX) {
      left += pillBox.left - stripBox.left - EDGE_ROOM_PX;
    } else if (pillBox.right > stripBox.right - EDGE_ROOM_PX) {
      left += pillBox.right - stripBox.right + EDGE_ROOM_PX;
    }
    strip.scrollTo({ left: Math.max(0, left), behavior: placed.current ? "smooth" : "auto" });
    placed.current = true;
  }, [row.pill, row.starred, ref]);

  return (
    <div className={s.tabsRow}>
      {star ? (
        <button
          type="button"
          id={`${listId}-${STARRED}`}
          className={s.tool}
          aria-label="Watchlist"
          aria-pressed={row.starred}
          aria-controls={listId}
          onClick={row.star}
        >
          <Star size={17} strokeWidth={2} fill={row.starred ? "currentColor" : "none"} aria-hidden="true" />
        </button>
      ) : null}
      <div ref={ref} role="tablist" aria-label={label} className={cn(s.tabs, !star && s.tabsAlone)} {...handlers}>
        {pills.map(([key, name]) => (
          <button
            key={key}
            type="button"
            role="tab"
            id={`${listId}-${key}`}
            aria-selected={!row.starred && row.pill === key}
            aria-controls={listId}
            onClick={() => row.pick(key)}
            className={s.tab}
          >
            {name}
          </button>
        ))}
      </div>
      {end}
    </div>
  );
}
