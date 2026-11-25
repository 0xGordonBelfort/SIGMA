"use client";

// The DEX Creators tab's communities hub, on the CLIENT (2026-11-24).
//
// WHY. The tab used to get its directory only inside the /launchpad page
// payload: a click on Creators ran router.replace onto the force-dynamic page,
// and the hub painted only once the server had re-run every read the page
// makes. It was the one tab that could not paint until that round trip landed
// (docs/creators-tab-load-2026-11-24.md, cause 1). Now the hub has its own
// route (GET /api/communities/hub), and this module keeps the LAST ANSWER for
// the page's lifetime:
//   • warmed once on idle after /launchpad loads (once the tab is in view),
//     so a first click on Creators paints at once;
//   • painted the moment the tab is chosen, while a fresh read refreshes it
//     (the trade the in-state copy already made on return visits);
//   • seeded by the page's own copy whenever a ?tab=creator payload carries
//     one (a load, a reload, an arrival from another route), so those paint
//     the hub with the first payload, as before.
//
// A KEPT COPY NEVER STANDS IN FOR A FAILED READ (the rule PR 104 set for the
// trending carousel's bridge). The copy is shown only until the next read
// answers; when that read fails, the tab says "couldn't load" — what the
// page's { ok: false } said before — instead of showing an old directory as
// current. And a failed answer is not shown while a new read is in flight:
// the tab shows its skeleton, as on a first visit.
//
// KEYED BY THE VIEWER'S DEMO SWITCH (pinned for the page, DemoModeContext),
// so a stand-in directory can never paint for a switch-off page. The route is
// told the page's switch and can only narrow it (see its header).
//
// Module scope: one copy per browser tab, kept across soft navigations; a
// hard load starts empty. The server never writes it — SSR reads nothing
// from here (getServerSnapshot is null) and renders the page's own copy — so
// one viewer's answer can never reach another's render.

import { useEffect, useLayoutEffect, useSyncExternalStore } from "react";
import type { CreatorsHub } from "@/lib/communities/creatorsHub";

type Key = "demo" | "live";
const keyOf = (demo: boolean): Key => (demo ? "demo" : "live");

/** The last answer per switch: a directory, or a failed read ({ ok: false }). */
const answers = new Map<Key, { hub: CreatorsHub; at: number }>();
/** The read in flight per switch; every caller shares it. */
const inflight = new Map<Key, Promise<void>>();
/** Page copies already taken, by identity. Back/Forward restores a history
 *  entry's cached payload, and with it the SAME hub object that entry first
 *  carried — an old copy that must not overwrite a newer answer. */
const takenSeeds = new WeakSet<CreatorsHub>();
/** Switches whose idle warm-up has run on this page. */
const warmed = new Set<Key>();
const listeners = new Set<() => void>();

