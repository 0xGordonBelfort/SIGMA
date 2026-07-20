"use client";

// useDexBoosts — localStorage-backed "Dex Boost" scores for the DEX.
//
// ROUND-21 REDESIGN (user):
//   • PURCHASES ONLY — the old deterministic seeded base is GONE. A token's
//     Boost Score is exactly the number of boosts bought for it; a fresh
//     store means an empty leaderboard (and the boost carousel honestly
//     skips its turn via the alternator's empty-rail guard).
//   • 2× Diamonds is a TOP-10 RANK PRIVILEGE with no time limit — the old
//     quantity-scaled multiplier window (multiplierUntil storage) is gone.
//     multiplierActive(ticker) = "currently in the Top 10 by score", so
//     anyone buying a Top-10 token earns 2× diamonds while it holds rank.
//
// KEYING: boosts are keyed by NORMALIZED TICKER, not mint. The same token
// carries three different mint schemes across surfaces, so a mint key wouldn't
// line up between the gold rows, the carousel, and the purchase modal.
//
// Mirrors useLocalFavorites (lazy SSR-safe init, microtask SYNC_EVENT,
// cross-tab storage listener).

import { useCallback, useEffect, useMemo, useState } from "react";

const STORAGE_KEY = "sigma:dex-boosts";
const SYNC_EVENT = "sigma:dex-boosts:sync";
const MAX_ENTRIES = 2000;
const TOP_RANKS = 10;

/** Headline price of a single Dex Boost, in SOL. Shared by the purchase modal
 *  and the "total SOL spent" readout in the boost popover. */
export const SOL_PER_BOOST = 0.02;

/** Normalize a ticker into the canonical boost key (shared across surfaces). */
function keyFor(ticker: string): string {
  return (ticker ?? "").trim().toUpperCase();
}

interface BoostState {
  /** normalized-ticker → PURCHASED boost count (the WHOLE score now). */
  purchased: Record<string, number>;
}

const EMPTY: BoostState = { purchased: {} };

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
    // Current shape { purchased } (a stale multiplierUntil from the old
    // schema is simply ignored), or the legacy flat { TICKER: n }.
    if ("purchased" in parsed || "multiplierUntil" in parsed) {
      return { purchased: sanitizeRecord((parsed as BoostState).purchased) };
    }
    return { purchased: sanitizeRecord(parsed) };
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

/** One leaderboard row — normalized ticker + its purchased score. */
export interface BoostRankEntry {
  ticker: string;
  score: number;
}

export interface DexBoostsApi {
  /** Boost Score = PURCHASED boosts only (round 21 — no seeded base). */
  scoreOf: (ticker: string) => number;
  /** Purchased boost count (identical to scoreOf since round 21). */
  purchasedOf: (ticker: string) => number;
  /** True when a token has any purchased boost (score > 0). */
  isBoosted: (ticker: string) => boolean;
  /** Total SOL spent on this token's boosts (= purchased × SOL_PER_BOOST). */
  solSpentOf: (ticker: string) => number;
  /** Round 21: 2× Diamonds is a Top-10 rank privilege — true while the
   *  ticker holds a Top-10 leaderboard rank. No time limit. */
  multiplierActive: (ticker: string) => boolean;
  /** 1-based leaderboard rank, or null when unranked (score 0). */
  rankOf: (ticker: string) => number | null;
  /** The live leaderboard, best first (default: the Top 10). */
  leaderboard: (limit?: number) => BoostRankEntry[];
  /** Add `n` purchased boosts (the modal's "purchase"). Returns the new
   *  total Boost Score. Presentational — moves no real funds. */
  addBoosts: (ticker: string, n: number) => number;
}

export function useDexBoosts(): DexBoostsApi {
  // Hydration-safe (round 33 drive-by fix): start EMPTY — identical to
  // the server render — and read localStorage in the mount effect below.
  // Reading it in the useState initializer made the FIRST client render
  // diverge from SSR whenever purchased boosts existed (e.g. after the
  // trenches preview's seeds), so DexBoostRail appeared client-side only
  // and React threw a hydration mismatch on every carousel page.
  const [state, setState] = useState<BoostState>(EMPTY);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const refresh = () => setState(readStorage());
    refresh();
    window.addEventListener("storage", refresh);
    window.addEventListener(SYNC_EVENT, refresh);
    return () => {
      window.removeEventListener("storage", refresh);
      window.removeEventListener(SYNC_EVENT, refresh);
    };
  }, []);

  // Full ranking, best first — score desc, alphabetical tiebreak so ranks
  // are stable + deterministic across surfaces.
  const ranking = useMemo<BoostRankEntry[]>(
    () =>
      Object.entries(state.purchased)
        .filter(([, v]) => v > 0)
        .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
        .map(([ticker, score]) => ({ ticker, score })),
    [state]
  );
  const rankIndex = useMemo(() => {
    const m = new Map<string, number>();
    ranking.forEach((e, i) => m.set(e.ticker, i + 1));
    return m;
  }, [ranking]);

  const purchasedOf = useCallback(
    (ticker: string) => state.purchased[keyFor(ticker)] ?? 0,
    [state]
  );
  const scoreOf = purchasedOf;
  const isBoosted = useCallback(
    (ticker: string) => purchasedOf(ticker) > 0,
    [purchasedOf]
  );
  const solSpentOf = useCallback(
    (ticker: string) => purchasedOf(ticker) * SOL_PER_BOOST,
    [purchasedOf]
  );
  const rankOf = useCallback(
    (ticker: string) => rankIndex.get(keyFor(ticker)) ?? null,
    [rankIndex]
  );
  const multiplierActive = useCallback(
    (ticker: string) => {
      const r = rankIndex.get(keyFor(ticker));
      return r !== undefined && r <= TOP_RANKS;
    },
    [rankIndex]
  );
  const leaderboard = useCallback(
    (limit: number = TOP_RANKS) => ranking.slice(0, limit),
    [ranking]
  );

  const addBoosts = useCallback(
    (ticker: string, n: number) => {
      const k = keyFor(ticker);
      const add = Math.max(0, Math.floor(n));
      if (k.length === 0 || add === 0) return state.purchased[k] ?? 0;
      setState((prev) => {
        const purchased = {
          ...prev.purchased,
          [k]: (prev.purchased[k] ?? 0) + add,
        };
        const next = { purchased };
        writeStorage(next);
        return next;
      });
      return (state.purchased[k] ?? 0) + add;
    },
    [state]
  );

  return {
    scoreOf,
    purchasedOf,
    isBoosted,
    solSpentOf,
    multiplierActive,
    rankOf,
    leaderboard,
    addBoosts,
  };
}

/* ── PREVIEW-ONLY seeding seam (round 21) ─────────────────────────────
 * With the fake seeded base gone, a fresh browser has an EMPTY
 * leaderboard/carousel — honest, but not reviewable. Dev preview routes
 * (e.g. /trenches-preview) call this once on mount to write a plausible
 * purchased set into the store — ONLY when the store is empty, so real
 * purchases are never clobbered and production (which never calls this)
 * is unaffected. */
export const PREVIEW_BOOST_SEED: Record<string, number> = {
  MEW: 3400,
  HABIBI: 2600,
  SPX: 1800,
  TRUMP: 1250,
  AI16Z: 900,
  BOME: 620,
  SAMO: 410,
  FOXY: 260,
  PONKE: 140,
};

export function seedDexBoostsForPreview(): void {
  if (typeof window === "undefined") return;
  const current = readStorage();
  if (Object.keys(current.purchased).length > 0) return; // never clobber
  writeStorage({ purchased: { ...PREVIEW_BOOST_SEED } });
}
