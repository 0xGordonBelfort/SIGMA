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
}

/** A liquidity-provider position in a graduated AMM pool. */
export interface LpPositionVM {
  poolId: string;
  ticker: string;
  /** "r,g,b" tint for the paired avatar stack. */
  colorRgb: string;
  valueUsd: number;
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

/** Kind of activity row — selects the leading icon + accent. */
export type ActivityKind =
  | "buy"
  | "sell"
  | "add_liquidity"
  | "remove_liquidity"
  | "vault_scan"
  | "diamond_buy"
  | "diamond_sell";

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
  /** Overall 24h portfolio change, percent (demo until the read layers land). */
  change24hPct: number;
  /** True when the holdings / LP / activity sections are demo fallback rather than
   *  the user's real on-chain positions. Surfaces a small "Preview data" chip. */
  demo: boolean;
}
