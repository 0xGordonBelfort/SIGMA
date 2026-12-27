"use client";

// What the reader has starred in the marketplace, on this device, as the pools keep
// theirs (launchpad/liquidityWatchlist).

import { useCallback, useSyncExternalStore } from "react";

const KEY = "sigma:market:stars";
const NONE: string[] = [];

let ids: string[] = read();
const listeners = new Set<() => void>();

function read(): string[] {
  if (typeof window === "undefined") return NONE;
  try {
    const kept: unknown = JSON.parse(window.localStorage.getItem(KEY) ?? "[]");
    return Array.isArray(kept) ? kept.filter((id): id is string => typeof id === "string") : NONE;
  } catch {
    return NONE;
  }
}

function toggleStar(id: string) {
  ids = ids.includes(id) ? ids.filter((one) => one !== id) : [id, ...ids];
  try {
    window.localStorage.setItem(KEY, JSON.stringify(ids));
  } catch {
    /* storage blocked: the stars last the visit */
  }
  listeners.forEach((on) => on());
}

function subscribe(on: () => void) {
  listeners.add(on);
  return () => {
    listeners.delete(on);
  };
}

export function useMarketStars() {
  const stars = useSyncExternalStore(
    subscribe,
    () => ids,
    () => NONE
  );
  const isStarred = useCallback((id: string) => stars.includes(id), [stars]);
  return { isStarred, toggle: toggleStar };
}
