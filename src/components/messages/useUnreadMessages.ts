"use client";

// Polls the DM unread-count endpoint (30s), for the Messages nav badge —
// mirrors useUnreadNotifications. The count also updates on the 30s tick after
// a new DM arrives (the inbox itself updates instantly via realtime).
import { useEffect, useState } from "react";
import { demoUnreadConversationCount } from "@/lib/demoMessages";

// DEMO_MODE-ONLY: the fixture inbox (src/lib/demoMessages.ts) contributes
// threads the API can't know about, so the badge adds its unread count to
// the real one. THE TWO MUST AGREE: this is the same predicate the inbox
// list uses to draw its green dots, off the same fixtures. With the flag
// off the helper returns 0 and the badge is the API count alone — a true
// zero still hides it.
const DEMO_UNREAD = demoUnreadConversationCount();

export function useUnreadMessages(): number {
  // Seeded so the badge is correct on first paint (and stays correct if the
  // endpoint 401s or never answers).
  const [count, setCount] = useState(DEMO_UNREAD);

  useEffect(() => {
    let cancelled = false;
    async function tick() {
      try {
        const res = await fetch("/api/conversations/unread-count", {
          cache: "no-store",
        });
        if (!res.ok) return;
        const data = await res.json();
        if (!cancelled && typeof data.count === "number")
          setCount(data.count + DEMO_UNREAD);
      } catch {
        /* swallow — next tick retries */
      }
    }
    tick();
    const id = setInterval(tick, 30_000);
    return () => {
      cancelled = true;
      clearInterval(id);
    };
  }, []);

  return count;
}
