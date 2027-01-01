import type { FeeChain } from "@/lib/launchpad/fees";
// View-model types for the Creator Dashboard (/dashboard) — a creator's personal
// management hub for the tokens they launched, their liquidity, Big Red Button
// settings, earnings, and other creator tools. Shape-first (like lib/portfolio +
// lib/diamonds): presentational components consume these VMs; the server shell
// fills them from real data where it's wired (the launches list via
// TokenLaunch.createdById) and from the demo fallback otherwise.

/** Lifecycle phase of a launched token — drives the coloured status badge. */
export type LaunchPhase = "presale" | "live" | "graduated";

export type LaunchKind = "FAIR_LAUNCH" | "PUMP_MAX";

/** The creator opt-in feature flags persisted on a launch (read-only post-launch).
 *
 *  RAW facts off the TokenLaunch row — never hashed. The creator leg is
 *  DIVIDED by the locked split `teamBps` / `devBps` / `holdersBps`
 *  (docs/fee-split-pivot-2026-10-11.md §6); Big Red redirects the dev share;
 *  `gold` / `goldenHour` are the LEGACY whole-leg Gold flags. The badge
 *  resolver (src/lib/launchpad/badges.ts) picks the one glyph (bigRed when
 *  armed, else Split when the row carries a split or the legacy Gold flag,
 *  else none — a legacy row with neither → "Plain") and the chips call it
 *  rather than reading the fields. */
export interface LaunchFeatures {
  degenMode: boolean;
  whitelist: boolean;
  /** LEGACY standalone Golden Hour card — read-only; the resolver reads it as
   *  the whole leg to holders so pre-pass rows keep their meaning. */
  goldenHour: boolean;
  /** The locked fee split, whole bps of the chain's creator leg. Absent on a
   *  row from before the pivot (and on the DEMO fixtures that predate it). */
  teamBps?: number;
  devBps?: number;
  holdersBps?: number;
  tokenizedAgent: boolean;
  bigRed: boolean;
  /** Gold — the merged Holders + Golden Hour contract. OPTIONAL only because
   *  the DEMO fixtures in lib/dashboard/demo.ts predate the field; the server
   *  fill (lib/dashboard/loadCreatorHub.ts) always sets it. undefined reads as false. */
  gold?: boolean;
  /** A MarketingCampaign row is attached to the launch. Optional for the same
   *  fixture reason; the server fill always sets it. */
  marketing?: boolean;
  /** Zero Capital (docs/zero-capital-launch-2026-11-06.md §8): the creator
   *  grant in BASE UNITS as a decimal string (`TokenLaunch.zeroCapGrant`,
   *  3e13 is past Number's safe range), or null for every other launch.
   *  Optional for the fixture reason; the server fill always sets it. The
   *  read-back (lib/dashboard/readBack.ts) names the contract "Zero Capital"
   *  for any present value and withholds Big Red arming, as the composer
   *  promised; the Zero Capital card reads the grant's live state off chain. */
  zeroCapGrant?: string | null;
  /** When the indexer saw the grant claimed (ISO); null while it sits in the
   *  vault. The chain's `ZeroCapGrant.claimed_at` is the authority. */
  zeroCapClaimedAt?: string | null;
}

/* ── Pre-launch marketing (the Managed lists box's Pre-launch tab) ─────────
 *
 * Founder, 2026-10-17: "The dashboard's existing managed-whitelist box gets a
 * Pre-Launch tab placed first … each contract the creator owns gets its own
 * sub-section for adding and removing participant wallets"
 * (docs/pre-launch-marketing-2026-10-17.md §3.6). Two shapes, read at two
 * different times, for one deploy-order reason. */

