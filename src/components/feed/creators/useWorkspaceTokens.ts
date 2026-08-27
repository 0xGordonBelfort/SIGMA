"use client";

// useWorkspaceTokens — ONE fetch + ONE poller shared by every panel in the
// center dock, no matter how many panels are showing a token list.
//
// This is the whole reason the store is module-scoped rather than a hook
// with its own useState/useEffect: the workspace can put up to four panels
// on screen, and a naive per-panel fetch would quadruple the load on
// /api/launchpad/newest for data that is identical in every panel. The
// UnreadBadge poller uses the same shape (module state + subscriber set +
// refcount), so this is the house pattern, not a new one.
//
// DATA: GET /api/launchpad/newest — real TokenLaunch rows, createdAt desc,
// with the real creatorUsername / creatorAvatarUrl / creatorLive / bondPct
// columns that route adds. Same source the Creators tab already used, so
// the click path into the right-side dock is unchanged.

import { useEffect, useState } from "react";
import { DEMO_MODE } from "@/lib/demoMode";
import { liveFairLaunches } from "@/components/launchpad/fakeLaunches";
import type { FakeSigmaLaunch } from "@/components/launchpad/fakeLaunches";

export type WorkspaceLaunch = FakeSigmaLaunch & {
  creatorUsername?: string | null;
  creatorAvatarUrl?: string | null;
  creatorLive?: boolean;
  bondPct?: number | null;
  features?: {
    goldenHour: boolean;
    bigRed: boolean;
    tokenizedAgent: boolean;
    cashback: boolean;
    pairUsdc: boolean;
  };
};

export type TokensSnapshot = {
  rows: WorkspaceLaunch[];
  /** true until the first response lands (success OR failure). */
  loading: boolean;
  /** The last attempt failed. Rows may still be populated from before. */
  failed: boolean;
  /** A response has landed at least once — distinguishes "empty" from "not
   *  asked yet", which is what the honest empty state hangs off. */
  loaded: boolean;
};

const LIMIT = 60;
const POLL_MS = 30_000;

let snapshot: TokensSnapshot = {
  rows: [],
  loading: true,
  failed: false,
  loaded: false,
};

const subscribers = new Set<(s: TokensSnapshot) => void>();
let timer: number | null = null;
let inFlight = false;

function emit(next: Partial<TokensSnapshot>) {
  snapshot = { ...snapshot, ...next };
  subscribers.forEach((fn) => fn(snapshot));
}

/** DEMO_MODE-gated fixtures, matching the Creators tab's existing rule:
 *  with the flag off, an empty table renders the honest empty state rather
 *  than invented tokens. */
function demoRows(): WorkspaceLaunch[] {
  if (!DEMO_MODE) return [];
  return liveFairLaunches()
    .slice()
    .sort(
      (a, b) =>
        new Date(b.launchedAt).getTime() - new Date(a.launchedAt).getTime()
    )
    .slice(0, LIMIT);
}

async function load() {
  if (inFlight) return;
  inFlight = true;
  emit({ loading: true });
  try {
    const res = await fetch(`/api/launchpad/newest?limit=${LIMIT}`, {
      cache: "no-store",
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = (await res.json()) as {
      launches?: WorkspaceLaunch[];
      error?: string;
    };
    // The route degrades to 200 + { error } rather than 500ing the feed.
    // That is a LOAD FAILURE, not "no launches exist" — conflating them
    // would print an honest-looking empty state over a broken backend.
    if (data.error) throw new Error(data.error);
    const next = Array.isArray(data.launches) ? data.launches : [];
    emit({
      rows: next.length === 0 ? demoRows() : next,
      failed: false,
      loaded: true,
      loading: false,
    });
  } catch (err) {
    console.error("[creators workspace] token load failed:", err);
    // A failed POLL must never blank a populated list.
    emit({ failed: true, loading: false });
  } finally {
    inFlight = false;
  }
}

function onVisible() {
  if (!document.hidden) void load();
}

function start() {
  if (timer !== null) return;
  void load();
  timer = window.setInterval(() => {
    // A hidden tab shouldn't hammer the route; the visibilitychange
    // listener refetches the moment it comes back.
    if (document.hidden) return;
    void load();
  }, POLL_MS);
  document.addEventListener("visibilitychange", onVisible);
}

function stop() {
  if (timer === null) return;
  window.clearInterval(timer);
  timer = null;
  document.removeEventListener("visibilitychange", onVisible);
}

/** Subscribe to the shared token snapshot. The poller runs only while at
 *  least one panel is mounted. */
export function useWorkspaceTokens(): TokensSnapshot & { reload: () => void } {
  const [state, setState] = useState<TokensSnapshot>(snapshot);

  useEffect(() => {
    subscribers.add(setState);
    setState(snapshot);
    start();
    return () => {
      subscribers.delete(setState);
      if (subscribers.size === 0) stop();
    };
  }, []);

  return { ...state, reload: () => void load() };
}
