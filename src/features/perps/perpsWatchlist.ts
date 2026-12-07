"use client";
// THE PERPS WATCHLIST: the pairs the reader saved (founder, 2026-12-07: "a
// star icon for Watchlist, which holds your saved perps pairs ... The star is
// not a perps label, it's the user's personal watchlist"). A pair is saved
// and taken off with the star beside its name in the header (PairLead); the
// market list's first list shows the saved ones (MarketList).
//
// WHERE IT IS KEPT: in this browser, under one key, as the list picker's own
// choice is. Nothing is sent anywhere, so it does not follow the reader to
// another browser yet; an account-wide list needs a table of its own.
//
// This file must never: put a pair on the list the reader did not save (no
// starting pairs), or touch storage during render.
import { useSyncExternalStore } from "react";

export const PERPS_WATCHLIST_KEY = "sigma:perps:watchlist:v1";
/** The most pairs the list keeps; the oldest is dropped for a new one. */
export const PERPS_WATCHLIST_MAX = 200;
/** A market's id is short ("BTC", "xyz:NVDA"); anything longer is not one. */
const COIN_MAX = 40;

const isCoin = (v: unknown): v is string => typeof v === "string" && v.length > 0 && v.length <= COIN_MAX && v.trim() === v;

/** Stored text → the saved pairs, in the order they were saved. Anything that
 *  is not a list of market ids is no list; a repeat or a value that is not an
 *  id is dropped, so a hand-edited value cannot break the page. */
export function parseStoredWatchlist(raw: string | null | undefined): string[] {
  if (!raw) return [];
  let v: unknown;
  try {
    v = JSON.parse(raw);
  } catch {
    return [];
  }
  if (!Array.isArray(v)) return [];
  const out: string[] = [];
  for (const item of v) if (isCoin(item) && !out.includes(item)) out.push(item);
  return out.slice(-PERPS_WATCHLIST_MAX);
}

/** `list` with one pair saved or taken off. The same list back when nothing
 *  changes. A new pair goes last; over the cap the oldest goes. Pure. */
export function withWatched(list: readonly string[], coin: string, on: boolean): readonly string[] {
  if (!isCoin(coin)) return list;
  const has = list.includes(coin);
  if (has === on) return list;
  return on ? [...list, coin].slice(-PERPS_WATCHLIST_MAX) : list.filter((c) => c !== coin);
}

// One small store, so the header's star and the list show the same pairs.
const NONE: readonly string[] = Object.freeze([]);
let cached: readonly string[] | null = null;
const listeners = new Set<() => void>();

function read(): readonly string[] {
  if (cached) return cached;
  try {
    cached = parseStoredWatchlist(window.localStorage.getItem(PERPS_WATCHLIST_KEY));
  } catch {
    cached = NONE; // storage blocked: the list lasts for the visit
  }
  return cached;
}
function subscribe(onChange: () => void) {
  listeners.add(onChange);
  // Another tab saved or took off a pair.
  const onStorage = (e: StorageEvent) => {
    if (e.key !== PERPS_WATCHLIST_KEY) return;
    cached = parseStoredWatchlist(e.newValue);
    onChange();
  };
  window.addEventListener("storage", onStorage);
  return () => {
    listeners.delete(onChange);
    window.removeEventListener("storage", onStorage);
  };
}
const onServer = () => NONE;

/** The reader's saved pairs, oldest first. */
export function usePerpsWatchlist(): readonly string[] {
  return useSyncExternalStore(subscribe, read, onServer);
}

/** Saves a pair, or takes it off; an event handler's call. */
export function setPerpsWatched(coin: string, on: boolean) {
  const cur = read();
  const next = withWatched(cur, coin, on);
  if (next === cur) return;
  cached = next;
  try {
    window.localStorage.setItem(PERPS_WATCHLIST_KEY, JSON.stringify(next));
  } catch {
    /* storage blocked or full: the list holds for this page */
  }
  listeners.forEach((fn) => fn());
}
