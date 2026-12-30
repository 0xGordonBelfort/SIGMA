"use client";

// Polls the unread-count endpoint and renders a small badge over a bell icon.
// Used by both the desktop sidebar item and the mobile bottom nav.
import { useEffect, useState } from "react";
import { useDemoMode } from "@/components/beta/DemoModeContext";
import { demoUnreadNotificationCount } from "@/lib/demoNotifications";

// THE VIEWER'S DEMO SWITCH ONLY. The bell feed renders DB rows PLUS the
// fixture rows in src/lib/demoNotifications.ts, so the badge adds the
// fixtures' unread count to the API's — otherwise the nav says "0" while
// /notifications says "12 new". It is DERIVED from the same array the page
// renders (it used to be a hardcoded 12 that agreed with the old fixture
// list only by luck), so adding or reading a fixture row moves both
// together.
//
// Added per mount in useUnreadNotifications from useDemoMode() — the shared
// module state below holds the REAL API count only, because one module
// serves every viewer during SSR. 0 with the switch off: the badge is then
// the real unread count alone and a true zero hides it, exactly as in
// production.

// ── ONE poller, shared by every mount ───────────────────────────────
// AppShell mounts all THREE consumers of this hook at the same time —
// LeftSidebar, BottomMobileNav and MobileNavDrawer — and the
// desktop/mobile split is CSS-only (`hidden lg:flex` / `lg:hidden`), not
// conditional rendering. A per-mount setInterval therefore fired three
// identical requests every 30s for every authed client, on the app's
// steadiest polling endpoint. So the timer and the last value live at
// module scope (same shape as useTv2Tables' fetchShared): N subscribers
// share one request, a late joiner reads `latest` instead of fetching,
// and the interval only runs while something is actually mounted.
//
// ⚠️ Keep this hook the ONLY reader of the module state below — a
// second private setInterval anywhere re-introduces the fan-out.
const POLL_MS = 30_000;

let latest = 0;
let pollTimer: ReturnType<typeof setInterval> | null = null;
const subscribers = new Set<(count: number) => void>();

async function pollUnread(): Promise<void> {
  try {
    const res = await fetch("/api/notifications/unread-count", {
      cache: "no-store",
    });
    if (!res.ok) return;
    const data = await res.json();
    if (typeof data.count !== "number") return;
    latest = data.count;
    for (const notify of subscribers) notify(latest);
  } catch {
    /* swallow — next tick will retry */
  }
}

/** They have just been read (alerts/phone/AlertList): the bell says so now, not at its next tick. */
export const refreshUnread = (): void => void pollUnread();

function subscribeUnread(notify: (count: number) => void): () => void {
  subscribers.add(notify);
  // First subscriber starts the shared timer (and fetches immediately, so
  // the badge is right on first paint). Later ones already have `latest`.
  if (pollTimer === null) {
    void pollUnread();
    pollTimer = setInterval(() => void pollUnread(), POLL_MS);
  }
  return () => {
    subscribers.delete(notify);
    if (subscribers.size === 0 && pollTimer !== null) {
      clearInterval(pollTimer);
      pollTimer = null;
    }
  };
}

export function useUnreadNotifications(): number {
  const [count, setCount] = useState<number>(latest);
  const demo = useDemoMode();

  useEffect(() => subscribeUnread(setCount), []);

  return count + demoUnreadNotificationCount(demo);
}

/**
 * Tiny pill rendered absolutely on top of a parent element.
 *
 * NOTIFICATIONS ONLY. Every call site gates this on the nav item's
 * `showUnread` flag — BottomMobileNav.tsx (~163) and MobileNavDrawer.tsx
 * (~487) — and both feed it `useUnreadNotifications()` above. The DM /
 * messages badge does NOT come through here: it is the inline span in
 * LeftSidebar.tsx (~421). That span now carries the IDENTICAL treatment
 * (it was white until the founder asked for the two to match), so if a
 * messages surface ever wants this component it can use it as-is — but
 * check both places when either changes, because the agreement is by
 * duplication, not by a shared constant.
 *
 * Colours match that LeftSidebar notification arm exactly: green-400 fill,
 * BLACK text (green-on-green at 10px is unreadable; black on green-400
 * measures ~12:1) and the shared `.sigma-live-pulse-green` halo from
 * globals.css. As in the sidebar, that class ANIMATES box-shadow, so the
 * running halo supersedes the `shadow` utility below and the static drop
 * shadow returns under `prefers-reduced-motion: reduce` (where the class
 * sets `animation: none`). Both states are intentional.
 */
export function UnreadBadge({ count }: { count: number }) {
  if (count <= 0) return null;
  return (
    <span
      className="absolute -top-1 -right-1 min-w-[18px] h-[18px] px-1 rounded-full bg-green-400 text-black sigma-live-pulse-green text-[10px] font-extrabold inline-flex items-center justify-center tabular-nums shadow"
      aria-label={`${count} unread`}
    >
      {count > 99 ? "99+" : count}
    </span>
  );
}
