// ─────────────────────────────────────────────────────────────────────────
// Trending Score — ranking for the Sigma Terminal "Trending Now" section.
// ─────────────────────────────────────────────────────────────────────────
//
// This is a Pump.fun-style "what's hot right now" score. It is used ONLY by
// the "Trending Now" rail. Other sections keep their own, simpler logic:
//   • Top Gainers  → sort by 24h price change
//   • Top Volume   → sort by total 24h volume
//   • Golden Hour / Big Red / Agent → feature filters + momentum
// Don't reuse this score for those — it intentionally over-weights short-term
// flow (recent volume, fresh buyers, acceleration) rather than raw size.
//
// The final score blends FIVE factors, each normalized to 0..1, then weighted:
//   1. Recent trading volume   (last 5–30 min)
//   2. Unique buyers           (distinct buyer wallets in that window)
//   3. Buy vs sell pressure    (net buying momentum)
//   4. Momentum / acceleration (this window's volume vs the prior window)
//   5. Newness boost           (a slight edge for younger tokens)
//
// Everything is tunable: adjust DEFAULT_TRENDING_WEIGHTS to rebalance the
// factors, or DEFAULT_TRENDING_SCALING to change where each factor saturates.
//
// The core `calculateTrendingScore()` is PURE (no clocks, no app types) so
// it's easy to unit-test and reuse. `trendingMetricsFromEntry()` adapts our
// TerminalEntry mock/live shape into the metrics it expects — swap the
// mock-derived fields for real indexer data when the trade feed lands.

import type { TerminalEntry } from "@/components/launchpad/terminalData";

/* ── Inputs ──────────────────────────────────────────────────────────── */

/** The raw, per-token signals the score is computed from. Sourced from the
 *  trade indexer in production; see `trendingMetricsFromEntry` for the mock
 *  adapter we use today. */
export interface TrendingMetrics {
  /** USD volume traded in the recent window (e.g. the last 5–30 min). */
  recentVolumeUsd: number;
  /** Distinct buyer wallets active in that same window. */
  uniqueBuyers: number;
  /** Buy-side trade count in the window. */
  buys: number;
  /** Sell-side trade count in the window. */
  sells: number;
  /** USD volume in the MOST RECENT sub-window (e.g. the last 5 min). */
  volumeNowUsd: number;
  /** USD volume in the PRIOR sub-window (e.g. the 5 min before that). The
   *  ratio volumeNow / volumePrev measures acceleration. */
  volumePrevUsd: number;
  /** Token age in minutes (now − launch time). Younger → small boost. */
  ageMinutes: number;
}

/* ── Tunables ────────────────────────────────────────────────────────── */

/** Relative importance of each factor. They don't have to sum to 1 — the
 *  score divides by their total — but keeping them ~1.0 makes the output
 *  read as a clean 0..100. Bump `volume`/`buyers` to favour size, or
 *  `momentum`/`pressure` to favour fast movers. */
export interface TrendingWeights {
  volume: number;
  buyers: number;
  pressure: number;
  momentum: number;
  newness: number;
}

export const DEFAULT_TRENDING_WEIGHTS: TrendingWeights = {
  volume: 0.3, // recent volume — the strongest "is anyone trading this" signal
  buyers: 0.25, // breadth of demand (many wallets > one whale)
  pressure: 0.2, // net buying vs selling
  momentum: 0.15, // is flow accelerating?
  newness: 0.1, // slight edge for fresh launches
};

/** Where each heavy-tailed factor reaches a 0.5 sub-score, plus the newness
 *  decay. Raise a midpoint to make that factor harder to max out. */
export interface TrendingScaling {
  /** Recent volume (USD) that scores 0.5. */
  volumeMidpointUsd: number;
  /** Unique buyers that score 0.5. */
  buyersMidpoint: number;
  /** Newness boost halves every this-many minutes of age. */
  newnessHalfLifeMin: number;
}

export const DEFAULT_TRENDING_SCALING: TrendingScaling = {
  volumeMidpointUsd: 25_000,
  buyersMidpoint: 40,
  newnessHalfLifeMin: 360, // ~6h half-life
};

