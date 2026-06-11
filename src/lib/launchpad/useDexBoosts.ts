"use client";

// useDexBoosts — localStorage-backed "Dex Boost" scores for the DEX.
//
// A project buys Dex Boosts to climb the board: the more boosts it has, the
// higher its Boost Score. The Top 10 by score fill the permanent "Dex Boost"
// carousel, and every boosted token gets a golden glow + gold name in the main
// DEX table.
//
// KEYING: boosts are keyed by NORMALIZED TICKER, not mint. The same token
// carries three different mint schemes across surfaces — the DEX table uses
// `${ticker}sigmadex`, the trending rails use `${TICKER}${hash}sigma`, and the
// canonical fixtures use hand-written base58 mints — so a mint key would NOT
// line up between the gold rows and the Dex Boost carousel. The ticker is the
// one stable identifier shared by every surface.
//
// SCORE: scoreOf(ticker) = seededBase(ticker) + purchased(ticker). The seeded
// base is a deterministic per-ticker value so the carousel + glow are populated
// out of the box (a realistic launchpad always has paid boosts); purchases add
// on top via the Purchase Dex Boosts modal. Only the PURCHASED delta persists
// to localStorage — the base is derived, never stored.
//
// Mirrors useLocalFavorites: lazy SSR-safe init, an in-tab SYNC_EVENT fired on
// a microtask (never synchronously, to avoid React "update while rendering"
// warnings), and a cross-tab `storage` listener.

import { useCallback, useEffect, useState } from "react";

const STORAGE_KEY = "sigma:dex-boosts";
const SYNC_EVENT = "sigma:dex-boosts:sync";
// Generous cap — far past any realistic number of boosted tickers — so a
// tampered localStorage value can't blow up memory.
const MAX_ENTRIES = 2000;

/** Normalize a ticker into the canonical boost key (shared across surfaces). */
function keyFor(ticker: string): string {
  return (ticker ?? "").trim().toUpperCase();
}

/**
 * Deterministic seeded BASE boost count per ticker (FNV-1a). ~45% of tickers
 * start pre-boosted with a log-spread count (≈25 … ≈5,000) so the Dex Boost
 * Top-10 + the golden rows are populated before any purchase; the rest start
 * at 0 (no glow) until boosted. Pure over the ticker, so every surface that
 * shares a ticker agrees on the base.
 */
export function seededBoostBase(ticker: string): number {
  const k = keyFor(ticker);
  if (k.length === 0) return 0;
  let h = 2166136261;
  for (let i = 0; i < k.length; i++) {
    h ^= k.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  const n = Math.abs(h | 0);
  if (n % 100 >= 34) return 0; // ~1/3 of tokens carry paid boosts
  return Math.round(25 * Math.pow(10, ((n % 1000) / 1000) * 2.3));
}

/** Map of normalized-ticker → PURCHASED boost count (excludes the seeded base). */
type BoostMap = Record<string, number>;

function readStorage(): BoostMap {
  if (typeof window === "undefined") return {};
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
    const out: BoostMap = {};
    let count = 0;
    for (const [k, v] of Object.entries(parsed)) {
      if (count >= MAX_ENTRIES) break;
      if (typeof v === "number" && Number.isFinite(v) && v > 0) {
        out[keyFor(k)] = Math.floor(v);
        count++;
      }
    }
    return out;
  } catch {
    return {};
  }
}

function writeStorage(map: BoostMap): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(map));
    // Fire the in-tab sync on a microtask (NOT synchronously) so other mounted
    // hook instances re-render on the next tick rather than mid-handler — the
    // same React-safety dance useLocalFavorites uses.
    queueMicrotask(() => window.dispatchEvent(new CustomEvent(SYNC_EVENT)));
  } catch {
    /* ignore quota / private-mode errors — boosts just won't persist */
  }
}

export interface DexBoostsApi {
  /** Purchased boosts per normalized ticker (excludes the seeded base). */
  purchased: BoostMap;
  /** Total Boost Score = seeded base + purchased, keyed by ticker. */
  scoreOf: (ticker: string) => number;
  /** Purchased-only boost count for a ticker. */
  purchasedOf: (ticker: string) => number;
  /** True when a token has any boost at all (score > 0). */
  isBoosted: (ticker: string) => boolean;
  /** Add `n` purchased boosts to a ticker (the modal's "purchase"). Returns the
   *  new total Boost Score. Presentational — moves no real funds. */
  addBoosts: (ticker: string, n: number) => number;
}

export function useDexBoosts(): DexBoostsApi {
  // Lazy initializer so we never read storage during SSR.
  const [purchased, setPurchased] = useState<BoostMap>(() => readStorage());

  // Cross-tab (`storage`) + in-tab (SYNC_EVENT) sync, so every mounted instance
  // — the DEX table, the Dex Boost carousel, the purchase modal — agrees.
  useEffect(() => {
    if (typeof window === "undefined") return;
    const refresh = () => setPurchased(readStorage());
    window.addEventListener("storage", refresh);
    window.addEventListener(SYNC_EVENT, refresh);
    return () => {
      window.removeEventListener("storage", refresh);
      window.removeEventListener(SYNC_EVENT, refresh);
    };
  }, []);

  const purchasedOf = useCallback(
    (ticker: string) => purchased[keyFor(ticker)] ?? 0,
    [purchased]
  );
  const scoreOf = useCallback(
    (ticker: string) => seededBoostBase(ticker) + (purchased[keyFor(ticker)] ?? 0),
    [purchased]
  );
  const isBoosted = useCallback((ticker: string) => scoreOf(ticker) > 0, [scoreOf]);

  const addBoosts = useCallback(
    (ticker: string, n: number) => {
      const k = keyFor(ticker);
      const add = Math.max(0, Math.floor(n));
      if (k.length === 0 || add === 0) return scoreOf(ticker);
      setPurchased((prev) => {
        const next = { ...prev, [k]: (prev[k] ?? 0) + add };
        writeStorage(next);
        return next;
      });
      return seededBoostBase(ticker) + (purchased[k] ?? 0) + add;
    },
    [purchased, scoreOf]
  );

  return { purchased, scoreOf, purchasedOf, isBoosted, addBoosts };
}