/** What the page load knows about a launch's campaign — PRE-EXISTING
 *  MarketingCampaign columns only.
 *
 *  ⚠️ NO `mode`, NO `hashtag`, AND THAT IS THE POINT. Both columns arrive with
 *  prisma/sql/2026-10-17-pre-launch-marketing.sql, which is hand-applied by the
 *  founder. loadCreatorHub feeds /portfolio — the busiest authenticated page —
 *  and a Prisma select naming a column the live database does not have fails
 *  the WHOLE query, so selecting them here would 500 /dashboard and /portfolio
 *  for every creator between this deploy and that SQL. The intent mode, the
 *  hashtag and the live chain state come from GET /api/launchpad/[mint]/
 *  pre-launch when the sub-section is opened (PreLaunchDetailVM below), and
 *  that one route is the place that guards the new columns. */
export interface PreLaunchCampaignVM {
  campaignId: string;
  ticker: string;
  /** Pre-launch marketing allocation, whole bps of supply (100–2000). */
  allocationBps: number;
  /** The registered threshold — five wallets per percent, 0 for Curated
   *  rows registered after the SQL. The chain's own value wins on the
   *  detail read. */
  thresholdWallets: number;
  /** MarketingCampaign.claimWindowSecs — the creator's window. */
  windowSeconds: number;
  /** ISO, or null until the poll has discovered the allocation on chain. */
  launchAt: string | null;
  claimEnd: string | null;
  status: "REGISTERED" | "FUNDED" | "CLOSED";
}

/** The founder's intended mode (MarketingCampaign.mode); CURATED is fixed at
 *  creation. The ENFORCED mode is the chain gate's (absent → OPEN). */
export type PreLaunchMode = "OPEN" | "WHITELIST" | "CURATED";
/** A member account's status, as the chain stores it and as the dashboard
 *  stages it. Absent on chain ⇔ CLEARED. */
export type PreLaunchMemberStatus = "APPROVED" | "REMOVED" | "CLEARED";

/** GET /api/launchpad/[mint]/pre-launch, as the dashboard reads it — the
 *  §3.5 route contract, parsed defensively by src/lib/dashboard/preLaunch.ts
 *  (`parsePreLaunchDetail`), so a field the route cannot fill reads as null
 *  ("not known"), never as a confident zero. */
export interface PreLaunchDetailVM {
  campaign: {
    id: string;
    /** The founder's INTENT. */
    mode: PreLaunchMode;
    hashtag: string | null;
    ticker: string;
    allocationBps: number;
    thresholdWallets: number;
    windowSeconds: number;
    launchAt: string | null;
    claimEnd: string | null;
    status: "REGISTERED" | "FUNDED" | "CLOSED";
    /** `allocation.founder` — the only wallet the program lets sign the
     *  switch, the list and the slices. null when the route could not read it. */
    founderWallet: string | null;
    /** The ENFORCED gate, read from the chain; null ⇔ absent ⇔ Open, v0. */
    gate: { mode: "OPEN" | "WHITELIST"; approvedCount: number; version: number } | null;
    /** Intent and enforced disagree — the poll publishes nothing until they do. */
    drift: null | "GATE_NOT_ON_CHAIN" | "GATE_MODE_DRIFT";
    /** The chain's latch. null = the route could not read the allocation. */
    thresholdMet: boolean | null;
    settled: boolean | null;
    /** The leaves the next farmed snapshot would publish (the meter's N). */
    wouldBeLeaves: number | null;
    /** Payable wallets the 2,048-leaf cap would leave out (farmed; §3.3
     *  "Size"). The route's addition to §3.5; null when it is not sent. */
    wouldBeCut: number | null;
    curated: {
      publishedVersion: number;
      publishedRoot: string | null;
      draftRoot: string | null;
      unpublished: boolean;
    } | null;
  };
  rows: PreLaunchRowVM[];
  /** Server-computed: the member writes that would make the chain match the
   *  staged list. The dashboard signs ONLY the ones whose wallet it displays
   *  (src/lib/dashboard/preLaunch.ts `memberWritesOnScreen`). */
  pendingMemberWrites: { wallet: string; status: PreLaunchMemberStatus }[];
}

