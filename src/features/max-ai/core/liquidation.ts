// The liquidation-levels estimate and the positioning read. Pure: no React, no
// fetch, no clock — the same inputs always give the same map.
//
// Hyperliquid publishes NO liquidation feed, NO aggregate positions and NO
// long/short ratio, so nothing here is real positions. It is a MODEL built
// from open interest, where recent volume traded and the market's leverage
// tiers. This file must never present its output as observed data, never
// invent an input it was not given (missing input = null), and never word a
// sentence as an instruction: detection, not advice.
import type { Bar } from "../types";
import type { LiquidationCluster, LiquidationMap, PositioningSkew } from "./analysisTypes";

export interface MarginTier {
  /** USDC notional where the tier starts. */
  lowerBound: number;
  maxLeverage: number;
}

export interface LiquidationInput {
  /** Candles, `time` in unix SECONDS. */
  bars: Bar[];
  markPx: number;
  /** Open interest in BASE units, one-sided (every contract has a long and a short). */
  openInterest: number;
  maxLeverage: number;
  marginTiers: MarginTier[];
  /** Band either side of mark that the two pool totals cover, %. Default 10. */
  windowPct?: number;
  /** Bin width as % of mark. Default 0.25. */
  binPct?: number;
  /** Age at which a candle's volume counts half. Default 48. */
  halfLifeHours?: number;
}

/** THE ASSUMPTION AT THE HEART OF THE MODEL. Hyperliquid publishes no
 *  leverage distribution, so the share of open interest held at each leverage
 *  is assumed, not measured. "max" is the market's tier-0 max leverage and
 *  "half-max" half of it; the fixed values are clipped to that max and merged
 *  when they collide (a 5x market puts everything at 5x and 2.5x). The weights
 *  lean toward moderate leverage because the highest setting is available but
 *  rarely the typical one. Changing a weight moves every cluster, so the mix
 *  is shown verbatim in `map.assumptions`. Weights sum to 1. */
export const ASSUMED_LEVERAGE_MIX = [
  { leverage: "max", weight: 0.1 },
  { leverage: "half-max", weight: 0.2 },
  { leverage: 10, weight: 0.3 },
  { leverage: 5, weight: 0.25 },
  { leverage: 3, weight: 0.15 },
] as const;

/** One pool has to be this many times the other before the map calls a side.
 *  Inside it the difference is within what the leverage assumption alone
 *  could move, so the read is "balanced". */
export const HEAVIER_RATIO = 1.25;

/** |premium| at or beyond this reads as a lean. It is the clamp width in
 *  Hyperliquid's funding formula (F = P + clamp(interest − P, −0.0005,
 *  0.0005)): a premium inside ±0.05% is absorbed by the clamp and funding
 *  stays at the interest-rate component, so only beyond it is one side
 *  actually paying up to hold. */
export const PREMIUM_LEAN_THRESHOLD = 0.0005;

/** The fixed interest-rate component of hourly funding (0.01% per 8 hours).
 *  Funding sitting here says nothing about positioning. */
export const FUNDING_INTEREST_HOURLY = 0.0000125;

/** |hourly funding| below this prints as 0.0000%/h, so it is worded as flat
 *  and never read as one side paying: "paying 0.0000%" is a payment of
 *  nothing. */
export const FUNDING_FLAT_HOURLY = 0.0000005;

/** |premium| below this prints as 0.00%, so it is worded as "under 0.01%"
 *  rather than as a distance of zero. */
const PREMIUM_PRINT_FLOOR = 0.00005;

export const DEFAULT_WINDOW_PCT = 10;
export const DEFAULT_BIN_PCT = 0.25;
export const DEFAULT_HALF_LIFE_HOURS = 48;

const pos = (n: unknown): n is number => typeof n === "number" && Number.isFinite(n) && n > 0;

