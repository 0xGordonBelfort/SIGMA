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
  /** Fetch + evaluate the chunk. Idempotent — safe on every hover/idle tick. */
  warm: () => void;
  /** True once the next render would be synchronous. Exposed for measurement. */
  isWarm: () => boolean;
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
      inflight = load().then((m) => {
        resolved = pick(m);
        return resolved;
      });
      // A failed chunk must not poison the cache forever — drop the promise
      // so a later hover or click can retry. The rejection is re-thrown for
      // whoever awaited this call; the `.catch` below only clears state.
      void inflight.catch(() => {
        inflight = null;
      });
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
    warm: () => void warm(),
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
 */
export function useIdleWarm(warms: Array<() => void>): void {
  useEffect(() => {
    const run = () => {
      for (const w of warms) w();
    };
    const ric = window.requestIdleCallback;
    if (typeof ric === "function") {
      const id = ric(run, { timeout: 3_000 });
      return () => window.cancelIdleCallback?.(id);
    }
    // Safari < 16.4 has no requestIdleCallback.
    const id = window.setTimeout(run, 1_500);
    return () => window.clearTimeout(id);
    // `warms` holds module-scope functions whose identity never matters —
    // warming is idempotent, and re-running this on every render would be
    // pure waste.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
}
