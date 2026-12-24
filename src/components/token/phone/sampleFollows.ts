"use client";

// Who the viewer "follows" among the sample people of the Demo switch.
//
// A sample holder's handle may be a real stranger's, so Follow on one sends
// nothing (useHostFollow's own rule). It still has to be true to itself: a
// sample person followed in their drawer stands in the Holders tab under
// Following, and is still followed when the drawer is opened again. Kept for
// the visit and nowhere else.

import { useSyncExternalStore } from "react";

let followed: ReadonlySet<string> = new Set();
const NOBODY: ReadonlySet<string> = new Set();
const listeners = new Set<() => void>();

const bare = (handle: string) => handle.replace(/^@/, "").toLowerCase();

export function toggleSampleFollow(handle: string): void {
  const next = new Set(followed);
  if (!next.delete(bare(handle))) next.add(bare(handle));
  followed = next;
  for (const l of listeners) l();
}

const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => void listeners.delete(l);
};

/** Says whether a sample person is followed. */
export function useSampleFollows(): (handle: string) => boolean {
  const set = useSyncExternalStore(
    subscribe,
    () => followed,
    () => NOBODY
  );
  return (handle) => set.has(bare(handle));
}