/** The mix resolved against one market: concrete leverages, duplicates merged. */
export function resolveLeverageMix(tier0MaxLeverage: number): { leverage: number; weight: number }[] {
  const merged = new Map<number, number>();
  for (const m of ASSUMED_LEVERAGE_MIX) {
    const raw =
      m.leverage === "max"
        ? tier0MaxLeverage
        : m.leverage === "half-max"
          ? tier0MaxLeverage / 2
          : m.leverage;
    const lev = Math.min(raw, tier0MaxLeverage);
    merged.set(lev, (merged.get(lev) ?? 0) + m.weight);
  }
  return [...merged.entries()]
    .map(([leverage, weight]) => ({ leverage, weight }))
    .sort((a, b) => b.leverage - a.leverage);
}

/** Hyperliquid's documented liquidation price, specialised to an isolated
 *  position opened at `leverage` (initial margin entry/L per unit):
 *    liq = price − side · margin_available / size / (1 − l · side)
 *  with l = 1 / MAINTENANCE_LEVERAGE and "the maintenance margin is half of
 *  the initial margin at max leverage", so l = 1 / (2 · tier-0 max leverage).
 *  Tier 0 is used because the modelled buckets are small per-account sizes. */
export function liquidationPrice(
  entry: number,
  leverage: number,
  side: "long" | "short",
  tier0MaxLeverage: number
): number {
  const l = 1 / (2 * tier0MaxLeverage);
  return side === "long"
    ? (entry * (1 - 1 / leverage)) / (1 - l)
    : (entry * (1 + 1 / leverage)) / (1 + l);
}

interface Prepared {
  markPx: number;
  openInterestUsd: number;
  tier0Max: number;
  mix: { leverage: number; weight: number }[];
  /** Entry price and its share of open interest (shares sum to 1). */
  entries: { price: number; share: number }[];
  windowPct: number;
  binPct: number;
  halfLifeHours: number;
  barsUsed: number;
}

function prepare(input: LiquidationInput): Prepared | null {
  const { bars, markPx, openInterest, maxLeverage, marginTiers } = input;
  const windowPct = input.windowPct ?? DEFAULT_WINDOW_PCT;
  const binPct = input.binPct ?? DEFAULT_BIN_PCT;
  const halfLifeHours = input.halfLifeHours ?? DEFAULT_HALF_LIFE_HOURS;
  if (!Array.isArray(bars) || bars.length === 0) return null;
  if (!pos(markPx) || !pos(openInterest) || !pos(maxLeverage)) return null;
  if (!pos(windowPct) || !pos(binPct) || !pos(halfLifeHours)) return null;
  // No tiers = no maintenance rate. The market's headline max leverage is NOT
  // substituted for it: a missing source stays missing.
  if (!Array.isArray(marginTiers) || marginTiers.length === 0) return null;
  const tier0 = [...marginTiers].sort((a, b) => a.lowerBound - b.lowerBound)[0];
  if (!pos(tier0.maxLeverage)) return null;
  const tier0Max = Math.min(tier0.maxLeverage, maxLeverage);

  // Age is measured from the newest candle, not the wall clock, so the model
  // stays pure and a stale snapshot is not silently decayed to nothing.
  let newest = -Infinity;
  for (const b of bars) if (Number.isFinite(b.time) && b.time > newest) newest = b.time;
  if (!Number.isFinite(newest)) return null;

  const raw: { price: number; w: number }[] = [];
  let total = 0;
  for (const b of bars) {
    if (!pos(b.high) || !pos(b.low) || !pos(b.close) || !pos(b.volume)) continue;
    if (!Number.isFinite(b.time)) continue;
    const ageHours = Math.max(0, newest - b.time) / 3600;
    const w = b.volume * Math.pow(0.5, ageHours / halfLifeHours);
    if (!(w > 0)) continue;
    raw.push({ price: (b.high + b.low + b.close) / 3, w });
    total += w;
  }
  // An overflowing weight total (or open interest × mark) would turn every
  // level's USD into NaN/Infinity; that is a missing input, not an empty map.
  if (raw.length === 0 || !(total > 0) || !Number.isFinite(total)) return null;
  if (!Number.isFinite(openInterest * markPx)) return null;

  return {
    markPx,
    openInterestUsd: openInterest * markPx,
    tier0Max,
    mix: resolveLeverageMix(tier0Max),
    entries: raw.map((r) => ({ price: r.price, share: r.w / total })),
    windowPct,
    binPct,
    halfLifeHours,
    barsUsed: raw.length,
  };
}

