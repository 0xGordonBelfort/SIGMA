"use client";

// useDexBoosts — SERVER-BACKED "Dex Boost" scores for the DEX.
//
// ⚠️ THIS WAS "localStorage-backed" UNTIL 2026-08-16, and that was the bug.
// A token's Boost Score lived in one browser's localStorage, written by a
// "purchase" that charged nothing — so boosts were free, invisible to every
// other user, and gone on the next device. Scores now come from
// GET /api/dex/boosts, which sums DexBoostPurchase rows, each one backed by a
// SOL transfer this app verified on-chain before crediting.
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
// ── DEMO BASELINE (see DEMO_BOOST_SEED below) ───────────────────────────
// Round 21's "purchases only" rule is INTACT with the viewer's demo switch
// off (useDemoMode(), read once in the hook): the baseline is then `{}`, so a
// Boost Score is still exactly the boosts bought for that token and a fresh
// store still means an empty leaderboard + a rail that honestly skips its
// turn.
//
// With the switch on the rail reads a CANONICAL baseline instead of whatever a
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
import { useDemoMode } from "@/components/beta/DemoModeContext";

// ⚠️ THERE IS NO STORAGE KEY ANY MORE. `sigma:dex-boosts:v2` is retired: it
// held per-browser "purchased" counts that nobody paid for. Scores are server
// state now (GET /api/dex/boosts). Re-introducing a local key here would put
// unpaid boosts back on a public leaderboard.
const SYNC_EVENT = "sigma:dex-boosts:sync";
const MAX_ENTRIES = 2000;
const TOP_RANKS = 10;

/* Price + key normalization now live in a SERVER-SAFE module, because the
   route that verifies payment has to price the purchase itself and cannot
   import a "use client" file. Re-exported here so existing importers are
   unchanged. See boostPricing.ts for why there is exactly one copy. */
export { SOL_PER_BOOST } from "./boostPricing";
import { SOL_PER_BOOST, normalizeBoostTicker } from "./boostPricing";

const keyFor = normalizeBoostTicker;

interface BoostState {
  /** normalized-ticker → PURCHASED boost count (the WHOLE score now). */
  purchased: Record<string, number>;
}

const EMPTY: BoostState = { purchased: {} };

/* ── THE DEMO BOOST LADDER (the viewer's demo switch only) ─────────────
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

/** Effective scores = the baseline plus the real purchases. The baseline is
 *  DEMO_BOOST_SEED with the viewer's demo switch on and nothing with it off,
 *  which is round 21's purchases-only rule exactly. Never written to
 *  localStorage. */
function withBase(
  purchased: Record<string, number>,
  demo: boolean
): Record<string, number> {
  if (!demo) return purchased;
  const out: Record<string, number> = { ...DEMO_BOOST_SEED };
  for (const [k, v] of Object.entries(purchased)) out[k] = (out[k] ?? 0) + v;
  return out;
}

/* ── RETIRED: readStorage / writeStorage ─────────────────────────────────
   The localStorage store IS the bug this change removes. It held "purchased"
   boost counts that no one paid for — a per-browser number that ranked a
   public leaderboard.

   Both functions are DELETED rather than kept as a cache, deliberately:
   anything that still read that key would put unpaid boosts back on the rail,
   which is exactly the failure being fixed. Scores now come from
   GET /api/dex/boosts, which sums verified on-chain purchases.

   Existing browsers may still carry `sigma:dex-boosts:v2`. It is left in
   place and simply never read — inert, and cheaper than a migration that
   touches every visitor's storage to delete a key nothing consults. */

/** One leaderboard row — normalized ticker + its purchased score. */
export interface BoostRankEntry {
  ticker: string;
  score: number;
}

export interface DexBoostsApi {
  /** Boost Score = the demo canonical baseline (empty with the viewer's demo
   *  switch off, i.e. round 21's purchases-only rule) + the purchases. */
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
  /** Re-read the board from the server.
   *
   *  ⚠️ REPLACES `addBoosts(ticker, n)`, which granted boosts locally and for
   *  free — it WAS the "purchase", and it moved no funds. Nothing on the
   *  client can mint a boost any more; the only thing that creates one is a
   *  verified on-chain payment recorded by POST /api/dex/boosts. Call this
   *  after a purchase settles so every mounted surface picks up the new
   *  totals in the same beat. */
  refresh: () => void;
}

