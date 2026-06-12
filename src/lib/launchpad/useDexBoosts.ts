"use client";

// useDexBoosts — localStorage-backed "Dex Boost" scores for the DEX.
//
// A project buys Dex Boosts to climb the board: the more boosts it has, the
// higher its Boost Score. The Top 10 by score fill the permanent "Dex Boost"
// carousel, and every boosted token gets a gold Sigma-E marker + a gold,
// gently-pulsing name in the main DEX table.
//
// Buying boosts ALSO arms a temporary "2× Diamonds on buys" window for that
// token, scaled by the purchased quantity (10→1h, 50→2h, 100→3h, 500→4h).
//
// KEYING: boosts are keyed by NORMALIZED TICKER, not mint. The same token
// carries three different mint schemes across surfaces, so a mint key wouldn't
// line up between the gold rows, the carousel, and the purchase modal.
//
// SCORE: scoreOf(ticker) = seededBase(ticker) + purchased(ticker). Only the
// PURCHASED delta + the window expiry persist to localStorage — the base is
// derived. Mirrors useLocalFavorites (lazy SSR-safe init, microtask SYNC_EVENT,
// cross-tab storage listener).

import { useCallback, useEffect, useState } from "react";

const STORAGE_KEY = "sigma:dex-boosts";
const SYNC_EVENT = "sigma:dex-boosts:sync";
const MAX_ENTRIES = 2000;

/** Headline price of a single Dex Boost, in SOL. Shared by the purchase modal
 *  and the "total SOL spent" readout in the boost popover. */
export const SOL_PER_BOOST = 0.02;

const HOUR_MS = 60 * 60 * 1000;

/** The "2× Diamonds on buys" window (ms) granted by a SINGLE boost purchase,
 *  scaled by quantity. 0 below the smallest tier. */
export function boostMultiplierMs(qty: number): number {
  if (qty >= 500) return 4 * HOUR_MS;
  if (qty >= 100) return 3 * HOUR_MS;
  if (qty >= 50) return 2 * HOUR_MS;
  if (qty >= 10) return 1 * HOUR_MS;
  return 0;
}

/** Normalize a ticker into the canonical boost key (shared across surfaces). */
function keyFor(ticker: string): string {
  return (ticker ?? "").trim().toUpperCase();
}

/**
 * Deterministic seeded BASE boost count per ticker (FNV-1a). ~⅓ of tickers
 * start pre-boosted with a log-spread count so the carousel + golden rows are
 * populated before any purchase; the rest start at 0 (no glow) until boosted.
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
  if (n % 100 >= 34) return 0; // ~⅓ of tokens carry paid boosts
  return Math.round(25 * Math.pow(10, ((n % 1000) / 1000) * 2.3));
}

interface BoostState {
  /** normalized-ticker → PURCHASED boost count (excludes the seeded base). */
  purchased: Record<string, number>;
  /** normalized-ticker → epoch ms when the 2× Diamonds window expires. */
  multiplierUntil: Record<string, number>;
}

const EMPTY: BoostState = { purchased: {}, multiplierUntil: {} };

function sanitizeRecord(v: unknown): Record<string, number> {
  if (!v || typeof v !== "object" || Array.isArray(v)) return {};
  const out: Record<string, number> = {};
  let count = 0;
  for (const [k, val] of Object.entries(v as Record<string, unknown>)) {
    if (count >= MAX_ENTRIES) break;
    if (typeof val === "number" && Number.isFinite(val) && val > 0) {
      out[keyFor(k)] = Math.floor(val);
      count++;
    }
  }
  return out;
}

function readStorage(): BoostState {
  if (typeof window === "undefined") return EMPTY;
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return EMPTY;
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return EMPTY;
    // New shape { purchased, multiplierUntil }, or legacy flat { TICKER: n }.
    if ("purchased" in parsed || "multiplierUntil" in parsed) {
      return {
        purchased: sanitizeRecord((parsed as BoostState).purchased),
        multiplierUntil: sanitizeRecord((parsed as BoostState).multiplierUntil),
      };
    }
    return { purchased: sanitizeRecord(parsed), multiplierUntil: {} };
  } catch {
    return EMPTY;
  }
}

