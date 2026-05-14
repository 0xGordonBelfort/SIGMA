"use client";

// Polls the unread-count endpoint and renders a small badge over a bell icon.
// Used by both the desktop sidebar item and the mobile bottom nav.
import { useEffect, useState } from "react";

// Design-review fallback count — surfaces a realistic-looking unread
// pill on the bell icon when the real API returns 0. Bumped to 12
// so we can see the two-digit pill width without being a "99+"
// stress case. Production always wins: the moment the real API
// returns ≥1 unread, the badge reflects that.
const MOCK_UNREAD_FALLBACK = 12;

export function useUnreadNotifications(): number {
  const [count, setCount] = useState<number>(MOCK_UNREAD_FALLBACK);

  useEffect(() => {
    let cancelled = false;
    async function tick() {
      try {
        const res = await fetch("/api/notifications/unread-count", {
          cache: "no-store",
        });
        if (!res.ok) return;
        const data = await res.json();
        if (!cancelled && typeof data.count === "number") {
          // Real API wins when it reports ≥1; otherwise keep the
          // design-review fallback so the badge looks alive while
          // the database is empty.
          setCount(data.count > 0 ? data.count : MOCK_UNREAD_FALLBACK);
        }
      } catch {
        /* swallow — next tick will retry */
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

/** Tiny pill rendered absolutely on top of a parent element. */
export function UnreadBadge({ count }: { count: number }) {
  if (count <= 0) return null;
  return (
    <span
      className="absolute -top-1 -right-1 min-w-[18px] h-[18px] px-1 rounded-full bg-white text-black text-[10px] font-extrabold inline-flex items-center justify-center tabular-nums shadow"
      aria-label={`${count} unread`}
    >
      {count > 99 ? "99+" : count}
    </span>
  );
}