export interface PreLaunchRowVM {
  wallet: string;
  userId: string | null;
  username: string | null;
  avatarUrl: string | null;
  /** Scored points in the latest pull (Open / Whitelist); null when unscored. */
  points: number | null;
  /** The dashboard's staged status (MarketingParticipant.status). */
  desired: PreLaunchMemberStatus | null;
  /** The member account on chain; null ⇔ absent ⇔ cleared. */
  onchain: PreLaunchMemberStatus | null;
  /** Curated: the slice, whole bps of SUPPLY. */
  sliceBps: number | null;
  /** Base units this wallet has claimed (a decimal string), null when none. */
  claimedRaw: string | null;
  source: string | null;
}

/** Big Red Button state for a launch. Mirrors the on-chain configure_big_red
 *  surface (enabled / buyback_bps split / target). The split below is the
 *  CREATOR'S RECORDED CHOICE (TokenLaunch.bigRedBuybackBps); the chain's
 *  BigRedState.buyback_bps is the authority for a configured market and the
 *  panel reads it when it can. */
export interface BigRedState {
  enabled: boolean;
  /** Buyback share of each fire, 20..80 (complement = two-sided liquidity),
   *  or NULL when no split is recorded — Big Red off, or a row written before
   *  the column existed. ⚠️ null is "not recorded": this was a hardcoded 50
   *  for every launch, a figure nobody chose. A reader renders "—" for null;
   *  it never substitutes 50. */
  buybackPct: number | null;
  mode: "TARGET_MCAP" | "MANUAL";
  /** AUTO trigger target (USD market cap, the off-chain mirror). null = manual. */
  targetMcapUsd: number | null;
  /** Accrued buyback pot, in SOL (no real data source yet — demo). */
  /**
   * Accrued buyback pot, in THIS LAUNCH'S OWN NATIVE COIN — SOL on Solana,
   * ETH on Robinhood. Never both, never always SOL.
   *
   * ⚠️ IT WAS CALLED `potSol` AND THE NAME WAS WRONG, NOT THE VALUE.
   * Both programs hold the pot as the chain's own coin:
   *   Solana   programs/sigma-launchpad/src/lib.rs — the Big Red vault is a
   *            system-owned PDA and the pot is `big_red_vault.lamports()`.
   *   Robinhood contracts/evm/SigmaBigRed.sol — `receive() external payable`,
   *            and the pot is `address(this).balance`, i.e. wei.
   * A name asserting SOL on a field that carries ETH half the time is the
   * kind of claim no compiler checks, and the reader who believes it converts
   * an ETH pot at the SOL rate. That is the documented $840,000,000,000 bug.
   *
   * Consumers MUST convert at `chain`'s rate — useUsdDisplay(launch.chain),
   * never useUsdDisplay("solana"). Asserted by scripts/verify-usd-chain.ts §5.
   */
  potNative: number;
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
  /** TokenLaunch.imageUrl — the logo the creator uploaded at launch. null for
   *  most launches; TokenArt falls back to a NEUTRAL square rather than a
   *  generated colour, so `colorRgb` is no longer what draws the graphic.
   *  (colorRgb is kept: other surfaces still tint with it.) */
  logoUrl: string | null;
  phase: LaunchPhase;
  kind: LaunchKind;
  priceUsd: number | null;
  marketCapUsd: number;
  volume24hUsd: number;
  change24hPct: number;
  holderCount: number;
  /** Bonding-curve progress to graduation, percent (null once graduated, and
   *  null when the raise has not been indexed — never 0 for unknown). */
  graduationPct: number | null;
  /** Which chain's graduation point the percent above is measured against:
   *  85 SOL on Solana, 4.2 ETH on Robinhood. They are not convertible.
   *  raisedSol/graduationSol used to live here and were rendered through a USD
   *  formatter — `usd.compact(85)` prints "$85" for eighty-five SOL — so the
   *  panel showed a fabricated dollar figure against the wrong chain's target. */
  chain: FeeChain;
  features: LaunchFeatures;
  bigRed: BigRedState;
  /** Gold's one UTC hour (0–23) in which the creator leg is not charged —
   *  the window the Gold panel's "Save window" edits (set_gold_hour /
   *  setGoldHour, creator-signed). null = not a Gold launch. Optional only
   *  because the DEMO fixtures predate it; the server fill always sets it. */
  goldHourUtc?: number | null;
  /** Registry key of the paired asset (src/lib/launchpad/quoteAssets.ts);
   *  the STOCK chip keys off isEquityQuote(quoteAssetKey). null = the row
   *  predates the column. Optional for the same fixture reason. */
  quoteAssetKey?: string | null;
  /** The launch's pre-launch marketing campaign, or null when it has none
   *  (founder 2026-10-17 — one Pre-launch sub-section per launch with a
   *  campaign). Optional for the fixture reason; the server fill always sets
   *  it. Pre-existing columns only — see PreLaunchCampaignVM. */
  preLaunch?: PreLaunchCampaignVM | null;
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
  /** null = not tracked: there is no earnings read layer yet, so only the
   *  viewer's demo switch carries a (fixture) figure. Render "—", never $0. */
  earnings: CreatorEarningsVM | null;
  /** True when the launches / earnings are demo fallback rather than the
   *  creator's real on-chain/DB data — surfaces a "Preview data" chip. */
  demo: boolean;
}

