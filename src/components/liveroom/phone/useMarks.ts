"use client";

// The marks beside the names of real people in a room and in its chat (marks.ts), who come
// without any. The app's one read of them answers for many names at once, and each is asked for
// once.

import { useCallback, useEffect, useSyncExternalStore } from "react";
import type { UserBadge } from "@/components/org/BadgeIcon";
import { marksOf } from "./marks";

type Marks = ReadonlyMap<string, readonly UserBadge[]>;
const NONE: readonly UserBadge[] = [];
/** As many as it answers for (api/badges/by-handle). */
const MOST = 100;
const TOGETHER_MS = 80;

let known: Marks = new Map();
const asked = new Set<string>();
const waiting = new Set<string>();
const readers = new Set<() => void>();
const listen = (read: () => void) => {
  readers.add(read);
  return () => {
    readers.delete(read);
  };
};

async function askNow() {
  const handles = [...waiting].slice(0, MOST);
  for (const handle of handles) waiting.delete(handle);
  if (waiting.size > 0) window.setTimeout(askNow, TOGETHER_MS);
  try {
    const res = await fetch("/api/badges/by-handle", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ handles }) });
    if (!res.ok) throw new Error(String(res.status));
    const { badges = {} } = (await res.json()) as { badges?: Record<string, UserBadge[]> };
    known = new Map([...known, ...handles.map((handle) => [handle, marksOf(badges[handle] ?? NONE)] as const)]);
    for (const read of readers) read();
  } catch {
    // Without an answer they wear none this time.
    for (const handle of handles) asked.delete(handle);
  }
}

export function useMarks(usernames: readonly string[]): (username: string) => readonly UserBadge[] {
  const now = useSyncExternalStore(
    listen,
    () => known,
    () => known
  );
  useEffect(() => {
    for (const username of usernames) {
      const handle = username.toLowerCase();
      if (asked.has(handle)) continue;
      if (waiting.size === 0) window.setTimeout(askNow, TOGETHER_MS);
      asked.add(handle);
      waiting.add(handle);
    }
  }, [usernames]);
  return useCallback((username) => now.get(username.toLowerCase()) ?? NONE, [now]);
}
