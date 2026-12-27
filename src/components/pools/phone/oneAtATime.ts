// One money move of a kind at a time, wherever the reader goes meanwhile. The pad or the
// page it was begun on can be closed while it is on its way: a slide made after coming
// back waits for that one and gets its answer, and never sends a second.

import { useSyncExternalStore } from "react";
import { walletMoved } from "@/components/token/phone/walletMoved";

const running = new Map<string, Promise<unknown>>();
const heard = new Set<() => void>();
const changed = () => heard.forEach((one) => one());
const hear = (one: () => void) => {
  heard.add(one);
  return () => void heard.delete(one);
};

export function once<T>(what: string, start: () => Promise<T>): Promise<T> {
  const now = running.get(what);
  if (now) return now as Promise<T>;
  const going = start().finally(() => {
    running.delete(what);
    changed();
    walletMoved();
  });
  running.set(what, going);
  changed();
  return going;
}

/** One of that kind is on its way. */
export const useRunning = (what: string): boolean =>
  useSyncExternalStore(
    hear,
    () => running.has(what),
    () => false
  );
