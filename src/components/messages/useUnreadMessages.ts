"use client";

// Polls the DM unread-count endpoint (30s), for the Messages nav badge —
// mirrors useUnreadNotifications. The count also updates on the 30s tick after
// a new DM arrives (the inbox itself updates instantly via realtime).
import { useEffect, useState } from "react";

export function useUnreadMessages(): number {
  const [count, setCount] = useState(0);

  useEffect(() => {
    let cancelled = false;
    async function tick() {
      try {
        const res = await fetch("/api/conversations/unread-count", {
          cache: "no-store",
        });
        if (!res.ok) return;
        const data = await res.json();
        if (!cancelled && typeof data.count === "number") setCount(data.count);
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
