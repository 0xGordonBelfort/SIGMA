// Spot orders: work that a page sees to by itself, behind its screens (usePermission.ts
// and useDollars.ts): when it is set off, and in whose turn it runs. Whatever screens
// are open, one of each goes on at a time in a page.

import { useEffect, useState } from "react";

/** A page that is left open is a new visit after this long. */
export const VISIT_MS = 60 * 60_000;

/** No answer by then is none. */
export const inTime = <T>(work: Promise<T>, limitMs: number): Promise<T> =>
  new Promise((done, fail) => {
    const timer = setTimeout(() => fail(new Error("there was no answer in time")), limitMs);
    void work.then(done, fail).finally(() => clearTimeout(timer));
  });

/**
 * In turn with the browser's other tabs, under this name. (Within a page whoever asks is
 * in line already.) A turn is waited for no longer than `limitMs`: a tab that the phone
 * has put to sleep in the middle of its own lets nobody else have one. So what takes
 * turns here must be such that two at once do little harm: two devices do not take turns
 * either.
 */
export async function inTurn<T>(name: string, limitMs: number, run: () => Promise<T>): Promise<T> {
  const locks = typeof navigator === "undefined" ? undefined : navigator.locks;
  if (!locks) return run();
  let begun = false;
  const waits = new AbortController();
  const timer = setTimeout(() => waits.abort(), limitMs);
  try {
    return await locks.request(name, { signal: waits.signal }, () => {
      begun = true;
      return run();
    });
  } catch (e) {
    if (begun) throw e;
    return run();
  } finally {
    clearTimeout(timer);
  }
}

export interface Errand {
  /** A page that was opened, or has been open for another while. */
  visit(): void;
  /** The orders that can still act, of what a screen follows. */
  saw(follows: string, live: string): void;
}

const changed: (() => void)[] = [];
/** An order changed, and no screen that would tell is open: its page had moved on by
 *  the time the server answered. */
export const changedElsewhere = (): void => changed.forEach((tell) => tell());

/** `look`: it may have something to do. `opened`: a page was opened. */
export function createErrand(look: (opened: boolean) => void): Errand {
  let visitedAt: number | null = null;
  const stood = new Map<string, string>();
  // (Null: this page has not been told that there is anything of the kind here.)
  changed.push(() => void (visitedAt !== null && look(false)));
  return {
    visit() {
      const now = Date.now();
      if (visitedAt !== null && Math.abs(now - visitedAt) < VISIT_MS) return;
      visitedAt = now;
      look(true);
    },
    saw(follows, live) {
      const were = stood.get(follows);
      stood.set(follows, live);
      if (were !== undefined && were !== live) look(false);
    },
  };
}

/** Is the tab on screen? True until the browser says otherwise. */
export function usePageVisible(): boolean {
  const [visible, setVisible] = useState(true);
  useEffect(() => {
    const read = () => setVisible(document.visibilityState !== "hidden");
    read();
    document.addEventListener("visibilitychange", read);
    return () => document.removeEventListener("visibilitychange", read);
  }, []);
  return visible;
}

export interface Followed {
  visible: boolean;
  /** What the screen has the orders of. */
  follows: string | null;
  /** Those of them that can still act, null until a list has said. */
  live: readonly string[] | null;
}

/** Set off by a screen of orders while `on`: as it is opened, and whenever an order was
 *  placed, changed, taken down or filled, here or anywhere else. */
export function useErrand(errand: Errand, on: boolean, { visible, follows, live }: Followed): void {
  useEffect(() => {
    if (!on || !visible) return;
    errand.visit();
    const again = setInterval(errand.visit, VISIT_MS / 4);
    return () => clearInterval(again);
  }, [errand, on, visible]);

  const ids = live === null ? null : [...live].sort().join();
  useEffect(() => {
    if (on && follows !== null && ids !== null) errand.saw(follows, ids);
  }, [errand, on, follows, ids]);
}
