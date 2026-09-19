"use client";

// WARMABLE LAZY MOUNTS — code-splitting for click-to-open surfaces, without
// the beat of empty frame that plain next/dynamic gives them.
//
// ─── WHY THIS EXISTS ────────────────────────────────────────────────────
// Splitting the dock takeovers out of the app-wide bundle is right: every
// page was parsing the Go Live composer, the Max console and the Badges
// storefront to render surfaces that only exist after a click. But doing it
// with next/dynamic regressed the click itself, and MEASURABLY so:
//
//   click → skeleton   ~26ms        (fine)
//   skeleton → content ~330ms       (visible tab, both dev servers)
//
// The 330ms is NOT the download. Warming the chunk on hover, waiting, and
// confirming zero network at click time still produced ~330ms. In a hidden
// tab the same gap lands on 1006ms — one throttled-timer tick — which is
// what gives the mechanism away: dynamic() is React.lazy + Suspense, and the
// swap from `loading` to the real component costs a scheduler round trip
// whether or not the module is already in memory. A static import has no
// such gap (measured control: LiveSpacesDrawer, still static, 18ms cold).
//
// So prefetching cannot fix it. Only rendering the already-resolved module
// can.
//
// ─── WHAT THIS DOES ─────────────────────────────────────────────────────
// The module handle is cached at module scope and READ DURING RENDER. Once
// warm() has resolved, the component returns the real thing on its FIRST
// render — the same commit as the click. No fallback, no Suspense, no hop.
//
// Cold, it behaves exactly like dynamic(): fallback now, swap when the
// import lands. So the unwarmed path is never worse than what it replaces —
// it is the warmed path that gets its ~330ms back.
//
// The bundle win is untouched. The import is still dynamic, so the chunk
// stays out of the app-wide bundle; it just arrives during idle (see
// useIdleWarm) or on hover instead of at click time.

import {
  useEffect,
  useState,
  type ComponentType,
  type ReactElement,
} from "react";

export interface Warmable<P> {
  /** Mount this. Renders synchronously once warm. */
  Component: ComponentType<P>;
  /** Fetch + evaluate the chunk. Idempotent — safe on every hover/idle tick.
   *
   *  Returns a promise that RESOLVES when the chunk is resolved and also
   *  resolves (never rejects) when it fails, so a caller can sequence work
   *  behind it without having to handle a rejection. Callers that just want
   *  the fetch started can keep ignoring the return value — every existing
   *  one does, and `() => Promise<void>` is assignable to `() => void`. */
  warm: () => Promise<void>;
  /** True once the next render would be synchronous. Exposed for measurement. */
  isWarm: () => boolean;
}

/** Every warm that is still in flight, app-wide.
 *
 *  The idle queue below needs to know when a warm has LANDED, but half of
 *  its entries are `preloadX` helpers in files that just call `warm()` and
 *  return void (LeftSidebar's Max pair, BadgesDockView, the leaderboard).
 *  Rather than change every one of those signatures, each warm registers
 *  itself here and the queue waits on the registry — which works no matter
 *  what the entry function returns. */
const inFlightWarms = new Set<Promise<unknown>>();

/** Resolves once every warm started so far has settled. Empty registry ⇒
 *  resolves on the next microtask, so this is safe to await unconditionally. */
export function warmsSettled(): Promise<void> {
  return Promise.allSettled([...inFlightWarms]).then(() => undefined);
}

/**
 * Build a warmable lazy mount.
 *
 * @param load  The dynamic import. Use the SAME specifier everywhere that
 *              warms this surface, so every caller fills one chunk.
 * @param pick  Pulls the component out of the module namespace.
 * @param Fallback  Shown only while COLD. Shape it like the surface so the
 *              dock column does not collapse and re-expand.
 */