/* ── Creator revenue (the sections below the tab panel) ─────────────────
 *
 * Referral performance, subscribers, payouts and the earnings curve have NO
 * read layer anywhere in the app today, so all four are DEMO_MODE-only view
 * models. They live outside DashboardData because DashboardView never sees
 * them: /dashboard renders them from its own shell (CreatorRevenueSections),
 * which returns null with the flag off — so a non-demo deployment shows no
 * extra section at all rather than an empty one. */

/** One bar in the "earnings over time" chart. */
export interface EarningsPointVM {
  label: string;
  usd: number;
}

/** A person who signed up on the creator's referral link. */
export interface ReferredUserVM {
  username: string;
  displayName: string;
  avatarUrl: string | null;
  /** Which recurring plan they pay for, or null when they never converted. */
  plan: "MATRIX" | "FOUNDER" | null;
  /** The creator's monthly cut from this person, USD (0 when unconverted). */
  monthlyUsd: number;
  joinedLabel: string;
}

/** A paying subscriber to the creator's own subscription. */
export interface SubscriberVM {
  username: string;
  displayName: string;
  avatarUrl: string | null;
  /** Consecutive months subscribed. */
  months: number;
  /** Lifetime gross paid by this subscriber, USD. */
  lifetimeUsd: number;
}

/** A settled payout to the creator's wallet. */
export interface PayoutVM {
  id: string;
  dateLabel: string;
  source: string;
  amountUsd: number;
  /** Settlement asset — every creator payout settles in USDC today. */
  asset: "USDC";
  status: "Settled" | "Processing";
}

/** Everything the creator-revenue band renders. */
export interface CreatorRevenueVM {
  earningsSeries: EarningsPointVM[];
  earningsLifetimeUsd: number;
  earnings30dUsd: number;
  referrals: {
    signups: number;
    activePlans: number;
    monthlyUsd: number;
    lifetimeUsd: number;
    volumeTotalSol: number;
    /** The part of it in coins that did not launch on Sigma: the part that pays. */
    volumeOutsideSol: number;
    volumeEarnedSol: number;
    matrixCutUsd: number;
    founderCutUsd: number;
    users: ReferredUserVM[];
  };
  subscribers: {
    count: number;
    priceUsd: number;
    grossMonthlyUsd: number;
    netMonthlyUsd: number;
    netSharePct: number;
    top: SubscriberVM[];
  };
  payouts: {
    lifetimeUsd: number;
    rows: PayoutVM[];
  };
}
