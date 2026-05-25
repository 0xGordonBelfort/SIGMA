"use client";

// Shared client cooldown state for the 📣 Call button. The 6h
// cooldown is global per user, so every Call button on screen shows
// the same countdown. We fetch /api/callouts/cooldown ONCE (module-
// level cache + in-flight dedupe) so a grid of cue cards doesn't fire
// N identical requests, tick it down locally every second, and let
// any button push an update after a call (success → full cooldown,
// 429 → server's remaining).

import { useEffect, useState } from "react";

type Cache = { endsAt: number; fetchedAt: number };

let cache: Cache | null = null;
let inflight: Promise<void> | null = null;
const TTL_MS = 15_000;
const subscribers = new Set<() => void>();

function notify() {
  subscribers.forEach((fn) => fn());
}

async function fetchRemaining(): Promise<void> {
  try {
    const res = await fetch("/api/callouts/cooldown", { cache: "no-store" });
    if (!res.ok) return;
    const data = (await res.json()) as { remainingMs?: number };
    const ms = typeof data.remainingMs === "number" ? data.remainingMs : 0;
    cache = { endsAt: Date.now() + ms, fetchedAt: Date.now() };
    notify();
  } catch {
    /* leave cache as-is; next mount retries */
  }
}

/** Push a known cooldown (ms remaining) into the shared state — call
 *  after a successful call (full cooldown) or a 429 (server value). */
export function setCalloutCooldown(remainingMs: number) {
  cache = {
    endsAt: Date.now() + Math.max(0, remainingMs),
    fetchedAt: Date.now(),
  };
  notify();
}

/** Subscribe to the shared cooldown; returns ms remaining (0 = ready),
 *  ticking once per second. */
export function useCalloutCooldownRemaining(): number {
  const [, force] = useState(0);

  useEffect(() => {
    const rerender = () => force((n) => (n + 1) % 1_000_000);
    subscribers.add(rerender);

    // Refresh if we have no value or it's stale, deduped across mounts.
    if (!cache || Date.now() - cache.fetchedAt > TTL_MS) {
      if (!inflight) {
        inflight = fetchRemaining().finally(() => {
          inflight = null;
        });
      }
    }

    const id = window.setInterval(rerender, 1000);
    return () => {
      subscribers.delete(rerender);
      window.clearInterval(id);
    };
  }, []);

  if (!cache) return 0;
  return Math.max(0, cache.endsAt - Date.now());
}
