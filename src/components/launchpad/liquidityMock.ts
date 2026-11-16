// Mock data for the Sigma Liquidity section (Phase 1 — UI only).
//
// Pools are derived deterministically from the GRADUATED terminal tokens
// (only graduated tokens have a Sigma AMM pool), so the Liquidity tables
// stay consistent with the board. User positions are a stable seeded subset.
// These shapes mirror the planned LiquidityPool / LiquidityPosition Prisma
// models, so Phase 2 can swap mock → real API data with no UI changes.

import { terminalColumns } from "./terminalData";
import { lpAprPct, resolveDexTier } from "@/lib/launchpad/fees";

export type LiquidityQuote = "SOL" | "USDC";
export type LiquidityTab = "explore" | "positions";

/** Supported fee tiers, in basis points. 4 = 0.04% (stable pairs),
 *  25 = 0.25% (standard), 100 = 1.00% (volatile / meme). */
export type FeeTier = 4 | 25 | 100;

export const FEE_TIERS: FeeTier[] = [4, 25, 100];

/** "0.04%" / "0.25%" / "1%" — trims trailing zeros for the 1% tier. */
export function formatFeeTier(bps: number): string {
  const pct = bps / 100;
  return `${pct % 1 === 0 ? pct.toFixed(0) : String(pct)}%`;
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
  /** Pool swap fee in basis points — a FeeTier (4 | 25 | 100) on the demo
   *  fixtures; on a REAL Sigma DEX pool the tier total the chain charges
   *  (130 standard / 30 large, computed from the pool's own reserves and the
   *  mint's supply — dexPoolDecode.poolIsLargeCap). */
  feeBps: number;
  /** The headline pool for this pair (one per pair in the main table). */
  isCanonical: boolean;
  tvlUsd: number;
  volume24hUsd: number;
  /** 24h fees that accrue to LPs (volume × lpFeeBps), USD. */
  fees24hUsd: number;
  /** Annualized %, from 24h LP fees × 365 / TVL. */
  apr: number;
  /** Token market cap (USD). On the demo fixtures it ESTIMATES the DEX fee
   *  tier; a real pool's tier comes from its reserves, never from this — see
   *  resolveDexTier in src/lib/launchpad/fees.ts. */
  marketCapUsd: number;
  /** LP's share of every trade, in bps, from the master model (20, the same
   *  at both market-cap tiers). The single source of truth for LP earnings. */
  lpFeeBps: number;
  /** Total DEX trading fee for this market-cap tier, in bps (130 / 30). */
  dexFeeBps: number;
}

/** A fixed SOL/USD figure for the DEMO liquidity fixtures below.
 *
 *  ⚠️ DO NOT USE THIS AS AN ORACLE FALLBACK. This docblock used to instruct
 *  "consumers render `price ?? MOCK_SOL_USD`", which is the exact expression
 *  useSolUsd.ts:11-13 names as the pattern the USD-first rules forbid, and
 *  usdDisplay.ts states the rule it breaks: oracle down → the figure is
 *  WITHHELD, never fabricated. Two live modules were giving opposite
 *  instructions; this is the one that was wrong.
 *
 *  When the live price is null the correct behaviour is an em-dash plus a
 *  disabled action — not a constant that silently reads as a real quote.
 *  This value exists only so the demo pool fixtures have a plausible
 *  number; getSigmaPools(demo) returns [] unless the viewer's demo switch is
 *  on, so nothing a real visitor sees renders it. */
export const MOCK_SOL_USD = 152;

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

/** Deterministic base-asset class so the LSTs / Stables filter chips have
 *  members. ~16% LST, ~16% stable, the rest regular tokens/memes. */
function pickAssetClass(mint: string): AssetClass {
  const s = seed(mint, 21);
  if (s < 0.16) return "lst";
  if (s < 0.32) return "stable";
  return "token";
}

/* ── Pools ───────────────────────────────────────────────────────── */

