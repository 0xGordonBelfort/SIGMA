// View-model types for the Portfolio page (/portfolio) — the user's wallet
// command centre: liquid balances, token holdings, LP positions, diamond
// collectibles, and a unified activity log. Shape-first (like lib/diamonds/types):
// presentational components consume these VMs; the server shell fills them from
// real data where it's wired today and from the demo fallback otherwise.
import type { DiamondTier } from "@/lib/diamonds/tiers";

/** Lifecycle phase of a held token — drives the coloured badge on a holding row. */
export type TokenPhase = "presale" | "live" | "graduated";

/** A single fungible token position in the holdings list. */
export interface TokenHoldingVM {
  mint: string;
  ticker: string;
  name: string;
  /** Token logo; null falls back to the tinted initials avatar. */
  logoUrl: string | null;
  /** "r,g,b" tint for the fallback avatar (no Tailwind purge concerns). */
  colorRgb: string;
  /** Human balance, already formatted (e.g. "1.24M" / "contributed 2.0 ◎"). */
  balanceLabel: string;
  phase: TokenPhase;
  priceUsd: number;
  valueUsd: number;
  change24hPct: number;
  /** What the position cost, in USD. OPTIONAL and undefined on the real path:
   *  no cost-basis source exists (the holdings route enumerates balances, not
   *  fills), so the P&L column HIDES rather than inventing an entry price. */
  costBasisUsd?: number;
  /** valueUsd − costBasisUsd. Undefined whenever costBasisUsd is. */
  pnlUsd?: number;
  /** pnlUsd ÷ costBasisUsd, as a percent. Undefined whenever costBasisUsd is. */
  pnlPct?: number;
  /** costBasisUsd ÷ the raw token balance — what one token cost on average.
   *
   *  ⚠️ DERIVED WHERE THE BALANCE IS STILL A NUMBER, not here. This VM only
   *  carries `balanceLabel`, a pre-formatted string ("84.0K tokens"), so the
   *  average cannot be recomputed downstream — the divisor is gone by the
   *  time a component sees the row.
   *
   *  Undefined exactly when costBasisUsd is, and for the same reason: the
   *  real holdings route enumerates BALANCES, not FILLS, so there is no entry
   *  price anywhere to average. It hides with the rest of the P&L column
   *  rather than inventing one. */
  avgEntryUsd?: number;
}

/** A liquidity-provider position in a graduated AMM pool. */
export interface LpPositionVM {
  poolId: string;
  ticker: string;
  /** "r,g,b" tint for the paired avatar stack. */
  colorRgb: string;
  /** USD value of the position. NULL when /api/portfolio/lp could not reach
   *  the SOL/USD oracle — the position is real, its dollar value is unknown.
   *  Renders "—" (lib/portfolio/format's formatUsd already maps null to an em
   *  dash) and makes the net-worth total unknown; never a fabricated $0. */
  valueUsd: number | null;
  /** Share of the pool, as a percent (e.g. 0.42). */
  sharePct: number;
  feesEarnedUsd: number;
  aprPct: number;
}

/** An owned collectible diamond cNFT. */
export interface CollectibleVM {
  id: string;
  tier: DiamondTier;
  serial: number;
}

/** Kind of activity row — selects the leading icon + accent.
 *
 *  The last four are EARNING rows (money arriving rather than a trade). The
 *  real activity route only ever emits "buy" / "sell" today, so these can only
 *  appear from the demo builder; they exist so the log reads like a creator's
 *  ledger instead of a pure trade blotter. Adding members is backwards
 *  compatible — nothing switches exhaustively on this union. */
export type ActivityKind =
  | "buy"
  | "sell"
  | "add_liquidity"
  | "remove_liquidity"
  | "vault_scan"
  | "diamond_buy"
  | "diamond_sell"
  | "super_chat"
  | "creator_fee"
  | "referral_claim"
  | "subscription";

/** A single row in the unified activity log. */
export interface ActivityVM {
  id: string;
  kind: ActivityKind;
  title: string;
  subtitle: string;
  /** Right-aligned amount label (e.g. "+1.24M $WOJAK"), or null. */
  amountLabel: string | null;
  /** Settled USD value, or null for non-financial rows (a scan). */
  valueUsd: number | null;
  /** Relative timestamp label, e.g. "2m" / "3h" / "1d". */
  at: string;
}

/** Aggregate cost basis + P&L across the holdings list. OPTIONAL for the same
 *  reason the per-position fields are: the real read layer cannot compute it,
 *  and the P&L card hides instead of asserting a made-up entry price. */
export interface PortfolioPnlVM {
  costBasisUsd: number;
  /** Current value − cost basis, summed over `tokens`. */
  unrealizedUsd: number;
  unrealizedPct: number;
  /** Lifetime P&L on positions already closed. */
  realizedUsd: number;
  /** Ticker of the best / worst open position by pnlPct. */
  bestTicker: string;
  worstTicker: string;
}

/** One income stream in the Rewards & earnings strip. */
export interface RewardStreamVM {
  key: string;
  label: string;
  amountUsd: number;
  /** Cadence the amount covers, e.g. "last 30 days" / "per month". */
  period: string;
  note: string;
  /** "r,g,b" accent for the tile's icon disc. */
  rgb: string;
}

/** Money the viewer EARNS (as opposed to holds). Mirrors the Creator Dashboard
 *  figure-for-figure — both read lib/portfolio/demoStory. OPTIONAL: no earnings
 *  aggregator exists, so the real path leaves it undefined and the strip hides. */
export interface PortfolioRewardsVM {
  /** Sum of the monthly-equivalent streams below. */
  totalUsd: number;
  streams: RewardStreamVM[];
}

/** The full Portfolio view model handed to PortfolioView. */
export interface PortfolioData {
  /** Viewer's Green Diamond balance (REAL — User.greenDiamonds). */
  greenDiamonds: number;
  /** SOL→USD reference price used to value the SOL leg of every USD figure. */
  solUsd: number;
  /** Demo liquid balances — the client overrides these with the live wallet
   *  snapshot (useSigmaWallet) when it's available. */
  liquid: { solAmount: number; usdcUsd: number };
  tokens: TokenHoldingVM[];
  lpPositions: LpPositionVM[];
  collectibles: CollectibleVM[];
  /** Lowest collectible floor across the user's tiers, in SOL (display flavour). */
  collectiblesFloorSol: number;
  /** Estimated USD value of the collectibles bag (drives the allocation slice). */
  collectiblesValueUsd: number;
  activity: ActivityVM[];
  /** Cost basis + P&L across `tokens`. Undefined on the real path. */
  pnl?: PortfolioPnlVM;
  /** Creator / referral / LP income. Undefined on the real path. */
  rewards?: PortfolioRewardsVM;
  /** Overall 24h portfolio change, percent (demo until the read layers land). */
  change24hPct: number;
  /** True when the holdings / LP / activity sections are demo fallback rather than
   *  the user's real on-chain positions. Surfaces a small "Preview data" chip. */
  demo: boolean;
}
