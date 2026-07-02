// View-model types for the Creator Dashboard (/dashboard) — a creator's personal
// management hub for the tokens they launched, their liquidity, Big Red Button
// settings, earnings, and other creator tools. Shape-first (like lib/portfolio +
// lib/diamonds): presentational components consume these VMs; the server shell
// fills them from real data where it's wired (the launches list via
// TokenLaunch.createdById) and from the demo fallback otherwise.

/** Lifecycle phase of a launched token — drives the coloured status badge. */
export type LaunchPhase = "presale" | "live" | "graduated";

export type LaunchKind = "FAIR_LAUNCH" | "PUMP_MAX";

/** The creator opt-in feature flags persisted on a launch (read-only post-launch). */
export interface LaunchFeatures {
  degenMode: boolean;
  whitelist: boolean;
  goldenHour: boolean;
  cashback: boolean;
  tokenizedAgent: boolean;
  bigRed: boolean;
}

/** Big Red Button state for a launch. Mirrors the on-chain configure_big_red
 *  surface (enabled / buyback_bps split / target) but is "captured intent" only —
 *  the program is not wired to the app yet, so nothing here fires on-chain. */
export interface BigRedState {
  enabled: boolean;
  /** Buyback share of each fire, 0..100 (complement = two-sided liquidity). */
  buybackPct: number;
  mode: "TARGET_MCAP" | "MANUAL";
  /** AUTO trigger target (USD market cap, the off-chain mirror). null = manual. */
  targetMcapUsd: number | null;
  /** Accrued buyback pot, in SOL (no real data source yet — demo). */
  potSol: number;
}

/** Post-graduation AMM pool snapshot for a launch (null pre-graduation). */
export interface PoolState {
  tvlUsd: number;
  feeTier: "STANDARD" | "LARGE";
  /** Creator-owned, withdrawable LP value (from post-grad adds / Big Red) — the
   *  initial graduation float is permanently locked and excluded. */
  myLpUsd: number;
}

/** One token the creator launched. */
export interface CreatorLaunchVM {
  mint: string;
  ticker: string;
  name: string;
  /** "r,g,b" tint for the fallback avatar. */
  colorRgb: string;
  phase: LaunchPhase;
  kind: LaunchKind;
  priceUsd: number | null;
  marketCapUsd: number;
  volume24hUsd: number;
  change24hPct: number;
  holderCount: number;
  /** Bonding-curve progress to graduation, percent (null once graduated). */
  graduationPct: number | null;
  raisedSol: number;
  graduationSol: number;
  features: LaunchFeatures;
  bigRed: BigRedState;
  /** Pool exists only post-graduation. */
  pool: PoolState | null;
}

/** Consolidated creator earnings. Sources are kept separate because their data
 *  quality differs sharply (see the Dashboard proposal). */
export interface CreatorEarningsVM {
  /** REAL: SuperChat creator share (75%). */
  superChatsUsd: number;
  /** REAL: prediction-market creator fee (1%, paid on resolve). */
  predictionFeesUsd: number;
  /** ESTIMATED: DEX swap creator fee (0.35%/0.05%) — paid to wallet, untracked
   *  in any DB, so this is volume × bps, not a ledger read. */
  dexFeesUsdEst: number;
  total: number;
}

/** The full Creator Dashboard view model handed to DashboardView. */
export interface DashboardData {
  launches: CreatorLaunchVM[];
  earnings: CreatorEarningsVM;
  /** True when the launches / earnings are demo fallback rather than the
   *  creator's real on-chain/DB data — surfaces a "Preview data" chip. */
  demo: boolean;
}
