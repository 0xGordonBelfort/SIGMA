"use client";

// Polls the DM unread-count endpoint (30s), for the Messages nav badge —
// mirrors useUnreadNotifications. The count also updates on the 30s tick after
// a new DM arrives (the inbox itself updates instantly via realtime).
import { useEffect, useMemo, useState } from "react";
import { useDemoMode } from "@/components/beta/DemoModeContext";
import {
  demoConversations,
  isDemoConversationId,
} from "@/lib/demoMessages";

// THE VIEWER'S DEMO SWITCH ONLY: the fixture inbox (src/lib/demoMessages.ts)
// contributes threads the API can't know about, so the badge adds its unread
// count to the real one. THE TWO MUST AGREE: this is the same predicate the
// inbox list uses to draw its green dots, off the same fixtures — it reads
// the very rows ConversationList renders, so it cannot drift from them. The
// ids are derived inside useUnreadMessages from useDemoMode(), never at
// module scope (one module serves every viewer during SSR). With the switch
// off the list is empty and the badge is the API count alone — a true zero
// still hides it.

/* ── Fixture read-state ("seen") store ─────────────────────────────────
 *
 * A fixture thread has no ConversationParticipant row, so opening it
 * advances no server-side lastReadAt and NOTHING could ever mark it read:
 * a tester read every DM and the green nav badge still said 4, on every
 * page of the app, forever. This is that missing read state.
 *
 * Session-scoped on purpose: a fresh tab restores the demo's unread inbox
 * for the next run-through, which is what the fixtures exist for.
 *
 * FIXTURE IDS ONLY. A real conversation's unread flag is owned by the
 * server (the thread page advances lastReadAt) and must keep coming back
 * unread when a NEW message lands, so real ids are never stored here —
 * ConversationList clears those optimistically instead.
 *
 * ONE STORE, TWO SURFACES: the badge below subtracts it and the inbox's
 * own green dots hide on it, so the two can never disagree — the same
 * contract the comment above states for the counts.
 */
const SEEN_KEY = "sigma:dm-seen";
const EMPTY_SEEN: ReadonlySet<string> = new Set<string>();

let seen: Set<string> | null = null;
const seenSubscribers = new Set<() => void>();

function loadSeen(): Set<string> {
  if (seen) return seen;
  if (typeof window === "undefined") return new Set<string>();
  try {
    const raw = window.sessionStorage.getItem(SEEN_KEY);
    const parsed = raw ? (JSON.parse(raw) as unknown) : null;
    seen = new Set<string>(Array.isArray(parsed) ? (parsed as string[]) : []);
  } catch {
    seen = new Set<string>();
  }
  return seen;
}

/** Record that the viewer opened — and therefore read — a FIXTURE thread.
 *  A no-op for every real conversation id (and with the demo switch off). */
export function markDemoConversationSeen(
  id: string | null | undefined,
  demo: boolean
): void {
  if (!id || !isDemoConversationId(id, demo)) return;
  const set = loadSeen();
  if (set.has(id)) return;
  set.add(id);
  try {
    window.sessionStorage.setItem(SEEN_KEY, JSON.stringify([...set]));
  } catch {
    /* private mode — the in-memory set still holds for this page */
  }
  for (const notify of seenSubscribers) notify();
}

/** The fixture threads read in this session. EMPTY on the server and on the
 *  first client render (storage is read in an effect) so hydration matches. */
export function useSeenDemoConversations(): ReadonlySet<string> {
  const [ids, setIds] = useState<ReadonlySet<string>>(EMPTY_SEEN);
  useEffect(() => {
    const sync = () => setIds(new Set(loadSeen()));
    sync();
    seenSubscribers.add(sync);
    return () => {
      seenSubscribers.delete(sync);
    };
  }, []);
  return ids;
}

export function useUnreadMessages(): number {
  // The API count alone. Kept separate from the fixture contribution so a
  // fixture being read can't be undone by the next poll.
  const [apiCount, setApiCount] = useState(0);
  const seenIds = useSeenDemoConversations();
  const demo = useDemoMode();
  const demoUnreadIds = useMemo(
    () =>
      demoConversations(demo)
        .filter((c) => c.unread)
        .map((c) => c.id),
    [demo]
  );

  useEffect(() => {
    let cancelled = false;
    async function tick() {
      try {
        const res = await fetch("/api/conversations/unread-count", {
          cache: "no-store",
        });
        if (!res.ok) return;
        const data = await res.json();
        if (!cancelled && typeof data.count === "number") setApiCount(data.count);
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

  // Seeded so the badge is correct on first paint (and stays correct if the
  // endpoint 401s or never answers).
  return apiCount + demoUnreadIds.filter((id) => !seenIds.has(id)).length;
}
