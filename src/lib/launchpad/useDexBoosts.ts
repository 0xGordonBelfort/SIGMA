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
//
// ── DEMO_MODE BASELINE (see DEMO_BOOST_SEED at the bottom) ──────────────
// Round 21's "purchases only" rule is INTACT with the flag off: outside
// DEMO_MODE the baseline is `{}`, so a Boost Score is still exactly the
// boosts bought for that token and a fresh store still means an empty
// leaderboard + a rail that honestly skips its turn.
//
// Inside DEMO_MODE the rail reads a CANONICAL baseline instead of whatever a
// browser happened to have in localStorage. This replaced a preview-only seed
// that wrote NON-canonical tickers into the store ($HABIBI, $TRUMP, $SAMO,
// $FOXY) — tickers the one market table doesn't publish, so the screener
// hashed their market caps and $HABIBI rode the rail at #2 with a fabricated
// $1.9B cap, ABOVE canonical $WIF's $1.84B. The demo's headline token was not
// the biggest thing on its own screen. Every ticker below is now canonical, so
// its cap, 24h move, mint and artwork come from the one table
// (FAKE_SIGMA_LAUNCHES → demoLaunches, via canonicalMarketForTicker).
//
// The baseline is NEVER persisted: only real purchases are written to
// localStorage, so a store filled while the flag was on cannot leak fabricated
// boosts back onto a flag-off surface.

import { useCallback, useEffect, useMemo, useState } from "react";
import { DEMO_MODE } from "@/lib/demoMode";

// v2: the v1 key holds the retired preview seed (HABIBI/TRUMP/SAMO/FOXY) that
// a demo browser may still be carrying — reading it would put those
// non-canonical tickers back on the rail no matter what this file says. The
// store only ever held presentational boost counts (no funds move), so
// stepping the key costs nothing and guarantees one story on every machine.
const STORAGE_KEY = "sigma:dex-boosts:v2";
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

/* ── THE DEMO BOOST LADDER (DEMO_MODE only) ────────────────────────────
 * Nine CANONICAL tickers, ranked the way a paid leaderboard reads: the
 * biggest projects on the board are the ones buying the most boosts, so the
 * rail descends in market cap from $WIF — the canonical headline token, and
 * therefore the biggest number on the strip — instead of being led by a
 * hash-priced ticker no other surface has ever heard of.
 *
 * EVERY ticker here must exist in the one market table (FAKE_SIGMA_LAUNCHES
 * first, then demoLaunches' DEMO_MARKET_ROWS) *and* in dexScreenerData's
 * universe, which is what the rail ranks over. A ticker missing from the
 * table gets a market cap hashed off its own name — that is exactly how
 * $HABIBI ended up a $1.9B token at rank #2. Canonical caps, for reference:
 * WIF 1.84B · BONK 1.82B · PNUT 1.24B · POPCAT 940M · SPX 780M · GOAT 740M ·
 * AI16Z 512M · MEW 244M · BOME 118M.
 */
export const DEMO_BOOST_SEED: Record<string, number> = {
  WIF: 3400,
  BONK: 2600,
  PNUT: 1800,
  POPCAT: 1250,
  SPX: 900,
  GOAT: 620,
  AI16Z: 410,
  MEW: 260,
  BOME: 140,
};

/** The baseline every reader composes over. `{}` with the flag off, which is
 *  round 21's purchases-only rule exactly. Never written to localStorage. */
const BASE: Record<string, number> = DEMO_MODE ? { ...DEMO_BOOST_SEED } : {};
const HAS_BASE = Object.keys(BASE).length > 0;

/** Effective scores = the baseline plus this browser's real purchases. */
function withBase(purchased: Record<string, number>): Record<string, number> {
  if (!HAS_BASE) return purchased;
  const out: Record<string, number> = { ...BASE };
  for (const [k, v] of Object.entries(purchased)) out[k] = (out[k] ?? 0) + v;
  return out;
}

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
  /** Boost Score = the DEMO_MODE canonical baseline (empty with the flag off,
   *  i.e. round 21's purchases-only rule) + this browser's purchases. */
  scoreOf: (ticker: string) => number;
  /** Same number as scoreOf — a Boost Score IS a count of bought boosts. */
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
  // Hydration-safe (round 33 drive-by fix): start with NO stored purchases —
  // identical to the server render — and read localStorage in the mount effect
  // below. Reading it in the useState initializer made the FIRST client render
  // diverge from SSR whenever purchased boosts existed, so DexBoostRail
  // appeared client-side only and React threw a hydration mismatch on every
  // carousel page. The DEMO_MODE baseline is safe to apply immediately: it is
  // a build-time constant, so the server and the client agree on it and the
  // rail server-renders instead of popping in after mount.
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

  // Baseline ⊕ purchases. Every reader below scores off THIS map, so the
  // leaderboard, the rail, the gold rows and the purchase modal can never
  // disagree about a token's score or rank.
  const effective = useMemo(() => withBase(state.purchased), [state]);

  // Full ranking, best first — score desc, alphabetical tiebreak so ranks
  // are stable + deterministic across surfaces.
  const ranking = useMemo<BoostRankEntry[]>(
    () =>
      Object.entries(effective)
        .filter(([, v]) => v > 0)
        .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
        .map(([ticker, score]) => ({ ticker, score })),
    [effective]
  );
  const rankIndex = useMemo(() => {
    const m = new Map<string, number>();
    ranking.forEach((e, i) => m.set(e.ticker, i + 1));
    return m;
  }, [ranking]);

  const purchasedOf = useCallback(
    (ticker: string) => effective[keyFor(ticker)] ?? 0,
    [effective]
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
      if (k.length === 0 || add === 0) return effective[k] ?? 0;
      // Only the REAL purchase is stored. The DEMO_MODE baseline is composed
      // on read, so it can never be written into a browser and then replayed
      // as "purchases" on a flag-off surface.
      setState((prev) => {
        const purchased = {
          ...prev.purchased,
          [k]: (prev.purchased[k] ?? 0) + add,
        };
        const next = { purchased };
        writeStorage(next);
        return next;
      });
      return (effective[k] ?? 0) + add;
    },
    [effective]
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

/* ── RETIRED: the preview-only seeding seam (round 21) ────────────────
 * This used to WRITE a fixture boost set into localStorage on /trenches-
 * preview mount. Two problems it can't solve and DEMO_BOOST_SEED does:
 *
 *   1. It only ran on one route, but the store it wrote is origin-wide — so
 *      the For You / Profile / Communities rails were populated only if you
 *      had happened to open the trenches preview first, and populated with
 *      whatever that visit left behind (including the non-canonical $HABIBI
 *      that outranked $WIF).
 *   2. It wrote fixtures into a real browser store, where they outlive the
 *      flag: entries seeded with DEMO_MODE on stayed on the rail with the
 *      flag off.
 *
 * Kept as an exported NO-OP so the preview route's call site keeps compiling;
 * the canonical baseline it replaces is applied by every mount automatically.
 */
export function seedDexBoostsForPreview(): void {
  /* no-op — see DEMO_BOOST_SEED above. */
}
