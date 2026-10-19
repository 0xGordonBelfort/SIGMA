"use client";

// liveSpacesFeed — ONE poller for GET /api/streams/live, shared by every
// surface that lists the app's live spaces: the dock's Live Spaces module,
// the header Live Spaces drawer (TopBarContext, mounted on every page) and
// the Terminal's header drawer (LaunchpadPageLayout).
//
// WHY A MODULE STORE. The header drawer used to list fixtures only, so a real
// space could never be reached from it. Feeding it real rows means reading
// this route on every page; giving each surface its own 20s interval would
// have tripled the route's LiveKit-backed fan-out for the same answer. One
// loop runs while at least one subscriber is mounted, and stops with the last.
//
// ONLY WHERE A LIST CAN BE SEEN. The header bar is mounted on every (app)
// page but shown only at lg (CSS `hidden lg:block`), so subscribing
// unconditionally made every phone poll this route every 20s for a drawer
// that can never open there — each poll a Supabase auth round-trip, a LIVE
// findMany and a reminder query. Callers pass `{ enabled }` (the header and
// the Terminal: lg viewports only); a disabled caller subscribes to nothing,
// still reads the last snapshot, and the loop stops once no enabled caller
// is left. The dock module keeps the default (it mounts only with the dock
// column, which is desktop-only already).
//
// QUIET POLLS. A poll whose rows match what the store already holds emits
// nothing, so a 20s tick over an unchanged list re-renders nobody (the shell
// and the whole Terminal layout read this store).
//
// WHAT THE ROUTE DECIDES. Demo rows are the server's call, per viewer: the
// route appends its fixture spaces only when the viewer's demo switch is on
// (and always after the real rows). Nothing here adds or filters fixtures —
// callers that mix in their OWN demo rooms filter by isDemoRoomId first.

import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { useDemoMode } from "@/components/beta/DemoModeContext";
import { isDemoRoomId } from "@/lib/streams/demoRoomIds";
import type { LiveSpaceCardData } from "@/components/feed/LiveSpacesGrid";
import type { LiveSpaceRoom } from "@/components/launchpad/liveSpaces";

const REFRESH_MS = 20_000;

export interface LiveSpacesFeedState {
  /** null until the first successful fetch (skeleton, not "nothing live"). */
  spaces: LiveSpaceCardData[] | null;
  /** The most recent fetch failed. Spaces from an earlier success are kept. */
  failed: boolean;
}

// SSR and the hydrating render read this, so server and client agree; the
// store's real value arrives on the first client render after hydration.
const SERVER_SNAPSHOT: LiveSpacesFeedState = { spaces: null, failed: false };

let state: LiveSpacesFeedState = SERVER_SNAPSHOT;
const listeners = new Set<() => void>();
let timer: number | null = null;
let inFlight = false;
// A forced load that arrived mid-fetch. That fetch may have read the rows
// before the change the caller is announcing (a space that just ended), so
// one more fetch runs after it instead of the request being dropped.
let again = false;
// The last successful payload, serialized: the unchanged-poll check.
let lastKey: string | null = null;

function emit(next: LiveSpacesFeedState) {
  // A new object on every change: useSyncExternalStore compares snapshots by
  // reference, so mutating `state` in place would never re-render anyone.
  state = next;
  listeners.forEach((fn) => fn());
}

async function load(initial = false): Promise<void> {
  if (inFlight) {
    if (initial) again = true;
    return;
  }
  // Hidden tab: skip interval ticks (the house poller rule); the
  // visibilitychange handler catches up on refocus. The first fetch goes
  // through regardless, so a tab opened in the background has data on arrival.
  if (!initial && typeof document !== "undefined" && document.hidden) return;
  inFlight = true;
  try {
    const res = await fetch("/api/streams/live", { cache: "no-store" });
    if (!res.ok) throw new Error("BAD_STATUS");
    const data = (await res.json()) as { streams?: LiveSpaceCardData[] };
    const spaces = Array.isArray(data.streams) ? data.streams : [];
    const key = JSON.stringify(spaces);
    // Same rows, no standing failure to clear: nothing to announce.
    if (key === lastKey && !state.failed && state.spaces !== null) return;
    lastKey = key;
    emit({ spaces, failed: false });
  } catch {
    // Already failed: the Retry that failed again changes nothing on screen.
    if (!state.failed) emit({ spaces: state.spaces, failed: true });
  } finally {
    inFlight = false;
    if (again) {
      again = false;
      void load(true);
    }
  }
}

