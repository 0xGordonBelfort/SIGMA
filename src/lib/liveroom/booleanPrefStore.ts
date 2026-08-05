"use client";

// createBooleanPrefStore — the room's ONE recipe for a persisted on/off switch.
//
// WHY THIS EXISTS. useSigmaOverlays already established the shape every room
// switch uses: a lazy initializer (SSR never touches storage), a REF as the
// synchronous source of truth so a mutator's return value is truthful, and
// two-channel sync (a custom event in-tab + the native "storage" event across
// tabs). Copy-pasting that ~120-line file per switch is how the ref discipline
// gets lost — four stores in this codebase have already shipped a mutator that
// computed its return value INSIDE a setState updater and handed back a stale
// value. This factory makes that mistake unrepresentable: there is exactly one
// implementation, and every mutator in it is synchronous.
//
// SEMANTICS ARE IDENTICAL TO useSigmaOverlays, deliberately:
//   • storage holds the literal "1" or "0";
//   • a MISSING key reads as the store's own default (so a fresh browser gets
//     the documented default, not `false`);
//   • any value that is neither "1" nor "0" — a stale value written under some
//     other shape — reads as the default too, rather than silently flipping;
//   • writes dispatch the in-tab sync event in a MICROTASK, not synchronously,
//     so other mounted readers re-render on the next tick instead of mid-handler
//     (that is what avoids React's "update a component while rendering another"
//     warning — same rationale as useCustomOverlays);
//   • quota / private-mode failures are swallowed: the switch degrades to
//     "doesn't persist" rather than crashing the room.
//
// NOTE THE DEFAULT ASYMMETRY vs useSigmaOverlays. That store hard-codes
// "off unless the key says 1", because an unverifiable gate is worse than a
// missing one there. A store built here declares its own default, because the
// two switches using it (speaker bubbles, Super Chat slides) describe their ON
// state as "the current behavior" — defaulting them off would silently change
// every room on first load.

import { useCallback, useEffect, useRef, useState } from "react";

export interface BooleanPrefApi {
  /** Current value of the switch. */
  enabled: boolean;
  /** Set the switch. Returns the value actually applied. */
  setEnabled: (next: boolean) => boolean;
  /** Flip the switch and return the NEW value — truthfully, because it is read
   *  from the ref rather than from inside a setState updater. */
  toggle: () => boolean;
  /** False during SSR and the first client render, true once the effect has
   *  run and `enabled` reflects real storage.
   *
   *  WHY IT EXISTS: the value lives in localStorage, which the server cannot
   *  see, so SSR always emits the DEFAULT branch. For a default-ON switch that
   *  a host has turned OFF, the server-rendered markup shows the thing they
   *  just hid, and it stays on screen until hydration — a visible flash of the
   *  disabled UI on every hard load. A consumer whose OFF state must not flash
   *  should render only when `hydrated` is true. Consumers that merely *react*
   *  to the flag client-side (an animation that is triggered by a user action)
   *  do not need it. */
  hydrated: boolean;
}

export function createBooleanPrefStore({
  storageKey,
  defaultEnabled,
}: {
  /** localStorage key, e.g. "sigma:speaker-bubbles". */
  storageKey: string;
  /** What a browser with no stored value reads. */
  defaultEnabled: boolean;
}): () => BooleanPrefApi {
  // In-tab sync channel (a menu's write re-renders the mounted video grid);
  // cross-tab sync is the native "storage" event.
  const syncEvent = `${storageKey}:sync`;

  const read = (): boolean => {
    if (typeof window === "undefined") return defaultEnabled;
    try {
      const raw = window.localStorage.getItem(storageKey);
      if (raw === "1") return true;
      if (raw === "0") return false;
      // Missing OR unrecognised → the documented default.
      return defaultEnabled;
    } catch {
      return defaultEnabled;
    }
  };

  const write = (next: boolean): void => {
    if (typeof window === "undefined") return;
    try {
      window.localStorage.setItem(storageKey, next ? "1" : "0");
      queueMicrotask(() => window.dispatchEvent(new CustomEvent(syncEvent)));
    } catch {
      /* ignore quota / private-mode */
    }
  };

  // Named `use…` so it reads as (and lints as) a custom hook at every call site.
  return function useBooleanPref(): BooleanPrefApi {
    // Lazy initializer — storage is never touched during SSR.
    const [enabled, setEnabledState] = useState<boolean>(read);

    // The synchronous source of truth for writes. NOT optional: `toggle()` must
    // be able to answer "what is it now?" without waiting for a render.
    const ref = useRef<boolean>(enabled);

    // See BooleanPrefApi.hydrated — false until the effect below has read real
    // storage, so a consumer can avoid painting the SSR default.
    const [hydrated, setHydrated] = useState(false);

    useEffect(() => {
      if (typeof window === "undefined") return;
      setHydrated(true);
      const refresh = () => {
        const fresh = read();
        ref.current = fresh;
        setEnabledState(fresh);
      };
      // Re-read on mount too: an instance that mounted before another one wrote
      // (or before hydration settled) would otherwise hold the initial value.
      refresh();
      window.addEventListener("storage", refresh);
      window.addEventListener(syncEvent, refresh);
      return () => {
        window.removeEventListener("storage", refresh);
        window.removeEventListener(syncEvent, refresh);
      };
    }, []);

    const setEnabled = useCallback((next: boolean): boolean => {
      ref.current = next;
      write(next);
      setEnabledState(next);
      return next;
    }, []);

    const toggle = useCallback(
      (): boolean => setEnabled(!ref.current),
      [setEnabled]
    );

    return { enabled, setEnabled, toggle, hydrated };
  };
}