function writeStorage(state: BoostState): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    // Microtask (NOT synchronous) so other mounted instances re-render on the
    // next tick rather than mid-handler — the React-safety dance.
    queueMicrotask(() => window.dispatchEvent(new CustomEvent(SYNC_EVENT)));
  } catch {
    /* ignore quota / private-mode errors */
  }
}

export interface DexBoostsApi {
  /** Total Boost Score = seeded base + purchased, keyed by ticker. */
  scoreOf: (ticker: string) => number;
  /** Purchased-only boost count for a ticker. */
  purchasedOf: (ticker: string) => number;
  /** True when a token has any boost at all (score > 0). */
  isBoosted: (ticker: string) => boolean;
  /** Total SOL spent on this token's boosts (= scoreOf × SOL_PER_BOOST). */
  solSpentOf: (ticker: string) => number;
  /** True while the token's 2× Diamonds-on-buy window is live. */
  multiplierActive: (ticker: string) => boolean;
  /** Remaining ms on the 2× window (0 when inactive). */
  multiplierRemainingMs: (ticker: string) => number;
  /** Add `n` purchased boosts (the modal's "purchase") + arm the 2× window.
   *  Returns the new total Boost Score. Presentational — moves no real funds. */
  addBoosts: (ticker: string, n: number) => number;
}

export function useDexBoosts(): DexBoostsApi {
  const [state, setState] = useState<BoostState>(() => readStorage());

  useEffect(() => {
    if (typeof window === "undefined") return;
    const refresh = () => setState(readStorage());
    window.addEventListener("storage", refresh);
    window.addEventListener(SYNC_EVENT, refresh);
    return () => {
      window.removeEventListener("storage", refresh);
      window.removeEventListener(SYNC_EVENT, refresh);
    };
  }, []);

  const purchasedOf = useCallback(
    (ticker: string) => state.purchased[keyFor(ticker)] ?? 0,
    [state]
  );
  const scoreOf = useCallback(
    (ticker: string) => seededBoostBase(ticker) + (state.purchased[keyFor(ticker)] ?? 0),
    [state]
  );
  const isBoosted = useCallback((ticker: string) => scoreOf(ticker) > 0, [scoreOf]);
  const solSpentOf = useCallback(
    (ticker: string) => scoreOf(ticker) * SOL_PER_BOOST,
    [scoreOf]
  );
  const multiplierRemainingMs = useCallback(
    (ticker: string) =>
      Math.max(0, (state.multiplierUntil[keyFor(ticker)] ?? 0) - Date.now()),
    [state]
  );
  const multiplierActive = useCallback(
    (ticker: string) => multiplierRemainingMs(ticker) > 0,
    [multiplierRemainingMs]
  );

  const addBoosts = useCallback(
    (ticker: string, n: number) => {
      const k = keyFor(ticker);
      const add = Math.max(0, Math.floor(n));
      if (k.length === 0 || add === 0) return scoreOf(ticker);
      const windowMs = boostMultiplierMs(add);
      setState((prev) => {
        const purchased = {
          ...prev.purchased,
          [k]: (prev.purchased[k] ?? 0) + add,
        };
        const multiplierUntil = { ...prev.multiplierUntil };
        if (windowMs > 0) {
          // Extend from the later of "now" or any live window, so repeat
          // purchases stack the 2× time rather than truncating it.
          const base = Math.max(prev.multiplierUntil[k] ?? 0, Date.now());
          multiplierUntil[k] = base + windowMs;
        }
        const next = { purchased, multiplierUntil };
        writeStorage(next);
        return next;
      });
      return seededBoostBase(ticker) + (state.purchased[k] ?? 0) + add;
    },
    [state, scoreOf]
  );

  return {
    scoreOf,
    purchasedOf,
    isBoosted,
    solSpentOf,
    multiplierActive,
    multiplierRemainingMs,
    addBoosts,
  };
}