export function warmableLazy<M, P extends object>(
  load: () => Promise<M>,
  pick: (m: M) => ComponentType<P>,
  Fallback: ComponentType = () => null
): Warmable<P> {
  let resolved: ComponentType<P> | null = null;
  let inflight: Promise<ComponentType<P>> | null = null;

  const warm = (): Promise<ComponentType<P>> => {
    if (resolved) return Promise.resolve(resolved);
    if (!inflight) {
      const started = load().then((m) => {
        resolved = pick(m);
        return resolved;
      });
      inflight = started;
      // A failed chunk must not poison the cache forever — drop the promise
      // so a later hover or click can retry. The rejection is re-thrown for
      // whoever awaited this call; the `.catch` below only clears state.
      void inflight.catch(() => {
        inflight = null;
      });
      // Registered so the idle queue can wait for this chunk even when the
      // caller that started it threw the promise away (see inFlightWarms).
      inFlightWarms.add(started);
      const drop = () => {
        inFlightWarms.delete(started);
      };
      started.then(drop, drop);
    }
    return inflight;
  };

  function WarmableMount(props: P): ReactElement {
    // Deliberately read module scope during render. `resolved` only ever goes
    // null → set, and the effect below re-renders whoever mounted cold, so
    // this cannot leave a subscriber stale.
    const [, bump] = useState(0);
    const [failure, setFailure] = useState<unknown>(null);

    useEffect(() => {
      if (resolved) return;
      let alive = true;
      void warm().then(
        () => {
          if (alive) bump((n) => n + 1);
        },
        (err: unknown) => {
          if (alive) setFailure(err);
        }
      );
      return () => {
        alive = false;
      };
    }, []);

    // Re-thrown during RENDER so the nearest error boundary can catch it —
    // a rejection inside the effect above would otherwise be swallowed and
    // leave the fallback on screen forever. The takeover boundaries turn
    // this into a real "could not load" panel with an escape hatch.
    if (failure) throw failure;

    if (resolved) {
      const Real = resolved;
      return <Real {...props} />;
    }
    return <Fallback />;
  }

  return {
    Component: WarmableMount as ComponentType<P>,
    // Always-resolving, so `await warm()` is safe and an ignored return value
    // can never surface as an unhandled rejection.
    warm: () =>
      warm().then(
        () => undefined,
        () => undefined
      ),
    isWarm: () => resolved !== null,
  };
}

/**
 * Warm a set of chunks once the browser is idle after page load.
 *
 * This is what makes the synchronous path the COMMON path: by the time a
 * user reaches for anything, the module is already resolved, so the click
 * renders in one commit. The initial bundle stays small — these chunks are
 * still off the critical path, they just stream in behind it instead of
 * waiting for a hover that may never come (touch has no hover at all).
 *
 * `timeout` guarantees the warm runs even on a page that never goes idle.
 *
 * ─── TWO WAVES, NOT ONE BURST (and why) ──────────────────────────────────
 * This used to fire every entry in a single `for` loop, which meant the
 * shell asked for EIGHT chunks in the same tick. MEASURED on
 * /preview?view=foryou at 1680×1000 (dev :3060, warm server), from the
 * navigation's own resource timeline:
 *
 *   idle callback fires            3298ms   (the 3s timeout — this page is
 *                                            never idle before then)
 *   … all eight requested at       3298ms
 *   GoLiveDockView (238 KB) lands  4339ms   → 1041ms in flight
 *   DockStation (2148 KB) lands    6312ms
 *   CreatePost+cuecards (2060 KB)  6322ms
 *
 * The Go Live composer is 238 KB and shares that window with two chunks a
 * megabyte apiece. It is not the download that is slow, it is the company
 * it keeps: the same chunk fetched alone takes 176–200ms.
 *
 * That 1041ms is exactly the lag the founder feels, because it lands on the
 * CLICK: warmableLazy renders the resolved module synchronously, but only
 * once it IS resolved. A click before 4339ms gets DockChunkSkeleton and
 * waits out the remainder of the fetch.
 *
 * So the first entry now goes ALONE, and the rest follow together once it
 * has settled. `warms[0]` is a priority slot: put the surface most likely
 * to be clicked there. Total bytes are unchanged and nothing new lands on
 * the critical path — this only decides who goes first.
 *
 * The tail is NOT serialized one-by-one. Full serialization would have
 * pushed the last chunk from 4846ms out past 7s to buy the head another
 * ~50ms; two waves gives the head its clean window and costs the tail only
 * the head's own flight time.
 */