function onVisible() {
  if (!document.hidden) void load();
}

function subscribe(fn: () => void): () => void {
  listeners.add(fn);
  if (listeners.size === 1 && timer === null) {
    timer = window.setInterval(() => void load(), REFRESH_MS);
    document.addEventListener("visibilitychange", onVisible);
    void load(true);
  }
  return () => {
    listeners.delete(fn);
    if (listeners.size === 0 && timer !== null) {
      window.clearInterval(timer);
      timer = null;
      document.removeEventListener("visibilitychange", onVisible);
    }
  };
}

// A disabled caller's subscription: no listener, no loop. Module-level (like
// `subscribe`), so React re-subscribes only when `enabled` actually flips.
const noopSubscribe = () => () => {};
const getSnapshot = () => state;
const getServerSnapshot = () => SERVER_SNAPSHOT;
const reload = () => void load(true);

/** Fetch the live list now, outside any component — the live-room
 *  controller calls it the moment a space ends, so the dock and both drawers
 *  drop it at once instead of up to one poll (20 s) later. A stale "LIVE"
 *  card is exactly how an ended space got reopened and "ended" again. */
export function reloadLiveSpaces(): void {
  reload();
}

/** The live spaces the app can open right now, real rows first (the route's
 *  order). `reload` forces a fetch now (the Retry button).
 *
 *  `enabled` (default true): false subscribes to nothing — no fetch, no
 *  interval on this caller's account — while still returning the store's
 *  last snapshot, so a list that turns back on shows the previous rows at
 *  once and the first subscriber's immediate fetch refreshes them. */
export function useLiveSpacesFeed(opts?: { enabled?: boolean }): LiveSpacesFeedState & {
  reload: () => void;
} {
  const enabled = opts?.enabled ?? true;
  const s = useSyncExternalStore(
    enabled ? subscribe : noopSubscribe,
    getSnapshot,
    getServerSnapshot
  );
  // The server decides demo rows per request from the COOKIE, but this tab
  // may still be showing the value it first rendered with: a flip in another
  // tab waits for an open room to close before reloading here. Until then
  // the rows follow this tab's switch, so a tab that reads OFF never lists
  // demo spaces (which its room controller would refuse to open anyway).
  const demo = useDemoMode();
  const spaces = useMemo(
    () => (demo || !s.spaces ? s.spaces : s.spaces.filter((x) => !isDemoRoomId(x.id))),
    [demo, s.spaces]
  );
  return { spaces, failed: s.failed, reload };
}

/** True at Tailwind's `lg` (min-width: 1024px) — the only viewports where
 *  the header bar, and so the header and Terminal Live Spaces drawers, are
 *  shown (`hidden lg:block`). The callers' `enabled` gate. Starts false so
 *  SSR and the hydrating render agree (and a phone never fetches at all);
 *  the real value lands in the first effect. Same matchMedia pattern as
 *  AudioSpaceLayout's local hook. */
export function useLgViewport(): boolean {
  const [isLg, setIsLg] = useState(false);
  useEffect(() => {
    if (typeof window === "undefined" || !window.matchMedia) return;
    const mql = window.matchMedia("(min-width: 1024px)");
    setIsLg(mql.matches);
    const onChange = (e: MediaQueryListEvent) => setIsLg(e.matches);
    mql.addEventListener("change", onChange);
    return () => mql.removeEventListener("change", onChange);
  }, []);
  return isLg;
}

/** Adapt a route row into the drawers' LiveSpaceRoom. A REAL row: streamId is
 *  the real id (the join target), the title is the stream's own, and
 *  hostUserId carries the host's account so a creator opening their own space
 *  from a drawer gets host chrome rather than joining it as audience. */
export function liveSpaceCardToRoom(s: LiveSpaceCardData): LiveSpaceRoom {
  return {
    streamId: s.id,
    handle: s.creator.username,
    displayName: s.creator.displayName,
    avatarUrl: s.creator.avatarUrl,
    hostUserId: s.creator.id,
    listeners: s.listenerEstimate ?? 0,
    isCreator: false,
    title: s.title,
    ticker: null,
  };
}