function levelsOf(p: Prepared): LiquidationCluster[] {
  const out: LiquidationCluster[] = [];
  for (const e of p.entries) {
    for (const m of p.mix) {
      // Both sides get the same weight: open longs and shorts are always
      // equal, so each side sums to the whole open interest.
      const usd = e.share * m.weight * p.openInterestUsd;
      out.push({ side: "long", usd, price: liquidationPrice(e.price, m.leverage, "long", p.tier0Max) });
      out.push({ side: "short", usd, price: liquidationPrice(e.price, m.leverage, "short", p.tier0Max) });
    }
  }
  return out;
}

/** Every modelled level BEFORE anything is dropped or binned: one per candle ×
 *  leverage × side. Each side sums to open interest × mark. Exposed so the
 *  self-check can assert that conservation; the card reads the map instead. */
export function modelLiquidationLevels(input: LiquidationInput): LiquidationCluster[] | null {
  const p = prepare(input);
  return p ? levelsOf(p) : null;
}

const fmtLev = (l: number) => `${Number.isInteger(l) ? l : l.toFixed(1)}x`;
const fmtShare = (f: number) => `${Math.round(f * 100)}%`;

/** Compact USD for the estimate, one decimal at most: "$1.6M", "$626K".
 *  The ONE formatter for every liquidation figure — the sentences here and
 *  the panel's bar and cluster rows — so the same pool never reads two ways
 *  on one card. Kept in this file so it stays import-free of the app (it runs
 *  under plain tsx in the self-check). */
export function formatLiquidationUsd(n: number): string {
  if (!Number.isFinite(n) || n < 0) return "not available";
  // Thresholds sit just under the unit so rounding never prints "$1000K".
  if (n >= 999.95e6) return `$${(n / 1e9).toFixed(1)}B`;
  if (n >= 999_500) return `$${(n / 1e6).toFixed(1)}M`;
  if (n >= 99_950) return `$${(n / 1e3).toFixed(0)}K`;
  if (n >= 999.5) return `$${(n / 1e3).toFixed(1)}K`;
  return `$${Math.round(n)}`;
}
const usd = formatLiquidationUsd;

