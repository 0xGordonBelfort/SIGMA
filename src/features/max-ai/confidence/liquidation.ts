// LIQUIDATIONS in the Confidence score: cascade logic (founder, 2026-11-28).
//
// THE CROWDED SIDE GETS HUNTED. Within the timeframe's reach of price the
// long liquidations (they sit below price) are weighed against the short
// liquidations (above). If longs dominate heavily the read leans SHORT (price
// is drawn down into the long pool); if shorts dominate, LONG. A pool smaller
// than the timeframe's threshold is not meaningful and the signal is neutral:
// $20M on the daily, $100M on the weekly (TF_LIQUIDITY).
//
// THE PATH. Clustered stops sit just beyond support and resistance. The hunt
// target is the largest cluster on the crowded side past the nearest
// higher-timeframe level (or anywhere within reach when no level was read):
// the model expects price to sweep it before reversing. ENTRY IS NOT THE
// BOUNCE; ENTRY IS THE HUNT INTO IT: an entry at or beyond the hunt target
// takes the reversal's side (a long placed into the long pool, a short into
// the short pool), while an entry short of it is early and takes the hunt's.
//
// The map is Sigma's estimate (core/liquidation.ts), never real positions.
import type { LiquidationCluster, LiquidationMap } from "../core/analysisTypes";
import { formatLiquidationUsd } from "../core/liquidation";
import { HTF_LABEL, TF_LIQUIDITY, type ConfidenceTf } from "./timeframes";
import type { LevelsRead, Side, Strength } from "./types";

/** One side dominates "heavily" at this ratio… */
export const CROWD_HEAVY = 1.5;
/** …and the lean is at full strength by this one. */
export const CROWD_FULL = 3;
/** An entry within this share of price of the hunt target is AT it. */
export const HUNT_AT_PCT = 0.0025;

export interface HuntTarget {
  side: "long" | "short";
  price: number;
  usd: number;
  /** The level it sits beyond, when one was read. */
  beyond: { kind: "support" | "resistance"; price: number } | null;
}

export interface LiquidationSignal {
  strength: Strength | null;
  longUsd: number;
  shortUsd: number;
  /** Long ÷ short, or null when either side is empty. */
  ratio: number | null;
  crowded: "long" | "short" | null;
  hunt: HuntTarget | null;
  /** True when the entry is at or beyond the hunt target. */
  entryInHunt: boolean;
  detail: string;
}

const fmt = (n: number) => (Math.abs(n) >= 100 ? n.toFixed(0) : Math.abs(n) >= 1 ? n.toFixed(2) : n.toPrecision(3));
const ratioText = (r: number) => `${r >= 10 ? r.toFixed(0) : r.toFixed(1)} to 1`;