// The memo holds the DEMO build only — fixtures are the same for every demo
// viewer. A switch-off call never reads or writes it, so one viewer's answer
// can never serve the next one through this (SSR-shared) module.
let DEMO_POOLS: SigmaPool[] | null = null;
const NO_POOLS: SigmaPool[] = [];

/** EMPTY unless `demo` — the viewer's switch (useDemoMode() at the caller). */
export function getSigmaPools(demo: boolean): SigmaPool[] {
  // Pools are derived from the FIXTURE terminal dataset with seeded TVL /
  // APR / volume — entirely invented liquidity. Demo seam only: with the
  // switch off the surface shows its honest empty state instead of inviting
  // users to add liquidity to pools that do not exist.
  if (!demo) return NO_POOLS;
  if (DEMO_POOLS) return DEMO_POOLS;
  const graduated = terminalColumns("dex").graduated;
  DEMO_POOLS = graduated
    .map((e): SigmaPool => {
      const mint = e.launch.mint;
      const quote: LiquidityQuote = seed(mint, 1) > 0.42 ? "SOL" : "USDC";
      const tvlUsd = Math.max(
        8_000,
        Math.round(e.launch.marketCapUsd * (0.03 + seed(mint, 2) * 0.1))
      );
      // Daily volume as a realistic turnover fraction of TVL (5%–90%), so the
      // derived APR lands in a believable range rather than the runaway
      // numbers you'd get from treating raw board volume as pool volume.
      const turnover = 0.05 + seed(mint, 14) * 0.85;
      const volume24hUsd = Math.max(1_000, Math.round(tvlUsd * turnover));
      const feeBps = pickFeeTier(mint, quote);
      // LP economics come from the master revenue model (src/lib/launchpad/
      // fees.ts). These are DEMO FIXTURES with no pool to read, so the tier is
      // the market-cap estimate; LPs earn the `lp` slice of every trade (0.20%,
      // the same at both tiers), so the estimate cannot move an LP figure.
      const dexTier = resolveDexTier(e.launch.marketCapUsd);
      const lpFeeBps = dexTier.split.lp;
      const dexFeeBps = dexTier.totalBps;
      const fees24hUsd = Math.round((volume24hUsd * lpFeeBps) / 10_000);
      // Full-range LP APR via the canonical fees.ts formula (keeps the table,
      // modal, and positions all consistent with the fee config).
      const apr = lpAprPct(volume24hUsd, tvlUsd, lpFeeBps);
      return {
        id: `${mint}-${feeBps}`,
        mint,
        ticker: e.launch.ticker,
        name: e.launch.name,
        emoji: e.launch.emoji,
        imageUrl: e.launch.imageUrl ?? null,
        quote,
        assetClass: pickAssetClass(mint),
        feeBps,
        // One pool per pair in the mock, so each is its pair's canonical pool.
        isCanonical: true,
        tvlUsd,
        volume24hUsd,
        fees24hUsd,
        apr,
        marketCapUsd: e.launch.marketCapUsd,
        lpFeeBps,
        dexFeeBps,
      };
    })
    .sort((a, b) => b.volume24hUsd - a.volume24hUsd);
  return DEMO_POOLS;
}

/* ── Positions (the user's stakes) ───────────────────────────────── */

// Same rule as the pools memo: the demo build only.
let DEMO_POSITIONS: SigmaPosition[] | null = null;
const NO_POSITIONS: SigmaPosition[] = [];

/** EMPTY unless `demo`. Seeded off the demo pools — never a real stake. */
export function getSigmaPositions(demo: boolean): SigmaPosition[] {
  if (!demo) return NO_POSITIONS;
  if (DEMO_POSITIONS) return DEMO_POSITIONS;
  DEMO_POSITIONS = getSigmaPools(demo)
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

      return {
        pool,
        myValueUsd,
        depositedUsd,
        feesEarnedUsd,
        sharePct,
        pnlUsd,
        apr: pool.apr,
      };
    });
  return DEMO_POSITIONS;
}