export function buildLiquidationMap(input: LiquidationInput): LiquidationMap | null {
  const p = prepare(input);
  if (!p) return null;
  const { markPx, windowPct } = p;
  const binWidth = (markPx * p.binPct) / 100;
  const lowEdge = markPx * (1 - windowPct / 100);
  const highEdge = markPx * (1 + windowPct / 100);

  const bins = new Map<string, LiquidationCluster>();
  let longUsd = 0;
  let shortUsd = 0;
  // Mass dropped because price already crossed its level, and mass that has
  // no liquidation price at all (an unlevered long is only liquidated at 0).
  // Kept apart so the assumptions never call the second kind "crossed".
  const crossed = { long: 0, short: 0 };
  const noLevel = { long: 0, short: 0 };
  let usable = 0;
  for (const lv of levelsOf(p)) {
    if (!(lv.usd > 0) || !Number.isFinite(lv.usd)) continue;
    if (!Number.isFinite(lv.price) || lv.price <= 0) {
      noLevel[lv.side] += lv.usd;
      continue;
    }
    usable += 1;
    // A long level at or above mark, or a short level at or below it, would
    // already have been liquidated on the way here — it is not a pool ahead
    // of price. Dropped, not rescaled: the surviving mass is the estimate.
    if (lv.side === "long" ? lv.price >= markPx : lv.price <= markPx) {
      crossed[lv.side] += lv.usd;
      continue;
    }
    if (lv.side === "long") {
      if (lv.price >= lowEdge) longUsd += lv.usd;
    } else if (lv.price <= highEdge) shortUsd += lv.usd;
    // floor() keeps a long bin's centre strictly below mark and a short
    // bin's strictly above, so binning can never move a level across price.
    const idx = Math.floor((lv.price - markPx) / binWidth);
    const key = `${lv.side}:${idx}`;
    const bin = bins.get(key);
    if (bin) bin.usd += lv.usd;
    else bins.set(key, { side: lv.side, usd: lv.usd, price: markPx + (idx + 0.5) * binWidth });
  }

  // Nothing with a finite level and a finite size = the model had no usable
  // input. (Every level crossed is different: that is a real, empty estimate.)
  if (usable === 0) return null;

  const clusters = [...bins.values()].sort((a, b) => a.price - b.price);
  const biggest = (side: "long" | "short"): number | null => {
    let best: LiquidationCluster | null = null;
    for (const c of clusters) if (c.side === side && (!best || c.usd > best.usd)) best = c;
    return best ? best.price : null;
  };

  const larger = Math.max(longUsd, shortUsd);
  const smaller = Math.min(longUsd, shortUsd);
  const ratio = smaller > 0 ? larger / smaller : null;
  const heavier: LiquidationMap["heavier"] =
    larger <= 0 || (ratio !== null && ratio < HEAVIER_RATIO)
      ? "balanced"
      : longUsd > shortUsd
        ? "long"
        : "short";

  const oi = p.openInterestUsd;
  const mixLine = ASSUMED_LEVERAGE_MIX.map(
    (m) => `${typeof m.leverage === "number" ? fmtLev(m.leverage) : m.leverage} ${fmtShare(m.weight)}`
  ).join(", ");
  const resolvedLine = p.mix.map((m) => `${fmtLev(m.leverage)} ${fmtShare(m.weight)}`).join(", ");
  const assumptions = [
    `Entry prices are estimated from ${p.barsUsed} candles: each candle's typical price weighted by its volume, with a ${p.halfLifeHours}-hour half-life so older volume counts less.`,
    `Each side is scaled to the full open interest (${usd(oi)}). Open longs and shorts are always equal in size, so the map cannot show more longs than shorts.`,
    `Assumed leverage mix, not published by the test network: ${mixLine} of open interest. For this market that is ${resolvedLine}.`,
    `Liquidation prices use the test network's published liquidation formula for an isolated position, with maintenance margin at half the initial margin of the ${fmtLev(p.tier0Max)} tier.`,
    `Levels the price has already crossed are left out: an estimated ${fmtShare(crossed.long / oi)} of modelled longs and ${fmtShare(crossed.short / oi)} of modelled shorts.`,
    ...(noLevel.long > 0 || noLevel.short > 0
      ? [
          `Positions modelled without leverage have no liquidation price and are left out: an estimated ${fmtShare(noLevel.long / oi)} of modelled longs and ${fmtShare(noLevel.short / oi)} of modelled shorts.`,
        ]
      : []),
    `Cross-margin accounts are liquidated on whole-account equity, not per position, so the estimate overstates levels close to price.`,
    `Any difference between the two pools comes only from where volume traded relative to the current price.`,
  ];

  return {
    estimated: true,
    markPx,
    openInterestUsd: oi,
    windowPct,
    clusters,
    longUsd,
    shortUsd,
    heavier,
    ratio,
    largest: { long: biggest("long"), short: biggest("short") },
    assumptions,
  };
}

const pct = (fraction: number, digits: number) => `${(Math.abs(fraction) * 100).toFixed(digits)}%`;

/** Who is paying to hold, from Hyperliquid's own premium and funding. Not a
 *  head count and not a long/short ratio. Premium decides the lean (see
 *  PREMIUM_LEAN_THRESHOLD); funding decides it only when premium is absent,
 *  and then only when it has left the fixed interest-rate component.
 *
 *  Premium is an instantaneous reading and funding an averaged rate, so their
 *  signs can disagree. When they do the lean is "neutral": the two readings
 *  point opposite ways and neither side is clearly the one paying up. The
 *  sentence still states both facts. */