/* ── Math helpers ────────────────────────────────────────────────────── */

const clamp01 = (x: number): number => (x < 0 ? 0 : x > 1 ? 1 : x);

/** Saturating curve for heavy-tailed, unbounded inputs (volume, buyers):
 *  maps [0, ∞) → [0, 1), passing through 0.5 at `midpoint`. Diminishing
 *  returns keep one mega-whale token from dwarfing everything else. */
const saturate = (value: number, midpoint: number): number =>
  value <= 0 || midpoint <= 0 ? 0 : value / (value + midpoint);

/* ── Per-factor sub-scores (each 0..1) ───────────────────────────────── */

/** Optional breakdown — handy for debugging / tuning the weights. */
export interface TrendingBreakdown {
  volume: number;
  buyers: number;
  pressure: number;
  momentum: number;
  newness: number;
  /** Final 0..100 score. */
  score: number;
}

export function trendingBreakdown(
  m: TrendingMetrics,
  weights: TrendingWeights = DEFAULT_TRENDING_WEIGHTS,
  scaling: TrendingScaling = DEFAULT_TRENDING_SCALING
): TrendingBreakdown {
  // 1. Recent volume — saturating so size has diminishing returns.
  const volume = saturate(m.recentVolumeUsd, scaling.volumeMidpointUsd);

  // 2. Unique buyers — breadth of demand, also saturating.
  const buyers = saturate(m.uniqueBuyers, scaling.buyersMidpoint);

  // 3. Buy/sell pressure — net flow in [-1, 1] mapped to [0, 1]. All-buys
  //    → 1, balanced → 0.5, all-sells → 0.
  const totalTx = m.buys + m.sells;
  const net = totalTx > 0 ? (m.buys - m.sells) / totalTx : 0;
  const pressure = clamp01(0.5 + 0.5 * net);

  // 4. Momentum / acceleration — recent vs prior sub-window volume. A flat
  //    token (ratio 1×) sits at 0.5; accelerating tokens climb, decelerating
  //    ones fall. Saturating so a 10× spike doesn't run away.
  const accel =
    m.volumePrevUsd > 0
      ? m.volumeNowUsd / m.volumePrevUsd
      : m.volumeNowUsd > 0
        ? 2 // brand-new flow with no prior window reads as accelerating
        : 0;
  const momentum = saturate(accel, 1);

  // 5. Newness — exponential decay so fresh launches get a small, fading
  //    edge. `0.5 ^ (age / halfLife)`: age 0 → 1, age = halfLife → 0.5.
  const newness = clamp01(
    Math.pow(0.5, Math.max(0, m.ageMinutes) / scaling.newnessHalfLifeMin)
  );

  // Activity gate — a token with no recent flow at all can't be "trending",
  // regardless of how new it is.
  if (m.recentVolumeUsd <= 0 && m.uniqueBuyers <= 0 && totalTx <= 0) {
    return { volume, buyers, pressure, momentum, newness, score: 0 };
  }

  const weightSum =
    weights.volume +
    weights.buyers +
    weights.pressure +
    weights.momentum +
    weights.newness || 1;

  const weighted =
    weights.volume * volume +
    weights.buyers * buyers +
    weights.pressure * pressure +
    weights.momentum * momentum +
    weights.newness * newness;

  const score = clamp01(weighted / weightSum) * 100;

  return { volume, buyers, pressure, momentum, newness, score };
}

/**
 * Calculate a 0..100 "Trending Now" score for one token.
 *
 * Higher = hotter right now. Blends recent volume, unique buyers, net buy
 * pressure, acceleration, and a small newness boost (see the factor weights
 * in `DEFAULT_TRENDING_WEIGHTS`).
 *
 * @param metrics  Per-token signals (see `trendingMetricsFromEntry`).
 * @param weights  Optional factor weights — override to rebalance.
 * @param scaling  Optional saturation/decay tunables.
 */
export function calculateTrendingScore(
  metrics: TrendingMetrics,
  weights: TrendingWeights = DEFAULT_TRENDING_WEIGHTS,
  scaling: TrendingScaling = DEFAULT_TRENDING_SCALING
): number {
  return trendingBreakdown(metrics, weights, scaling).score;
}

