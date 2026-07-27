"use client";

// useLocalFavorites — localStorage-backed favorites for the DEX
// token table. Keyed by mint pubkey so favorites survive renames
// (ticker / name can change, mint cannot).
//
// Why localStorage vs Prisma:
//   • Zero backend cost — no API route, no DB migration.
//   • Instant feedback — toggle persists synchronously, no
//     in-flight spinner state to manage.
//   • Trade-off: doesn't sync across devices. Trivially upgradeable
//     to a Prisma `UserFavoriteMint` table later — the hook's
//     public API (`toggle`, `has`, `mints`) stays identical and
//     the swap is contained.
//
// Storage key: "sigma:dex-favorites". Value: JSON array of mint
// strings. Bounded at 500 entries (way past any user's real list)
// to keep the localStorage budget sane.

import { useCallback, useEffect, useState } from "react";

const STORAGE_KEY = "sigma:dex-favorites";
const MAX_FAVORITES = 500;

// One-time event the hook fires via window.dispatchEvent so multiple
// mounts of the hook in the same tab stay in sync (e.g. the table
// row's star toggle should also flip the right-rail header's star).
// Cross-tab sync is handled separately via the native "storage"
// event listener.
const SYNC_EVENT = "sigma:dex-favorites:sync";

function readStorage(): Set<string> {
  if (typeof window === "undefined") return new Set();
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return new Set();
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return new Set();
    // Defensive: enforce string + length cap on read so a tampered
    // localStorage value can't blow up memory.
    return new Set(
      parsed
        .filter((x): x is string => typeof x === "string")
        .slice(0, MAX_FAVORITES)
    );
  } catch {
    return new Set();
  }
}

function writeStorage(set: Set<string>): void {
  if (typeof window === "undefined") return;
  try {
    const arr = [...set].slice(0, MAX_FAVORITES);
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(arr));
    // Fire the in-tab sync event on a microtask (NOT synchronously) so other
    // mounted hook instances re-render on the next tick rather than in the
    // middle of the caller's click handler. Firing it synchronously made every
    // other favorite-toggling card (DEX rows, carousel hover bubbles, …)
    // setState mid-handler, which surfaced a React "Cannot update a component
    // while rendering a different component" warning. The fresh value is
    // already written above, so listeners still read the latest state.
    // The event CARRIES the fresh list (perf, 2026-07-26): with N hook
    // mounts on a grid page, a detail-less event made every instance
    // re-read + JSON.parse localStorage per star. Listeners now take the
    // payload directly; only the cross-tab native "storage" event still
    // re-parses (it has to — the write happened in another tab).
    queueMicrotask(() =>
      window.dispatchEvent(new CustomEvent<string[]>(SYNC_EVENT, { detail: arr }))
    );
  } catch {
    /* ignore quota / private-mode errors — the UI degrades to
       "favorites don't persist" rather than crashing */
  }
}

/**
 * Toggle a favourite WITHOUT subscribing to the store.
 *
 * `useLocalFavorites()` registers a listener, so any component calling it
 * re-renders on every star anywhere — which silently defeated the memo
 * boundary on TerminalTokenRow (~29 board rows all re-rendering when one
 * star changed). Callers that only need to WRITE should use this instead of
 * the hook. Returns true if the mint is now favourited.
 */
export function toggleFavoriteMint(mint: string): boolean {
  const current = readStorage();
  let added: boolean;
  if (current.has(mint)) {
    current.delete(mint);
    added = false;
  } else if (current.size >= MAX_FAVORITES) {
    return false; // at the cap — refuse rather than silently drop (see toggle)
  } else {
    current.add(mint);
    added = true;
  }
  writeStorage(current);
  return added;
}

export interface FavoritesApi {
  /** Set of mint addresses the user has favorited. */
  mints: Set<string>;
  /** Convenience — true if `mint` is in the set. */
  has: (mint: string) => boolean;
  /** Toggle a mint in/out of the set. Returns the new state
   *  (true if now favorited). */
  toggle: (mint: string) => boolean;
  /** Remove every favorite. Used by the "Clear favorites" affordance
   *  in the table header. */
  clear: () => void;
}

export function useLocalFavorites(): FavoritesApi {
  // EMPTY on the first render — client and server must agree. Reading
  // storage in a lazy initializer made every already-starred mint render
  // filled/aria-pressed on the client but not in the server HTML, so
  // CueCardStar tripped a hydration mismatch on every grid page. The
  // mount effect below loads the real set immediately after hydration.
  const [mints, setMints] = useState<Set<string>>(() => new Set<string>());

  // Initial load + cross-tab/in-tab sync. The storage event fires on
  // OTHER tabs; the custom SYNC_EVENT fires on THIS tab. Together they
  // keep every mounted hook reading the same source of truth.
  useEffect(() => {
    if (typeof window === "undefined") return;
    // Skip the setState when nothing actually changed — a sync echo on
    // a page of 30 rows otherwise re-renders all of them for no reason.
    const apply = (next: Set<string>) =>
      setMints((prev) =>
        prev.size === next.size && [...next].every((m) => prev.has(m))
          ? prev
          : next
      );
    function refresh() {
      apply(readStorage());
    }
    function onSync(e: Event) {
      const detail = (e as CustomEvent<string[]>).detail;
      if (Array.isArray(detail)) {
        apply(new Set(detail.slice(0, MAX_FAVORITES)));
      } else {
        refresh(); // legacy detail-less dispatch — fall back to a read
      }
    }
    refresh();
    window.addEventListener("storage", refresh);
    window.addEventListener(SYNC_EVENT, onSync);
    return () => {
      window.removeEventListener("storage", refresh);
      window.removeEventListener(SYNC_EVENT, onSync);
    };
  }, []);

  const has = useCallback(
    (mint: string) => mints.has(mint),
    [mints]
  );

  const toggle = useCallback(
    (mint: string) => {
      let added = false;
      setMints((prev) => {
        const next = new Set(prev);
        if (next.has(mint)) {
          next.delete(mint);
          added = false;
        } else if (prev.size >= MAX_FAVORITES) {
          // At the cap, writeStorage's slice(0, MAX_FAVORITES) silently
          // dropped the new mint while the UI had already starred it and
          // fired the diamond reward — so the star reverted on the next sync
          // with no explanation. Refuse the add instead; `added` stays false,
          // so callers don't award anything.
          return prev;
        } else {
          next.add(mint);
          added = true;
        }
        writeStorage(next);
        return next;
      });
      return added;
    },
    []
  );

  const clear = useCallback(() => {
    setMints(() => {
      const empty = new Set<string>();
      writeStorage(empty);
      return empty;
    });
  }, []);

  return { mints, has, toggle, clear };
}
