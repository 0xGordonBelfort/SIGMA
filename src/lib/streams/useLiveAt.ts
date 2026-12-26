"use client";

// Whether somebody on the screen is in a live room right now. One read for all
// of the pictures that ask, made again for as long as one of them is drawn.

import { useCallback, useSyncExternalStore } from "react";
import type { LiveAt, LivePeople } from "./livePeople";

const AGAIN_MS = 30_000;
/** Pictures that come up together are asked about together. */
const TOGETHER_MS = 80;
/** The route's most (MOST_ASKED): the last ones drawn. */
const MOST = 100;

const asking = new Map<string, Set<() => void>>();
let known: LivePeople = {};
let timer = 0;
let reading = false;

const onScreen = () => [...asking.keys()].slice(-MOST);

function plan(after: number): void {
  window.clearTimeout(timer);
  timer = window.setTimeout(() => void read(), after);
}

function take(next: LivePeople): void {
  // Somebody it says the same of keeps the same object, and is not drawn again.
  const same = (id: string, at: LiveAt) => (JSON.stringify(known[id]) === JSON.stringify(at) ? known[id] : at);
  known = Object.fromEntries(Object.entries(next).map(([id, at]) => [id, same(id, at)]));
  for (const pictures of asking.values()) pictures.forEach((tell) => tell());
}

async function read(): Promise<void> {
  const ids = onScreen();
  if (ids.length === 0 || document.hidden) return;
  reading = true;
  try {
    const res = await fetch(`/api/streams/live/people?ids=${ids.map(encodeURIComponent).join(",")}`);
    if (res.ok) take((await res.json()) as LivePeople);
  } catch {
    // What was known stands until the next read.
  }
  reading = false;
  plan(onScreen().every((id) => ids.includes(id)) ? AGAIN_MS : TOGETHER_MS);
}

/** Nothing is read behind another app; back on this one it is, at once. */
function back(): void {
  if (!document.hidden && !reading) plan(0);
}

function ask(id: string, tell: () => void): () => void {
  if (asking.size === 0) document.addEventListener("visibilitychange", back);
  const pictures = asking.get(id) ?? new Set();
  if (pictures.size === 0) {
    asking.set(id, pictures);
    if (!reading) plan(TOGETHER_MS);
  }
  pictures.add(tell);
  return () => {
    pictures.delete(tell);
    if (pictures.size === 0) asking.delete(id);
    if (asking.size === 0) document.removeEventListener("visibilitychange", back);
  };
}

const notYet = () => null;

/** Null where they are in none, and until it is known. */
export function useLiveAt(userId: string): LiveAt | null {
  const subscribe = useCallback((tell: () => void) => ask(userId, tell), [userId]);
  return useSyncExternalStore(subscribe, () => known[userId] ?? null, notYet);
}
