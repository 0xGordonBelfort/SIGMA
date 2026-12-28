"use client";

// Which page of the square is in view: the video, 0, or one of the posts pinned beside it.
// Apart from the desk, so that a swipe draws the dots again and nothing else.

import { useSyncExternalStore } from "react";

let page = 0;
const readers = new Set<() => void>();
const listen = (read: () => void) => {
  readers.add(read);
  return () => {
    readers.delete(read);
  };
};

export function turnedTo(next: number) {
  if (next === page) return;
  page = next;
  for (const read of readers) read();
}

export const usePageInView = (): number =>
  useSyncExternalStore(
    listen,
    () => page,
    () => 0
  );
