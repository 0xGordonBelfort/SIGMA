"use client";

// Polls the unread-count endpoint and renders a small badge over a bell icon.
// Used by both the desktop sidebar item and the mobile bottom nav.
import { useEffect, useState } from "react";
import { DEMO_MODE } from "@/lib/demoMode";

// Demo mode keeps the historical "12" placeholder so the left-nav badge
// looks exactly as it always has during demos; with demo mode off the
// badge reflects only the real unread count (a true zero hides it).
const DEMO_UNREAD_FALLBACK = 12;

export function useUnreadNotifications(): number {
  const [count, setCount] = useState<number>(
    DEMO_MODE ? DEMO_UNREAD_FALLBACK : 0
  );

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
          setCount(
            data.count === 0 && DEMO_MODE ? DEMO_UNREAD_FALLBACK : data.count
          );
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