function emit() {
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function take(key: Key, hub: CreatorsHub) {
  answers.set(key, { hub, at: Date.now() });
  emit();
}

/** The route's body ({ hub }), or a failed read for anything else. */
function hubFrom(body: unknown): CreatorsHub {
  const hub = (body as { hub?: CreatorsHub } | null)?.hub;
  return hub?.ok === true && Array.isArray(hub.communities) ? hub : { ok: false };
}

/** A read that answered this recently is the entry's read already: the page
 *  payload that moved the tab to Creators carried a copy, or the warm-up
 *  landed a moment before the click. Dedupe, not a freshness window. */
const JUST_READ_MS = 1_500;

/** The warm-up waits this long before looking for an idle moment, so the
 *  page's own first reads (the DEX board, market tokens, live rooms) go
 *  first: production's pool runs one statement at a time (cause 4 of the
 *  investigation), and a warm-up racing them would delay what is on screen. */
const WARM_DELAY_MS = 2_000;

/** Read the hub now (shared with any read already in flight). */
export function refreshCreatorsHub(demo: boolean): Promise<void> {
  const key = keyOf(demo);
  const pending = inflight.get(key);
  if (pending) return pending;
  if (answers.get(key)?.hub.ok === false) {
    answers.delete(key);
    emit();
  }
  const read = fetch(`/api/communities/hub?demo=${demo ? 1 : 0}`, {
    cache: "no-store",
  })
    .then(async (res) => take(key, hubFrom(await res.json().catch(() => null))))
    .catch(() => take(key, { ok: false }))
    .finally(() => {
      inflight.delete(key);
    });
  inflight.set(key, read);
  return read;
}

/** `run` on the first idle moment after WARM_DELAY_MS, and only once the tab
 *  is in view (a page opened in a background tab reads nothing until it is
 *  looked at); returns a cancel. */
function afterIdle(run: () => void): () => void {
  let idle: number | undefined;
  const whenVisible = () => {
    if (document.visibilityState === "visible") {
      document.removeEventListener("visibilitychange", whenVisible);
      run();
    }
  };
  const timer = window.setTimeout(() => {
    const go = () => {
      document.addEventListener("visibilitychange", whenVisible);
      whenVisible();
    };
    if (typeof window.requestIdleCallback === "function") {
      idle = window.requestIdleCallback(go, { timeout: 3_000 });
    } else {
      go();
    }
  }, WARM_DELAY_MS);
  return () => {
    window.clearTimeout(timer);
    if (idle !== undefined) window.cancelIdleCallback?.(idle);
    document.removeEventListener("visibilitychange", whenVisible);
  };
}

/**
 * The hub the Creators tab renders: the page's own copy until this module has
 * taken it, then the last answer for the viewer's switch. null until there is
 * one (the tab's skeleton); { ok: false } when the latest read failed.
 *
 * @param seed   the page payload's copy (only a ?tab=creator payload has one)
 * @param active the Creators tab is the one showing
 * @param onWarm also run by the idle warm-up — the hub's code chunk, so a
 *               first click with a warm copy does not wait on its JS either
 * @param live   false for a review mount's fixture: `seed` is rendered as
 *               is, and the store and the route are never touched
 */
export function useCreatorsHub({
  demo,
  seed,
  active,
  onWarm,
  live = true,
}: {
  demo: boolean;
  seed: CreatorsHub | null;
  active: boolean;
  onWarm?: () => unknown;
  live?: boolean;
}): CreatorsHub | null {
  const key = keyOf(demo);
  const stored = useSyncExternalStore(
    subscribe,
    () => answers.get(key)?.hub ?? null,
    () => null
  );

  // The page's copy is the newest read there is when its payload lands. Taken
  // before paint, so the store and the render never disagree for a frame.
  useLayoutEffect(() => {
    if (!live || !seed || takenSeeds.has(seed)) return;
    takenSeeds.add(seed);
    take(key, seed);
  }, [live, seed, key]);

  // Showing the tab refreshes the copy it painted: on every click onto it,
  // and on a mount onto it that brought no copy of its own.
  useEffect(() => {
    if (!live || !active) return;
    const last = answers.get(key);
    if (inflight.has(key) || (last && Date.now() - last.at < JUST_READ_MS)) return;
    void refreshCreatorsHub(demo);
  }, [live, active, key, demo]);

  // Warm once per page, on idle, unless a copy is already here or coming.
  useEffect(() => {
    if (!live || warmed.has(key) || answers.has(key) || inflight.has(key)) return;
    return afterIdle(() => {
      warmed.add(key);
      void onWarm?.();
      if (!answers.has(key) && !inflight.has(key)) void refreshCreatorsHub(demo);
    });
    // onWarm is read when the warm-up fires; a new function identity must
    // not reschedule it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [live, key, demo]);

  if (!live) return seed;
  // Before the layout effect has taken it (the server render, hydration, the
  // render that brings a payload), the page's copy is what shows.
  return seed && !takenSeeds.has(seed) ? seed : stored;
}
