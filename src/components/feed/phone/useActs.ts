"use client";

// What people really did with their money (GET /api/feed/acts), for the rows between the posts of
// For You and Following: a page of it, more as the list is read down, and the first again when
// the page is come back to.
//
// The posts never wait for it, and nothing is said about it: where it cannot be read, they stand
// alone.

import { useCallback, useEffect, useReducer, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { marksOf } from "@/components/liveroom/phone/marks";
import type { FeedFilter } from "./feedFilter";
import { whoOf, type Act } from "./feedRows";

interface Page {
  /** Newest first. */
  acts: readonly Act[];
  /** Where the next page goes on. Null at the end. */
  next: string | null;
}
interface Read extends Page {
  /** When its first page was read. */
  at: number;
}

/** Each list as it was last, by its reader: Back, and a tab that is turned to again, find their
 *  rows at once. */
const kept = new Map<string, Read>();
const NONE: readonly Act[] = [];

/** Come back to after this long, the first page is read again. */
const FRESH_MS = 30_000;
/** So far ahead of the reader the next page is asked for. */
const AHEAD_PX = 1_200;
/** What is waited after a read that failed. After the last of them it is left alone until the
 *  page is come back to. */
const AGAIN_MS = [4_000, 12_000, 30_000];
/** So many pages follow each other by themselves: a filter may let nothing of them through. */
const MOST_ALONE = 5;
/** The list has come to rest when it has not moved for this long. */
const REST_MS = 150;

/** With the marks beside a name as the posts have them (dress.ts). */
function dressed(act: Act): Act {
  const who = { ...whoOf(act), badges: marksOf(whoOf(act).badges) };
  return act.kind === "trade" ? { kind: "trade", trade: { ...act.trade, who } } : { kind: "milestone", milestone: { ...act.milestone, who } };
}

const topOf = (el: HTMLElement | null) => el?.getBoundingClientRect().top ?? 0;

/** `reader`: null while nothing is to be read. `filter`: what the list is narrowed to. */
export function useActs(tab: "foryou" | "following", reader: string | null, filter: FeedFilter) {
  const key = reader && `${reader}:${tab}`;
  const [, redraw] = useReducer((n: number) => n + 1, 0);
  /** The list that failed, or was asked for often enough by itself: for now it is as long as it
   *  gets. */
  const [resting, setResting] = useState<string | null>(null);
  /** The list, and in it the place where more of the acts go in. */
  const list = useRef<HTMLDivElement>(null);
  const edge = useRef<HTMLDivElement>(null);
  /** Reads what is wanted now, if anything is. `wanted`: the reader did something for it. */
  const look = useRef((_wanted: boolean) => {});
  const stop = useRef(() => {});

  useEffect(() => {
    if (!key) return;
    let asking: AbortController | null = null;
    /** The first page is to be read, as soon as the top of the list is there. */
    let due = false;
    let alone = 0;
    let failed = 0;
    let notBefore = 0;
    let moved = -Infinity;
    let timer: number | undefined;

    /** Draws it, and what is being read stays where it is: for what goes in above it, the page
     *  moves on by as much. Safari does not do that by itself. */
    const draw = (now: Read) => {
      const rows = topOf(list.current) < 0 ? [...(list.current?.children ?? [])] : [];
      const first = rows.find((row) => row.clientHeight > 0 && row.getBoundingClientRect().bottom > 0);
      const was = first?.getBoundingClientRect().top ?? 0;
      kept.set(key, now);
      flushSync(redraw);
      if (first?.isConnected) window.scrollBy({ top: first.getBoundingClientRect().top - was, behavior: "instant" });
    };

    const ask = async (before: string | null) => {
      const mine = (asking = new AbortController());
      let page: Page | null = null;
      try {
        const res = await fetch(`/api/feed/acts?tab=${tab}${before ? `&before=${encodeURIComponent(before)}` : ""}`, { signal: mine.signal });
        const said = res.ok ? ((await res.json()) as Page) : null;
        page = said && { acts: said.acts.map(dressed), next: said.next };
      } catch {
        // Lost on the way, or the page was left. Where somebody still waits it is asked for again below.
      }
      // Not while the list is on its way under a thumb: moving the page would stop it.
      while (page && !mine.signal.aborted && topOf(edge.current ?? list.current) < 0 && performance.now() - moved < REST_MS) {
        await new Promise((rested) => setTimeout(rested, REST_MS));
      }
      if (mine.signal.aborted) return;
      asking = null;
      if (!page) {
        const wait = AGAIN_MS[failed++];
        notBefore = wait === undefined ? Infinity : Date.now() + wait;
        if (wait !== undefined) timer = window.setTimeout(() => look.current(false), wait);
        return setResting(key);
      }
      failed = 0;
      alone += 1;
      setResting(alone >= MOST_ALONE ? key : null);
      const had = kept.get(key);
      if (before && had) return draw({ ...had, acts: [...had.acts, ...page.acts], next: page.next });
      // Read on meanwhile: what is there stays until the top is come to again.
      if (had && topOf(list.current) < 0) return;
      due = false;
      draw({ ...page, at: Date.now() });
    };

    look.current = (wanted) => {
      if (wanted) alone = 0;
      if (asking || document.visibilityState === "hidden" || Date.now() < notBefore) return;
      const had = kept.get(key);
      if (due && (!had || topOf(list.current) >= 0)) return void ask(null);
      if (had?.next && alone < MOST_ALONE && edge.current && topOf(edge.current) < window.innerHeight + AHEAD_PX) void ask(had.next);
    };
    stop.current = () => {
      asking?.abort();
      asking = null;
    };
    const onScroll = () => {
      moved = performance.now();
      look.current(true);
    };
    const back = () => {
      if (document.visibilityState === "hidden") return;
      due ||= Date.now() - (kept.get(key)?.at ?? 0) > FRESH_MS;
      failed = notBefore = 0;
      look.current(true);
    };
    back();
    window.addEventListener("scroll", onScroll, { passive: true });
    document.addEventListener("visibilitychange", back);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("scroll", onScroll);
      document.removeEventListener("visibilitychange", back);
      stop.current();
      look.current = stop.current = () => {};
    };
  }, [key, tab]);

  // Drawn anew, the end of it may have come nearer. Another filter is another wish.
  const narrowed = JSON.stringify(filter);
  const last = useRef(narrowed);
  useEffect(() => {
    look.current(last.current !== narrowed);
    last.current = narrowed;
  });

  /** Somebody the reader has just blocked goes out of it, and out of what is on its way. */
  const drop = useCallback(
    (id: string) => {
      const had = key ? kept.get(key) : undefined;
      if (key && had) kept.set(key, { ...had, acts: had.acts.filter((act) => whoOf(act).id !== id) });
      stop.current();
      redraw();
    },
    [key]
  );

  const read = key ? (kept.get(key) ?? null) : null;
  return {
    acts: read?.acts ?? NONE,
    /** There is more of it to come. */
    coming: key !== null && resting !== key && (read === null || read.next !== null),
    list,
    edge,
    drop,
  };
}
