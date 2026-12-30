"use client";

// Whether the phone's search is open: its button and its box are the bottom bar's
// (nav/BottomMobileNav), on every page the bar is on.

import { useSyncExternalStore } from "react";

let open = false;
const readers = new Set<() => void>();
const listen = (read: () => void) => {
  readers.add(read);
  return () => void readers.delete(read);
};

export function openSearch(on: boolean): void {
  if (open === on) return;
  open = on;
  for (const read of readers) read();
}

export const useSearchOpen = (): boolean =>
  useSyncExternalStore(
    listen,
    () => open,
    () => false
  );
