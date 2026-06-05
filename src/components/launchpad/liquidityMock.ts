// Mock data for the Sigma Liquidity section (Phase 1 — UI only).
//
// Pools are derived deterministically from the GRADUATED terminal tokens
// (only graduated tokens have a Sigma AMM pool), so the Liquidity tables
// stay consistent with the board. User positions are a stable seeded subset.
// These shapes mirror the planned LiquidityPool / LiquidityPosition Prisma
// models, so Phase 2 can swap mock → real API data with no UI changes.

import { terminalColumns } from "./terminalData";

export type LiquidityQuote = "SOL" | "USDC";
export type LiquidityTab = "explore" | "positions";

/** AMM engine backing a pool. STANDARD = constant-product, full-range,
 *  fungible LP token (what tokens graduate into). CONCENTRATED = CLMM with
 *  tick ranges + per-position NFTs (opened by LPs after graduation). The
 *  shapes are CLMM-aware from day one so Phase 2b is additive, not a rewrite. */
export type AmmPoolType = "STANDARD" | "CONCENTRATED";

/** Supported fee tiers, in basis points. 4 = 0.04% (stable pairs),
 *  25 = 0.25% (standard), 100 = 1.00% (volatile / meme). */
export type FeeTier = 4 | 25 | 100;

export const FEE_TIERS: FeeTier[] = [4, 25, 100];

/** "0.04%" / "0.25%" / "1%" — trims trailing zeros for the 1% tier. */
export function formatFeeTier(bps: number): string {
  const pct = bps / 100;
  return `${pct % 1 === 0 ? pct.toFixed(0) : String(pct)}%`;
}

/** Tick spacing per fee tier — mirrors CLMM conventions (tighter fee → tighter
 *  ticks). Used by CONCENTRATED pools/positions. */
export function tickSpacingForTier(bps: FeeTier): number {
  switch (bps) {
    case 4:
      return 1;
    case 25:
      return 10;
    case 100:
      return 60;
  }
}

/** Coarse asset class of the base token — drives the LSTs / Stables filter
 *  chips. "lst" = liquid-staking token, "stable" = stablecoin, "token" =
 *  everything else (memes / regular tokens). */
export type AssetClass = "lst" | "stable" | "token";

export interface SigmaPool {
  id: string;
  mint: string;
  ticker: string;
  name: string;
  emoji: string;
  imageUrl: string | null;
  /** Quote asset the token is paired against. */
  quote: LiquidityQuote;
  /** Coarse base-asset class (LST / stable / token). */
  assetClass: AssetClass;
  /** Pool swap fee in basis points (4 | 25 | 100). */
  feeBps: FeeTier;
  /** Which AMM engine backs this pool. */
  poolType: AmmPoolType;
  /** The headline pool for this pair (one per pair in the main table). */
  isCanonical: boolean;
  /** CONCENTRATED only — tick spacing derived from the fee tier. */
  tickSpacing?: number;
  tvlUsd: number;
  volume24hUsd: number;
  fees24hUsd: number;
  /** Annualized %, from 24h fees × 365 / TVL. */
  apr: number;
}

export interface SigmaPosition {
  pool: SigmaPool;
  /** Current USD value of the LP stake. */
  myValueUsd: number;
  /** Cost basis (what was deposited). */
  depositedUsd: number;
  feesEarnedUsd: number;
  /** Share of the pool, %. */
  sharePct: number;
  /** Net P&L (value − deposited + fees), USD. */
  pnlUsd: number;
  apr: number;
  /* ── CONCENTRATED-only (undefined for STANDARD full-range stakes) ── */
  /** Lower bound of the position's price range (quote per base). */
  rangeLowerPrice?: number;
  /** Upper bound of the position's price range. */
  rangeUpperPrice?: number;
  /** Whether the current price sits inside the range (still earning fees). */
  inRange?: boolean;
}

/* ── Deterministic seeds ─────────────────────────────────────────── */

function seed(s: string, salt: number): number {
  let h = 2166136261 ^ salt;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0) / 0xffffffff;
}

function range(s: string, salt: number, min: number, max: number): number {
  return min + seed(s, salt) * (max - min);
}

/** Deterministic fee-tier assignment mirroring the graduation classifier:
 *  USDC pairs skew toward the stable/standard tiers, SOL pairs (mostly
 *  volatile memes) skew toward 0.25% / 1%. */
function pickFeeTier(mint: string, quote: LiquidityQuote): FeeTier {
  const s = seed(mint, 11);
  if (quote === "USDC") {
    if (s < 0.22) return 4; // stable-ish USDC pair
    if (s < 0.7) return 25; // standard
    return 100; // volatile
  }
  // SOL-quoted — predominantly volatile launchpad tokens.
  if (s < 0.55) return 100;
  if (s < 0.92) return 25;
  return 4;
}

/** Most pools are STANDARD (full-range) — what tokens graduate into. A subset
 *  have a CONCENTRATED (CLMM) pool opened by LPs after price stabilized. */
function pickPoolType(mint: string): AmmPoolType {
  return seed(mint, 12) > 0.68 ? "CONCENTRATED" : "STANDARD";
}

/** Deterministic base-asset class so the LSTs / Stables filter chips have
 *  members. ~16% LST, ~16% stable, the rest regular tokens/memes. */