export function readPositioning(input: {
  premium: number | null;
  fundingHourly: number | null;
}): PositioningSkew {
  const premium = typeof input.premium === "number" && Number.isFinite(input.premium) ? input.premium : null;
  const fundingHourly =
    typeof input.fundingHourly === "number" && Number.isFinite(input.fundingHourly)
      ? input.fundingHourly
      : null;

  // +1 longs pay, −1 shorts pay, 0 flat (or unknown).
  const fundingSign =
    fundingHourly === null || Math.abs(fundingHourly) < FUNDING_FLAT_HOURLY ? 0 : Math.sign(fundingHourly);

  let lean: PositioningSkew["lean"] = "neutral";
  if (premium !== null) {
    if (premium >= PREMIUM_LEAN_THRESHOLD && fundingSign >= 0) lean = "long";
    else if (premium <= -PREMIUM_LEAN_THRESHOLD && fundingSign <= 0) lean = "short";
  } else if (fundingHourly !== null) {
    // Without premium, funding above the interest component means the premium
    // exceeded the clamp on the long side; negative funding means the same on
    // the short side.
    if (fundingHourly > FUNDING_INTEREST_HOURLY * 1.5) lean = "long";
    else if (fundingSign < 0) lean = "short";
  }

  const parts: string[] = [];
  if (fundingHourly !== null) {
    parts.push(
      fundingSign > 0
        ? `Longs are paying ${pct(fundingHourly, 4)}/h to hold`
        : fundingSign < 0
          ? `Shorts are paying ${pct(fundingHourly, 4)}/h to hold`
          : "Funding is flat"
    );
  }
  if (premium !== null) {
    // Hyperliquid's premium is measured from the impact bid/ask, not from the
    // mark: zero means the oracle sits between them, NOT that mark equals
    // oracle (the two routinely differ at premium 0). Worded as what it is.
    const clause =
      premium === 0
        ? "the oracle sits between the impact bid and ask (premium 0)"
        : Math.abs(premium) < PREMIUM_PRINT_FLOOR
          ? `the premium to the oracle is under 0.01% (${premium > 0 ? "above" : "below"})`
          : `the perp is priced ${pct(premium, 2)} ${premium > 0 ? "above" : "below"} the oracle`;
    parts.push(parts.length ? clause : clause.charAt(0).toUpperCase() + clause.slice(1));
  }
  const detail = parts.length
    ? `${parts.join("; ")}.`
    : "Premium and funding are not connected for this market.";

  return { premium, fundingHourly, lean, detail };
}

/** The directional read, worded as detection. Says where the larger estimated
 *  pool sits and what price has often done — never what to do, never "will". */
export function describeLiquidation(map: LiquidationMap): { headline: string; detail: string } {
  const w = `${map.windowPct}%`;
  const long = usd(map.longUsd);
  const short = usd(map.shortUsd);
  if (map.longUsd <= 0 && map.shortUsd <= 0) {
    return {
      headline: `No estimated liquidations within ${w} of price`,
      detail: `The model places no long or short liquidation levels within ${w} of the current price.`,
    };
  }
  if (map.heavier === "long") {
    return {
      headline: "Larger estimated liquidation pool is below price",
      detail: `An estimated ${long} of long liquidations sits within ${w} below price against an estimated ${short} of short liquidations above. Price has often been drawn toward the larger pool.`,
    };
  }
  if (map.heavier === "short") {
    return {
      headline: "Larger estimated liquidation pool is above price",
      detail: `An estimated ${short} of short liquidations sits within ${w} above price against an estimated ${long} of long liquidations below. Price has often been drawn toward the larger pool.`,
    };
  }
  return {
    headline: "Estimated liquidation pools are roughly balanced",
    detail: `An estimated ${long} of long liquidations sits within ${w} below price and an estimated ${short} of short liquidations within ${w} above. Neither pool is clearly larger.`,
  };
}