export function readLiquidations(
  map: LiquidationMap | null | undefined,
  tf: ConfidenceTf,
  levels: LevelsRead | null,
  entry?: { side: Side; price: number }
): LiquidationSignal {
  const empty = { longUsd: 0, shortUsd: 0, ratio: null, crowded: null, hunt: null, entryInHunt: false } as const;
  if (!map || !(map.markPx > 0)) return { ...empty, strength: null, detail: "No liquidation levels for this market." };
  const { reachPct, minUsd } = TF_LIQUIDITY[tf];
  const reach = Math.min(reachPct, map.windowPct);
  const lo = map.markPx * (1 - reach / 100);
  const hi = map.markPx * (1 + reach / 100);
  const ok = (c: LiquidationCluster) => Number.isFinite(c.usd) && c.usd > 0 && Number.isFinite(c.price);
  const longs = map.clusters.filter((c) => ok(c) && c.side === "long" && c.price >= lo && c.price < map.markPx);
  const shorts = map.clusters.filter((c) => ok(c) && c.side === "short" && c.price <= hi && c.price > map.markPx);
  const longUsd = longs.reduce((s, c) => s + c.usd, 0);
  const shortUsd = shorts.reduce((s, c) => s + c.usd, 0);
  const ratio = longUsd > 0 && shortUsd > 0 ? longUsd / shortUsd : null;
  const within = `within ${reach}% of price`;
  if (Math.max(longUsd, shortUsd) < minUsd)
    return {
      ...empty,
      longUsd,
      shortUsd,
      ratio,
      strength: 0,
      detail: `Liquidation pools ${within} are under ${formatLiquidationUsd(minUsd)} on either side: not meaningful on this timeframe.`,
    };
  // Crowding: longs over shorts (or the reverse) past CROWD_HEAVY.
  const longHeavy = shortUsd === 0 ? longUsd > 0 : longUsd >= CROWD_HEAVY * shortUsd;
  const shortHeavy = longUsd === 0 ? shortUsd > 0 : shortUsd >= CROWD_HEAVY * longUsd;
  const crowded = longHeavy ? "long" : shortHeavy ? "short" : null;
  if (!crowded)
    return {
      ...empty,
      longUsd,
      shortUsd,
      ratio,
      strength: 0,
      detail: `Long and short liquidations ${within} are close to even (${formatLiquidationUsd(longUsd)} long, ${formatLiquidationUsd(shortUsd)} short): no crowded side to hunt.`,
    };
  const r = crowded === "long" ? (shortUsd > 0 ? longUsd / shortUsd : Infinity) : longUsd > 0 ? shortUsd / longUsd : Infinity;
  const size = Number.isFinite(r) ? Math.min(1, (r - 1) / (CROWD_FULL - 1)) : 1;
  // Longs crowded: hunted downward (bearish). Shorts crowded: upward.
  const crowd = crowded === "long" ? -size : size;
  // The hunt target: the largest crowded-side cluster beyond the nearest level.
  const level = crowded === "long" ? levels?.support ?? null : levels?.resistance ?? null;
  const pool = crowded === "long" ? longs : shorts;
  const beyondLevel = level ? pool.filter((c) => (crowded === "long" ? c.price < level.price : c.price > level.price)) : [];
  const candidates = beyondLevel.length > 0 ? beyondLevel : pool;
  const top = candidates.reduce<LiquidationCluster | null>((best, c) => (!best || c.usd > best.usd ? c : best), null);
  const hunt: HuntTarget | null = top
    ? {
        side: crowded,
        price: top.price,
        usd: top.usd,
        beyond: level && beyondLevel.length > 0 ? { kind: crowded === "long" ? "support" : "resistance", price: level.price } : null,
      }
    : null;
  // Entry at or beyond the hunt target (in the hunt's direction): the
  // reversal's side. Short of it: the hunt's side.
  const tol = map.markPx * HUNT_AT_PCT;
  const entryInHunt =
    entry != null && hunt != null && (crowded === "long" ? entry.price <= hunt.price + tol : entry.price >= hunt.price - tol);
  const strength = entryInHunt ? -crowd : crowd;
  const crowdText = `${crowded === "long" ? "Longs" : "Shorts"} are crowded: ${formatLiquidationUsd(crowded === "long" ? longUsd : shortUsd)} of ${crowded} liquidations ${within} against ${formatLiquidationUsd(crowded === "long" ? shortUsd : longUsd)} of ${crowded === "long" ? "short" : "long"} (${Number.isFinite(r) ? ratioText(r) : "one-sided"}). The crowded side gets hunted, so it leans ${crowded === "long" ? "down" : "up"}.`;
  // The hunt target is named as a pool, never forecast as a sweep. Past a
  // level it is the largest pool PAST that level, said so.
  const huntPool = hunt ? `${formatLiquidationUsd(hunt.usd)} near ${fmt(hunt.price)}` : "";
  const huntText = !hunt
    ? ""
    : hunt.beyond
      ? ` Hunt target: the largest ${crowded} pool past the ${HTF_LABEL[levels!.tf]} ${hunt.beyond.kind} at ${fmt(hunt.beyond.price)}, ${huntPool}.`
      : ` Hunt target: the largest ${crowded} pool, ${huntPool}.`;
  // In the cascade logic the reversal runs against the crowded side: up when
  // longs are hunted, down when shorts are. An entry at the hunt on that side
  // is on the reversal's side; one on the other side is against it. Worded as
  // the model's reading, never as an event to come.
  const reversalSide = (crowded === "long") === (entry?.side === "buy");
  const entryWord = entry?.side === "buy" ? "long" : "short";
  const entryText = !entry || !hunt
    ? ""
    : entryInHunt
      ? reversalSide
        ? ` This ${entryWord}'s entry is at the hunt, on the side the cascade logic reads for the reversal.`
        : ` This ${entryWord}'s entry is at the end of the hunt, against the side the cascade logic reads for the reversal.`
      : reversalSide
        ? ` This ${entryWord} is early: entry is the hunt into ${fmt(hunt.price)}, not the bounce before it.`
        : "";
  return { strength, longUsd, shortUsd, ratio, crowded, hunt, entryInHunt, detail: `${crowdText}${huntText}${entryText}` };
}
