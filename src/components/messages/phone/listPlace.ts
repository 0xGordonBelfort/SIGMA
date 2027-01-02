"use client";

// The phone's list of conversations as it was when one of them was opened. Founder, 2026-12-30, of
// the way back: "return the user to the DM list with its scroll position kept". The list is read
// again every time it is shown, so without this it would stand empty for a moment, at its top.

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { phoneLayoutNow } from "@/components/feed/home/usePhoneLayout";
import type { Conversation } from "../useConversations";

interface List {
  convos: Conversation[];
  nextCursor: string | null;
  /** More than its first page is loaded. */
  paged: boolean;
}

interface Place extends List {
  y: number;
  /** The conversation that was opened from it, */
  opened: string;
  /** whether that is on the screen, */
  open: boolean;
  /** and when it last was. */
  left: number;
}

let place: Place | null = null;

/** Somewhere else for longer than this, and the list begins at its top again. */
const FRESH_MS = 20_000;

/** That conversation as the list had it, when it was opened there. */
export const opened = (id: string): Conversation | undefined => (place?.opened === id ? place.convos.find((c) => c.id === id) : undefined);

/** A conversation is on the screen. True: it was opened from the list, the page before it. */
export function enter(id: string): boolean {
  if (place?.opened !== id) place = null;
  if (place) place.open = true;
  return place !== null;
}

export function leave() {
  if (!place) return;
  place.open = false;
  place.left = Date.now();
}

/** The reader is no longer in that conversation: the list is another one now. */
export function forget() {
  place = null;
}

/** The list as it was, on the way back from a conversation. Null anywhere else, and always on the
 *  desktop, whose list stays beside the conversation. */
export function useListAsItWas(): List | null {
  const [was] = useState(() => (place && (place.open || Date.now() - place.left < FRESH_MS) ? place : null));
  useLayoutEffect(() => {
    if (!was) return;
    const there = () => window.scrollTo(0, was.y);
    there();
    // The app puts a new page at its top after this, and Safari where it thinks it was.
    const frame = requestAnimationFrame(there);
    return () => cancelAnimationFrame(frame);
  }, [was]);
  return was;
}

/** Keeps the list for the way back, the moment a conversation is opened from it. */
export function useKeepList(list: List) {
  const latest = useRef(list);
  useEffect(() => {
    latest.current = list;
  });
  useEffect(() => {
    const opening = (e: MouseEvent) => {
      const row = e.target instanceof Element ? e.target.closest<HTMLAnchorElement>('a[href^="/messages/"]') : null;
      if (!row || !phoneLayoutNow()) return;
      const opened = row.pathname.slice("/messages/".length);
      const { convos } = latest.current;
      place = { ...latest.current, convos: convos.map((c) => (c.id === opened ? { ...c, unread: false } : c)), y: window.scrollY, opened, open: false, left: 0 };
    };
    document.addEventListener("click", opening, true);
    return () => document.removeEventListener("click", opening, true);
  }, []);
}
