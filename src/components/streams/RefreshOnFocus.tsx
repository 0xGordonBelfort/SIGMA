"use client";

// Re-fetch the /streams server data when the tab/window regains focus, so a
// stream whose hlsUrl is published while this page is already open (e.g. running
// `npm run publish-hls` locally, or the LiveKit egress webhook firing) starts
// playing its live video without a manual refresh.
//
// /streams is a force-dynamic server snapshot with no live polling, so once
// rendered it won't pick up a freshly-published hlsUrl on its own. router.refresh()
// re-runs the server data (getLivePageData) and reconciles in place — client
// state (hero index, hover, scroll) is preserved, no full remount. Throttled so a
// quick tab in/out doesn't double-fetch, and gated on document visibility so a
// background tab never refreshes.
import { useEffect, useRef } from "react";
import { useRouter } from "next/navigation";

export function RefreshOnFocus({ minIntervalMs = 3000 }: { minIntervalMs?: number }) {
  const router = useRouter();
  const lastRef = useRef(0);

  useEffect(() => {
    const refresh = () => {
      if (document.visibilityState !== "visible") return;
      const now = Date.now();
      if (now - lastRef.current < minIntervalMs) return;
      lastRef.current = now;
      router.refresh();
    };
    // visibilitychange covers tab switches; focus covers app/window switches
    // where the tab stayed visible. Both are throttled together above.
    document.addEventListener("visibilitychange", refresh);
    window.addEventListener("focus", refresh);
    return () => {
      document.removeEventListener("visibilitychange", refresh);
      window.removeEventListener("focus", refresh);
    };
  }, [router, minIntervalMs]);

  return null;
}