export function useDexBoosts(): DexBoostsApi {
  // Hydration-safe (round 33 drive-by fix): start with NO stored purchases —
  // identical to the server render — and read localStorage in the mount effect
  // below. Reading it in the useState initializer made the FIRST client render
  // diverge from SSR whenever purchased boosts existed, so DexBoostRail
  // appeared client-side only and React threw a hydration mismatch on every
  // carousel page. The demo baseline is safe to apply immediately: the
  // viewer's switch comes from the server-rendered provider and is pinned for
  // the page, so the server and the client agree on it and the rail
  // server-renders instead of popping in after mount.
  const demo = useDemoMode();
  const [state, setState] = useState<BoostState>(EMPTY);

  /* ── SCORES COME FROM THE SERVER NOW ─────────────────────────────────────
     They used to come from localStorage, which is what made the whole feature
     a lie: "buying" a boost incremented a number in ONE browser. Nobody else
     ever saw it, a refresh in another browser wiped it, and the leaderboard
     ranked whatever that one machine happened to have clicked.

     GET /api/dex/boosts returns ticker → summed quantity over the verified
     purchase rows, so every surface on every device ranks the same board.

     localStorage is NOT the cache and is no longer read: a stale local map
     would put unpaid boosts back on the rail, which is precisely the bug this
     replaces. An unreachable server degrades to EMPTY — the rail's existing
     empty state, which honestly skips its turn in the carousel. */
  useEffect(() => {
    if (typeof window === "undefined") return;
    let cancelled = false;

    const refresh = async () => {
      try {
        const res = await fetch("/api/dex/boosts");
        if (!res.ok) return;
        const json = await res.json();
        if (cancelled) return;
        const scores = (json?.scores ?? {}) as Record<string, number>;
        // Re-normalize defensively: the key a row was written under is the
        // key we rank by, and a surface keying differently would silently
        // read zero for a token that has boosts.
        const purchased: Record<string, number> = {};
        let count = 0;
        for (const [t, n] of Object.entries(scores)) {
          // Same MAX_ENTRIES ceiling the local store used to carry: the rail
          // ranks over this map on every render, so an unbounded response
          // would be a render-cost lever held by whatever fills the table.
          if (count >= MAX_ENTRIES) break;
          const k = keyFor(t);
          const v = Number(n);
          if (!k || !Number.isFinite(v) || v <= 0) continue;
          purchased[k] = (purchased[k] ?? 0) + Math.floor(v);
          count++;
        }
        setState({ purchased });
      } catch {
        /* offline — keep whatever is on screen rather than blanking the rail */
      }
    };

    void refresh();
    // A completed purchase dispatches SYNC_EVENT so every mounted consumer
    // re-reads the board in the same beat the buyer sees their new rank.
    const onSync = () => void refresh();
    window.addEventListener(SYNC_EVENT, onSync);
    return () => {
      cancelled = true;
      window.removeEventListener(SYNC_EVENT, onSync);
    };
  }, []);

  // Baseline ⊕ purchases. Every reader below scores off THIS map, so the
  // leaderboard, the rail, the gold rows and the purchase modal can never
  // disagree about a token's score or rank.
  const effective = useMemo(
    () => withBase(state.purchased, demo),
    [state, demo]
  );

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

  /* ⚠️ `addBoosts` IS GONE, AND ITS ABSENCE IS THE POINT.
     It took a ticker and a quantity and granted them, locally, for free —
     the entire "purchase". There is now no client-side way to create a boost
     at all: the only thing that mints one is a verified on-chain payment
     recorded by POST /api/dex/boosts. What the client can do is ask to be
     told the new totals, which is this. */
  const refresh = useCallback(() => {
    if (typeof window === "undefined") return;
    window.dispatchEvent(new Event(SYNC_EVENT));
  }, []);

  return {
    scoreOf,
    purchasedOf,
    isBoosted,
    solSpentOf,
    multiplierActive,
    rankOf,
    leaderboard,
    refresh,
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