/* ── Adapter: TerminalEntry → TrendingMetrics ────────────────────────────
 * Maps our card data into the metrics shape. Fields the trade indexer
 * already gives us are used directly (`vol5mUsd`, `trades`, launch time).
 * With the viewer's demo switch ON the rest (unique buyers, buy/sell split,
 * prior-window volume) are derived deterministically from the mint so the
 * ranking is STABLE across renders. With it OFF nothing is invented: the
 * unknown signals take values that rank every token alike (every trade a
 * buyer, an even buy/sell split, a flat window), so only real fields order
 * the rail. Replace both with real indexer fields when available — the
 * scoring math above does not change. */

/** Tiny deterministic hash → unit interval [0, 1) for a given salt. */
function seed(mint: string, salt: number): number {
  let h = 2166136261 ^ salt;
  for (let i = 0; i < mint.length; i++) {
    h ^= mint.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0) / 0xffffffff;
}

export function trendingMetricsFromEntry(
  entry: TerminalEntry,
  demo: boolean,
  nowMs: number = Date.now()
): TrendingMetrics {
  const mint = entry.launch.mint;

  // Real-ish: trailing 5-min volume + recent trade count.
  const recentVolumeUsd = Math.max(0, entry.vol5mUsd);
  const trades = Math.max(0, entry.trades);

  let uniqueBuyers: number;
  let buys: number;
  let sells: number;
  const volumeNowUsd = recentVolumeUsd;
  let volumePrevUsd: number;
  if (demo) {
    // Mock-derived (swap for indexer fields):
    //  • unique buyers ≈ 45–80% of trades (some wallets trade repeatedly).
    uniqueBuyers = Math.round(trades * (0.45 + 0.35 * seed(mint, 11)));
    //  • buy/sell split — buy ratio 40–75% of trades.
    const buyRatio = 0.4 + 0.35 * seed(mint, 23);
    buys = Math.round(trades * buyRatio);
    sells = Math.max(0, trades - buys);
    //  • acceleration — prior window implied by a seeded ratio 0.5–2.2×.
    const accelFactor = 0.5 + 1.7 * seed(mint, 37);
    volumePrevUsd = accelFactor > 0 ? recentVolumeUsd / accelFactor : 0;
  } else {
    // Not indexed yet, so not invented: neutral for every token alike.
    uniqueBuyers = trades;
    buys = trades / 2;
    sells = trades / 2;
    volumePrevUsd = recentVolumeUsd;
  }

  // Age from the launch timestamp.
  const launchedMs = new Date(entry.launch.launchedAt).getTime();
  const ageMinutes = Number.isFinite(launchedMs)
    ? Math.max(0, (nowMs - launchedMs) / 60_000)
    : 0;

  return {
    recentVolumeUsd,
    uniqueBuyers,
    buys,
    sells,
    volumeNowUsd,
    volumePrevUsd,
    ageMinutes,
  };
}

/** Convenience: score a TerminalEntry directly. `demo` is the viewer's demo
 *  switch (see trendingMetricsFromEntry). */
export function trendingScoreForEntry(
  entry: TerminalEntry,
  demo: boolean,
  weights?: TrendingWeights,
  scaling?: TrendingScaling,
  nowMs?: number
): number {
  return calculateTrendingScore(
    trendingMetricsFromEntry(entry, demo, nowMs),
    weights,
    scaling
  );
}

/** Rank a list of entries by Trending Score, highest first. Returns a new
 *  array; does not mutate the input. Pass a single `nowMs` so every token
 *  is aged against the same clock tick. `demo` is the viewer's demo switch:
 *  off, only real fields order the list (see trendingMetricsFromEntry). */
export function rankEntriesByTrending(
  entries: TerminalEntry[],
  demo: boolean,
  weights?: TrendingWeights,
  scaling?: TrendingScaling,
  nowMs: number = Date.now()
): TerminalEntry[] {
  return entries
    .map((e) => ({
      e,
      s: trendingScoreForEntry(e, demo, weights, scaling, nowMs),
    }))
    .sort((a, b) => b.s - a.s)
    .map((x) => x.e);
}
