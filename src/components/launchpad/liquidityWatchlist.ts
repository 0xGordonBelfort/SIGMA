"use client";

// Client-side store for the user's starred Liquidity pools. Phase 1/2a keeps
// this purely local (localStorage) — no DB round-trip — so the star toggle in
// the Liquidity table and the "Liquidity Pools" tab in the Watchlist drawer
// stay in sync across the tree. When Phase 2 lands real data this swaps to an
// API-backed store with the same hook shape.

import { useCallback, useSyncExternalStore } from "react";

const KEY = "sigma.liquidity.watchlist.v1";

let ids: string[] = load();
const listeners = new Set<() => void>();

function load(): string[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = window.localStorage.getItem(KEY);
    const parsed = raw ? (JSON.parse(raw) as unknown) : [];
    return Array.isArray(parsed) ? (parsed as string[]) : [];
  } catch {
    return [];
  }
}

function persist() {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(KEY, JSON.stringify(ids));
  } catch {
    /* ignore quota / private-mode failures */
  }
}

function emit() {
  listeners.forEach((l) => l());
}

/** Toggle a pool id in/out of the watchlist. */
export function toggleLiquidityStar(id: string) {
  ids = ids.includes(id) ? ids.filter((x) => x !== id) : [id, ...ids];
  persist();
  emit();
}

function subscribe(cb: () => void) {
  listeners.add(cb);
  return () => {
    listeners.delete(cb);
  };
}

function getSnapshot(): string[] {
  return ids;
}

const SERVER_EMPTY: string[] = [];
function getServerSnapshot(): string[] {
  return SERVER_EMPTY;
}

export function useLiquidityWatchlist() {
  const starred = useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);
  const isStarred = useCallback(
    (id: string) => starred.includes(id),
    [starred]
  );
  const toggle = useCallback((id: string) => toggleLiquidityStar(id), []);
  return { starred, isStarred, toggle };
}