function pickAssetClass(mint: string): AssetClass {
  const s = seed(mint, 21);
  if (s < 0.16) return "lst";
  if (s < 0.32) return "stable";
  return "token";
}

/* ── Pools ───────────────────────────────────────────────────────── */

let POOLS: SigmaPool[] | null = null;

export function getSigmaPools(): SigmaPool[] {
  if (POOLS) return POOLS;
  const graduated = terminalColumns("dex").graduated;
  POOLS = graduated
    .map((e): SigmaPool => {
      const mint = e.launch.mint;
      const quote: LiquidityQuote = seed(mint, 1) > 0.42 ? "SOL" : "USDC";
      const tvlUsd = Math.max(
        8_000,
        Math.round(e.launch.marketCapUsd * (0.03 + seed(mint, 2) * 0.1))
      );
      const volume24hUsd = Math.max(1_000, Math.round(e.launch.volumeUsd24h));
      const feeBps = pickFeeTier(mint, quote);
      const poolType = pickPoolType(mint);
      const fees24hUsd = Math.round((volume24hUsd * feeBps) / 10_000);
      const apr = tvlUsd > 0 ? ((fees24hUsd * 365) / tvlUsd) * 100 : 0;
      return {
        id: `${mint}-${feeBps}-${poolType}`,
        mint,
        ticker: e.launch.ticker,
        name: e.launch.name,
        emoji: e.launch.emoji,
        imageUrl: e.launch.imageUrl ?? null,
        quote,
        assetClass: pickAssetClass(mint),
        feeBps,
        poolType,
        // One pool per pair in the mock, so each is its pair's canonical pool.
        isCanonical: true,
        tickSpacing:
          poolType === "CONCENTRATED" ? tickSpacingForTier(feeBps) : undefined,
        tvlUsd,
        volume24hUsd,
        fees24hUsd,
        apr,
      };
    })
    .sort((a, b) => b.volume24hUsd - a.volume24hUsd);
  return POOLS;
}

/* ── Positions (the user's stakes) ───────────────────────────────── */

let POSITIONS: SigmaPosition[] | null = null;

export function getSigmaPositions(): SigmaPosition[] {
  if (POSITIONS) return POSITIONS;
  POSITIONS = getSigmaPools()
    .filter((p) => seed(p.mint, 7) > 0.5)
    .slice(0, 6)
    .map((pool): SigmaPosition => {
      const myValueUsd = Math.round(
        range(pool.mint, 8, 180, Math.min(pool.tvlUsd * 0.35, 46_000))
      );
      const depositedUsd = Math.round(myValueUsd * (0.82 + seed(pool.mint, 9) * 0.24));
      const feesEarnedUsd = Math.round(myValueUsd * (0.02 + seed(pool.mint, 10) * 0.13));
      const sharePct = pool.tvlUsd > 0 ? (myValueUsd / pool.tvlUsd) * 100 : 0;
      const pnlUsd = myValueUsd - depositedUsd + feesEarnedUsd;

      // CONCENTRATED stakes carry a price range + an in/out-of-range flag
      // (full-range STANDARD stakes leave these undefined). The synthetic
      // "current price" is normalized to 1.0; the band widens with the fee
      // tier (volatile tiers get a wider range).
      let rangeLowerPrice: number | undefined;
      let rangeUpperPrice: number | undefined;
      let inRange: boolean | undefined;
      if (pool.poolType === "CONCENTRATED") {
        const halfWidth =
          pool.feeBps === 4 ? 0.06 : pool.feeBps === 25 ? 0.22 : 0.55;
        rangeLowerPrice = Number((1 - halfWidth).toFixed(4));
        rangeUpperPrice = Number((1 + halfWidth).toFixed(4));
        inRange = seed(pool.mint, 13) > 0.25; // ~75% currently in range
      }

      return {
        pool,
        myValueUsd,
        depositedUsd,
        feesEarnedUsd,
        sharePct,
        pnlUsd,
        apr: pool.apr,
        rangeLowerPrice,
        rangeUpperPrice,
        inRange,
      };
    });
  return POSITIONS;
}

/* ── Summary ─────────────────────────────────────────────────────── */

export function getLiquiditySummary(pools: SigmaPool[] = getSigmaPools()): {
  tvlUsd: number;
  volume24hUsd: number;
} {
  return pools.reduce(
    (acc, p) => ({
      tvlUsd: acc.tvlUsd + p.tvlUsd,
      volume24hUsd: acc.volume24hUsd + p.volume24hUsd,
    }),
    { tvlUsd: 0, volume24hUsd: 0 }
  );
}

export function getPositionsSummary(positions: SigmaPosition[] = getSigmaPositions()): {
  valueUsd: number;
  feesEarnedUsd: number;
  weightedApr: number;
} {
  const valueUsd = positions.reduce((a, p) => a + p.myValueUsd, 0);
  const feesEarnedUsd = positions.reduce((a, p) => a + p.feesEarnedUsd, 0);
  const weightedApr =
    valueUsd > 0
      ? positions.reduce((a, p) => a + p.apr * p.myValueUsd, 0) / valueUsd
      : 0;
  return { valueUsd, feesEarnedUsd, weightedApr };
}