export function useIdleWarm(warms: Array<() => unknown>): void {
  useEffect(() => {
    let cancelled = false;
    let idleId: number | null = null;
    let timerId: number | null = null;
    let watchdogId: number | null = null;

    const schedule = (run: () => void, timeout: number) => {
      const ric = window.requestIdleCallback;
      if (typeof ric === "function") {
        idleId = ric(run, { timeout });
        return;
      }
      // Safari < 16.4 has no requestIdleCallback.
      timerId = window.setTimeout(run, Math.min(timeout, 1_500));
    };

    const runTail = () => {
      if (cancelled) return;
      for (const w of warms.slice(1)) w();
    };

    const runHead = () => {
      if (cancelled) return;
      const [head] = warms;
      if (!head) return;
      head();
      // The tail waits on the REGISTRY rather than on `head()`'s return
      // value, because several callers (LeftSidebar's Max pair, the badges
      // storefront, the leaderboard) are void-returning `preloadX` helpers
      // in files this one does not own. A watchdog releases the tail anyway
      // if the head's chunk stalls — one bad request must never strand the
      // other five surfaces cold.
      watchdogId = window.setTimeout(runTail, 4_000);
      void warmsSettled().then(() => {
        if (watchdogId !== null) window.clearTimeout(watchdogId);
        watchdogId = null;
        // Back onto an idle tick: the head's chunk has just been evaluated,
        // so this is the worst possible moment to start five more. SHORT
        // timeout, though — the tail already waited out the head's flight,
        // and this is the only delay the two-wave split charges it. At 1s a
        // busy page pushed the tail's last chunk from 4846ms to 12463ms
        // (measured); at 300ms the tail lands within ~0.3s of where the old
        // single burst put it, and often earlier, because it no longer
        // shares the wire with the head.
        schedule(runTail, 300);
      });
    };

    schedule(runHead, 3_000);
    return () => {
      cancelled = true;
      if (idleId !== null) window.cancelIdleCallback?.(idleId);
      if (timerId !== null) window.clearTimeout(timerId);
      if (watchdogId !== null) window.clearTimeout(watchdogId);
    };
    // `warms` holds module-scope functions whose identity never matters —
    // warming is idempotent, and re-running this on every render would be
    // pure waste.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
}

/**
 * Warm one surface on the viewer's FIRST input of any kind — the earliest
 * honest signal that a human is at the keyboard and about to reach for
 * something.
 *
 * WHY, GIVEN useIdleWarm ALREADY WARMS THIS. Because idle is late. On the
 * For You page the idle callback does not fire until its 3s timeout (the
 * measurement above), so any click inside the first ~4.3s pays for the
 * chunk. A pointermove or a keydown routinely happens seconds before that
 * — and a viewer who is about to click Go Live has, by definition, already
 * moved the mouse.
 *
 * COSTS NOTHING EXTRA. The same chunk was going to be downloaded anyway,
 * unconditionally, a moment later. This only moves it earlier, and only
 * once the page has proven it has a live human in front of it — so it is
 * still off first paint's critical path.
 *
 * Listeners are passive, capture-phase and removed the moment they fire,
 * so this can never interfere with a real handler and never runs twice.
 */
export function useFirstInputWarm(warm: () => unknown, enabled = true): void {
  useEffect(() => {
    if (!enabled) return;
    const events = ["pointermove", "pointerdown", "keydown", "wheel"] as const;
    let fired = false;
    const onInput = () => {
      if (fired) return;
      fired = true;
      remove();
      warm();
    };
    const remove = () => {
      for (const e of events)
        window.removeEventListener(e, onInput, {
          capture: true,
        } as EventListenerOptions);
    };
    for (const e of events)
      window.addEventListener(e, onInput, { capture: true, passive: true });
    return remove;
    // `warm` is a module-scope function; warming is idempotent either way.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enabled]);
}
