// A value one part of the chart writes and another reads, WITHOUT the page
// between them rendering: the candle under the pointer changes on every
// pointer move, and the page that holds the chart must not re-render for it.
// The chart sets it; the strip that prints it subscribes (useReadout).
import { useSyncExternalStore } from "react";

export interface ReadoutStore<T> {
  get(): T;
  set(next: T): void;
  subscribe(onChange: () => void): () => void;
}

export function createReadoutStore<T>(initial: T): ReadoutStore<T> {
  let value = initial;
  const subs = new Set<() => void>();
  return {
    get: () => value,
    set(next) {
      if (Object.is(next, value)) return;
      value = next;
      subs.forEach((fn) => fn());
    },
    subscribe(onChange) {
      subs.add(onChange);
      return () => {
        subs.delete(onChange);
      };
    },
  };
}

/** The store's value, re-rendering only the component that reads it. */
export function useReadout<T>(store: ReadoutStore<T>): T {
  return useSyncExternalStore(store.subscribe, store.get, store.get);
}