/* ── Summary ─────────────────────────────────────────────────────── */

// No defaults: a default would call the getters without the viewer's switch.
export function getLiquiditySummary(pools: SigmaPool[]): {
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

export function getPositionsSummary(positions: SigmaPosition[]): {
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

/* ── REAL pools (graduated Sigma DEX launches) ───────────────────── */
//
// The demo fixtures above are behind the switch; with it off the Liquidity
// surface used to show nothing at all, so the token view's Add Liquidity
// button (?liquidityPool=<mint>) matched no row and the real
// dex.addLiquidity / removeLiquidity calls were unreachable. These builders
// turn a real launch row + its on-chain pool into the same SigmaPool shape,
// so the table, the modal and the positions tab need no second code path.

/** The slice of a serialized launch (/api/launchpad/live, /api/launchpad/[mint]) a pool row needs. */
export interface RealLaunchLite {
  mint: string;
  ticker: string;
  name: string;
  emoji?: string | null;
  imageUrl?: string | null;
  marketCapUsd: number;
  volumeUsd24h: number;
}

/** The on-chain facts of a Sigma DEX pool a row needs (DexPoolSnapshot subset). */
export interface RealPoolReserves {
  solReserves: bigint;
  /** The pool's fee tier, COMPUTED from its reserves and the mint's live
   *  supply (dexPoolDecode.poolIsLargeCap) — not the stored `large_cap` byte. */
  largeTier: boolean;
  /** True when ["pool_quote", mint] exists — reserves are NOT lamports then. */
  isQuotePool: boolean;
}

/** A SigmaPool for a real graduated launch. TVL is both legs at the SOL
 *  oracle (an AMM holds equal value on each side) and is 0 — never invented —
 *  when the oracle is down or the pool is quote-denominated (its reserves are
 *  the pair asset's units, not lamports). The fee tier is the one the CHAIN
 *  computes from the pool's reserves, not the market-cap estimate. */
export function poolFromLaunch(
  launch: RealLaunchLite,
  reserves: RealPoolReserves,
  solUsd: number | null
): SigmaPool {
  const dexTier = resolveDexTier(launch.marketCapUsd, reserves.largeTier);
  const lpFeeBps = dexTier.split.lp;
  const tvlUsd =
    !reserves.isQuotePool && solUsd != null && solUsd > 0
      ? (2 * Number(reserves.solReserves) * solUsd) / 1e9
      : 0;
  const volume24hUsd = launch.volumeUsd24h;
  return {
    id: launch.mint,
    mint: launch.mint,
    ticker: launch.ticker,
    name: launch.name,
    emoji: launch.emoji ?? "",
    imageUrl: launch.imageUrl ?? null,
    quote: "SOL",
    assetClass: "token",
    feeBps: dexTier.totalBps,
    isCanonical: true,
    tvlUsd,
    volume24hUsd,
    fees24hUsd: Math.round((volume24hUsd * lpFeeBps) / 10_000),
    apr: lpAprPct(volume24hUsd, tvlUsd, lpFeeBps),
    marketCapUsd: launch.marketCapUsd,
    lpFeeBps,
    dexFeeBps: dexTier.totalBps,
  };
}

/** One row of GET /api/portfolio/lp (LpPositionVM subset). */
export interface RealLpRow {
  poolId: string;
  valueUsd: number | null;
  sharePct: number;
}

/** A SigmaPosition for a real LP stake. Cost basis and fee accrual have no
 *  read layer yet (/api/portfolio/lp), so both are 0 and the P&L is the
 *  position's value alone — the table's value and share columns are real. */
export function positionFromLp(row: RealLpRow, pool: SigmaPool): SigmaPosition {
  const myValueUsd = row.valueUsd ?? 0;
  return {
    pool,
    myValueUsd,
    depositedUsd: myValueUsd,
    feesEarnedUsd: 0,
    sharePct: row.sharePct,
    pnlUsd: 0,
    apr: pool.apr,
  };
}
