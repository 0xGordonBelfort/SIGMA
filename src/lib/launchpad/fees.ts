// ╔═══════════════════════════════════════════════════════════════════════╗
// ║  SIGMA MASTER REVENUE MODEL — SINGLE SOURCE OF TRUTH                    ║
// ╠═══════════════════════════════════════════════════════════════════════╣
// ║  This file is the ONE canonical definition of every trading fee Sigma   ║
// ║  charges and how it is split between recipients. Frontend calculations  ║
// ║  & displays, backend distribution logic, transaction builders, fee-     ║
// ║  breakdown UI, and analytics MUST import from here — never hard-code a   ║
// ║  percentage or basis-points value anywhere else.                        ║
// ║                                                                          ║
// ║  A token pays a DIFFERENT fee depending on where it is in its lifecycle ║
// ║  (and, once graduated, on its market cap). The correct tier + split is  ║
// ║  resolved automatically from the token's status — see `resolveFeeTier`  ║
// ║  / `computeTradeFees` / `getTokenTradeFees`.                            ║
// ╠═══════════════════════════════════════════════════════════════════════╣
// ║  Official fee structure (the numbers below are the source of truth):    ║
// ║                                                                          ║
// ║  1) BONDING CURVE / PRESALE          Total 1.30%  (130 bps)            ║
// ║       ├─ Creator     0.45%  ( 45 bps)                                   ║
// ║       ├─ Referral    0.15%  ( 15 bps)                                   ║
// ║       └─ House/Sigma  0.70%  ( 70 bps)                                  ║
// ║                                                                          ║
// ║  2) DEX (POST-GRADUATION)                                               ║
// ║     a) $69K – $15M market cap        Total 1.25%  (125 bps)            ║
// ║       ├─ Creator     0.35%  ( 35 bps)                                   ║
// ║       ├─ Referral    0.15%  ( 15 bps)                                   ║
// ║       ├─ House/Sigma  0.50%  ( 50 bps)                                  ║
// ║       └─ Liquidity   0.25%  ( 25 bps)                                   ║
// ║     b) $15M+ market cap              Total 0.30%  ( 30 bps)            ║
// ║       ├─ Creator     0.05%  (  5 bps)                                   ║
// ║       ├─ Referral    0.00%  (  0 bps)                                   ║
// ║       ├─ House/Sigma  0.05%  (  5 bps)                                  ║
// ║       └─ Liquidity   0.20%  ( 20 bps)                                   ║
// ╠═══════════════════════════════════════════════════════════════════════╣
// ║  Referral: the referral share is part of the headline total. When a    ║
// ║  trade has no attributed referrer, that share stays with the House     ║
// ║  (it never increases the total). Referral attribution + payout wiring   ║
// ║  is a future task; these helpers compute the canonical split today so   ║
// ║  the UI/disclosures/analytics are correct.                             ║
// ║                                                                          ║
// ║  Cashback (bonding curve only, OPT-IN per coin): when a coin's          ║
// ║  `cashback` toggle is on, the creator's 0.45% is redirected to traders  ║
// ║  instead of paying the creator. House + Referral shares are unaffected. ║
// ║                                                                          ║
// ║  ⚠️ ON-CHAIN ENFORCEMENT: the deployed Anchor programs charge/split the ║
// ║  fee using their own Rust constants. The Rust constants in              ║
// ║  programs/sigma-launchpad/src/constants.rs and                         ║
// ║  programs/sigma-dex/src/constants.rs MIRROR this file and must be kept  ║
// ║  in lockstep — editing the numbers here only changes what TS computes   ║
// ║  & displays until the programs are updated and redeployed.             ║
// ╚═══════════════════════════════════════════════════════════════════════╝

/* ── Basis-point helpers ─────────────────────────────────────────────── */

/** Basis-points denominator. 1% = 100 bps; 100% = 10,000 bps. */
export const BPS_DENOMINATOR = 10_000;

/* ── Market-cap thresholds (USD) ─────────────────────────────────────── */

/** Approx market cap at which a bonding-curve token graduates to the DEX. */
export const GRADUATION_MARKET_CAP_USD = 69_000;
/** Market cap at/above which a graduated token moves from the standard DEX
 *  tier to the large-cap DEX tier. */
export const DEX_LARGE_TIER_MARKET_CAP_USD = 15_000_000;

/* ── Recipients & tiers ──────────────────────────────────────────────── */

/** The four fee recipients in the master revenue model. Every tier's split
 *  is expressed in these terms; the values sum to the tier's total. */
export interface FeeSplitBps {
  /** Token creator. */
  creator: number;
  /** Referrer/affiliate. Folds into `house` on an unreferred trade. */
  referral: number;
  /** House — the Sigma platform. */
  house: number;
  /** Liquidity providers (DEX only; 0 on the bonding curve). */
  lp: number;
}

/** Where a token sits, which determines its fee schedule. */
export type FeeStage = "bonding" | "dex" | "cross_chain";

/** Stable identifier for each fee tier. */
export type FeeTierId = "bonding" | "dex_standard" | "dex_large" | "cross_chain";

/** A complete fee tier: its total and the per-recipient split (both in bps).
 *  `split` always sums to `totalBps`. */
export interface FeeTier {
  id: FeeTierId;
  stage: FeeStage;
  /** Human label for UI/analytics, e.g. "Bonding curve", "DEX · $69K–$15M". */
  label: string;
  /** Total fee charged to the trader, in bps. */
  totalBps: number;
  /** Per-recipient split, in bps — sums to `totalBps`. */
  split: FeeSplitBps;
  /** Inclusive lower market-cap bound (USD) for DEX tiers; undefined for
   *  the bonding curve. */
  minMarketCapUsd?: number;
  /** Exclusive upper market-cap bound (USD) for DEX tiers; undefined means
   *  unbounded. */
  maxMarketCapUsd?: number;
  /** Floor on the fee in micro-USD. Only the cross-chain tier sets one — see
   *  its comment for why a percentage alone loses money there. Undefined on
   *  every Solana tier, which are pure percentages. */
  minFeeMicroUsd?: bigint;
  /** Percentage discount a referral code gives the TRADER (not a payout to the
   *  referrer). Cross-chain only; the Solana tiers instead pay a referrer out
   *  of `split.referral`. */
  referralDiscountPct?: number;
}

/** THE source-of-truth tier table. Everything else is derived from this. */
export const FEE_TIERS: Record<FeeTierId, FeeTier> = {
  bonding: {
    id: "bonding",
    stage: "bonding",
    label: "Bonding curve",
    totalBps: 130, // 1.30%
    split: { creator: 45, referral: 15, house: 70, lp: 0 },
  },
  dex_standard: {
    id: "dex_standard",
    stage: "dex",
    label: "DEX · $69K–$15M",
    totalBps: 125, // 1.25%
    split: { creator: 35, referral: 15, house: 50, lp: 25 },
    minMarketCapUsd: GRADUATION_MARKET_CAP_USD,
    maxMarketCapUsd: DEX_LARGE_TIER_MARKET_CAP_USD,
  },
  dex_large: {
    id: "dex_large",
    stage: "dex",
    label: "DEX · $15M+",
    totalBps: 30, // 0.30%
    split: { creator: 5, referral: 0, house: 5, lp: 20 },
    minMarketCapUsd: DEX_LARGE_TIER_MARKET_CAP_USD,
  },

  // ── CROSS-CHAIN: A SEPARATE BUSINESS WITH SEPARATE COSTS ──
  // Buying a token on another chain is not a Sigma launch. There is no creator
  // to pay and no pool of ours to reward, so the split is house-only — which is
  // also why this can be priced far below the Solana tiers without touching
  // them. `stage: "cross_chain"` keeps it outside resolveFeeTier's reach, so it
  // can never price a Solana trade (asserted by npm run verify:fees).
  //
  // WHY A FLOOR. The rail cost is nearly flat: measured on Relay, Solana USDC
  // to Base USDC costs ~$0.021 at $5 and ~$0.043 at $100. A pure 0.50% only
  // covers that above $4.42, so without a floor every small order loses money.
  // FOMO reaches the same conclusion from the same economics — their sub-$5
  // Solana tier is a flat $0.10. Ours is $0.05, so a $2 trade costs 2.5% against
  // their 5.0%, and still clears ~57% margin after the rail.
  //
  // Comparison at the sizes that matter (ours vs FOMO's Solana schedule):
  //     $2    $0.05  2.50%   vs  $0.10  5.00%
  //     $25   $0.125 0.50%   vs  $0.50  2.00%
  //     $100  $0.50  0.50%   vs  $0.95  0.95%
  //     $500  $2.50  0.50%   vs  $2.50  0.50%
  cross_chain: {
    id: "cross_chain",
    stage: "cross_chain",
    label: "Cross-chain",
    totalBps: 50, // 0.50%
    split: { creator: 0, referral: 0, house: 50, lp: 0 },
    minFeeMicroUsd: 50_000n, // $0.05
    referralDiscountPct: 10, // referred traders pay 0.45%
  },
} as const;

/* ── Flat constant exports (derived from FEE_TIERS) ──────────────────── */
/*  Kept so existing imports keep working and so callers that only need a
 *  single number don't have to reach into the tier table. */

/** BONDING CURVE / PRESALE */
export const TRADE_FEE_BPS = FEE_TIERS.bonding.totalBps; // 130 · 1.30%
export const CREATOR_FEE_BPS = FEE_TIERS.bonding.split.creator; // 45 · 0.45%
export const REFERRAL_FEE_BPS = FEE_TIERS.bonding.split.referral; // 15 · 0.15%
export const HOUSE_FEE_BPS = FEE_TIERS.bonding.split.house; // 70 · 0.70%
/** @deprecated use REFERRAL_FEE_BPS — kept for back-compat. */
export const AFFILIATE_FEE_BPS = REFERRAL_FEE_BPS; // 15
/** House's GROSS share before the referral carve-out (house + referral). */
export const PLATFORM_FEE_BPS = HOUSE_FEE_BPS + REFERRAL_FEE_BPS; // 85 · 0.85%
/** House's NET take after the referral carve-out. Same as HOUSE_FEE_BPS. */
export const PLATFORM_NET_FEE_BPS = HOUSE_FEE_BPS; // 70 · 0.70%

/** DEX · $69K–$15M (standard tier) */
export const DEX_TRADE_FEE_BPS = FEE_TIERS.dex_standard.totalBps; // 125 · 1.25%
export const DEX_CREATOR_FEE_BPS = FEE_TIERS.dex_standard.split.creator; // 35 · 0.35%
export const DEX_REFERRAL_FEE_BPS = FEE_TIERS.dex_standard.split.referral; // 15 · 0.15%
export const DEX_HOUSE_FEE_BPS = FEE_TIERS.dex_standard.split.house; // 50 · 0.50%
export const DEX_LP_FEE_BPS = FEE_TIERS.dex_standard.split.lp; // 25 · 0.25%
/** @deprecated DEX no longer pays trader cashback in the master model. */
export const DEX_CASHBACK_FEE_BPS = 0;
/** @deprecated use DEX_REFERRAL_FEE_BPS. */
export const DEX_AFFILIATE_FEE_BPS = DEX_REFERRAL_FEE_BPS; // 15
export const DEX_PLATFORM_NET_FEE_BPS = DEX_HOUSE_FEE_BPS; // 50 · 0.50%

/** DEX · $15M+ (large-cap tier) */
export const DEX_LARGE_TRADE_FEE_BPS = FEE_TIERS.dex_large.totalBps; // 30 · 0.30%
export const DEX_LARGE_CREATOR_FEE_BPS = FEE_TIERS.dex_large.split.creator; // 5
export const DEX_LARGE_REFERRAL_FEE_BPS = FEE_TIERS.dex_large.split.referral; // 0
export const DEX_LARGE_HOUSE_FEE_BPS = FEE_TIERS.dex_large.split.house; // 5
export const DEX_LARGE_LP_FEE_BPS = FEE_TIERS.dex_large.split.lp; // 20

/* ── Formatting ──────────────────────────────────────────────────────── */

/** Format a basis-points fee as a 2-decimal percentage label, e.g.
 *  130 → "1.30%", 45 → "0.45%". */
export function feeLabel(bps: number): string {
  return `${(bps / 100).toFixed(2)}%`;
}

/** Bonding-curve labels (kept for launch-create + right-rail disclosures). */
export const TRADE_FEE_LABEL = feeLabel(TRADE_FEE_BPS); // "1.30%"
export const CREATOR_FEE_LABEL = feeLabel(CREATOR_FEE_BPS); // "0.45%"
export const REFERRAL_FEE_LABEL = feeLabel(REFERRAL_FEE_BPS); // "0.15%"
export const HOUSE_FEE_LABEL = feeLabel(HOUSE_FEE_BPS); // "0.70%"
export const PLATFORM_FEE_LABEL = feeLabel(PLATFORM_FEE_BPS); // "0.85%"
export const AFFILIATE_FEE_LABEL = feeLabel(AFFILIATE_FEE_BPS); // "0.15%"
export const PLATFORM_NET_FEE_LABEL = feeLabel(PLATFORM_NET_FEE_BPS); // "0.70%"

/** DEX labels. `DEX_TRADE_FEE_LABEL` is the standard (first) DEX tier. */
export const DEX_TRADE_FEE_LABEL = feeLabel(DEX_TRADE_FEE_BPS); // "1.25%"
export const DEX_PLATFORM_NET_FEE_LABEL = feeLabel(DEX_HOUSE_FEE_BPS); // "0.50%"
export const DEX_LP_FEE_LABEL = feeLabel(DEX_LP_FEE_BPS); // "0.25%"
export const DEX_AFFILIATE_FEE_LABEL = feeLabel(DEX_REFERRAL_FEE_BPS); // "0.15%"
export const DEX_LARGE_TRADE_FEE_LABEL = feeLabel(DEX_LARGE_TRADE_FEE_BPS); // "0.30%"

/* ── Legacy per-toggle helpers (bonding curve cashback) ──────────────── */

/** The creator's effective bonding-curve fee given the Cashback toggle: 0
 *  bps when cashback is on (their share goes to traders), else
 *  CREATOR_FEE_BPS. */
export function creatorFeeBps(cashback: boolean): number {
  return cashback ? 0 : CREATOR_FEE_BPS;
}

/** Bps returned to traders as cashback on the bonding curve:
 *  CREATOR_FEE_BPS when the toggle is on, else 0. */
export function traderCashbackBps(cashback: boolean): number {
  return cashback ? CREATOR_FEE_BPS : 0;
}

/* ── Lifecycle / tier resolution ─────────────────────────────────────── */

/** The minimal token shape needed to decide the fee tier. Accepts either an
 *  explicit `graduated` flag (canonical signal from the indexer / on-chain
 *  state) or a lifecycle `bucket` ("new" | "mid" | "graduated") as used by
 *  the Sigma Terminal board. `marketCapUsd` selects the DEX tier once
 *  graduated. If both `graduated` and `bucket` are present, an explicit
 *  `graduated === true` wins. */
export interface FeeStageInput {
  graduated?: boolean | null;
  bucket?: string | null;
  marketCapUsd?: number | null;
}

/** Resolve the lifecycle stage from a token's current status. */
export function resolveFeeStage(token: FeeStageInput): FeeStage {
  if (token.graduated === true) return "dex";
  if (token.bucket === "graduated") return "dex";
  return "bonding";
}

/** Pick the DEX tier for a given market cap (USD). Below the large-cap
 *  threshold → standard; at/above → large. A missing/zero market cap
 *  defaults to the standard tier (a freshly graduated token starts ~$69K). */
export function resolveDexTier(marketCapUsd?: number | null): FeeTier {
  if (marketCapUsd != null && marketCapUsd >= DEX_LARGE_TIER_MARKET_CAP_USD) {
    return FEE_TIERS.dex_large;
  }
  return FEE_TIERS.dex_standard;
}

/** Resolve the full fee tier for a token: bonding tier while on the curve,
 *  or the market-cap-appropriate DEX tier once graduated. */
export function resolveFeeTier(token: FeeStageInput): FeeTier {
  if (resolveFeeStage(token) === "dex") {
    return resolveDexTier(token.marketCapUsd);
  }
  return FEE_TIERS.bonding;
}

/* ── Fee computation ─────────────────────────────────────────────────── */

/** A trade's fee split, in basis points, broken out by recipient. Every
 *  field is a share of the trade notional; they sum to `totalBps`. */
export interface FeeRecipientsBps {
  /** Token creator. Redirected to `cashback` on the bonding curve when the
   *  coin's Cashback toggle is on. */
  creator: number;
  /** Referrer/affiliate. Folded into `house` when the trade is unreferred. */
  referral: number;
  /** House — the Sigma platform. */
  house: number;
  /** Liquidity providers (DEX only). */
  lp: number;
  /** Returned to the trader as cashback (bonding-curve toggle only). */
  cashback: number;
}

export interface TradeFeeBreakdown {
  stage: FeeStage;
  /** The resolved tier. */
  tier: FeeTier;
  /** Total fee charged to the trader, in bps. */
  totalBps: number;
  /** Per-recipient split, in bps — sums to `totalBps`. */
  recipients: FeeRecipientsBps;
  /** Whether a referral share was carved out (vs. folded into the House). */
  hasReferrer: boolean;
  /** Whether trader cashback applies (bonding toggle on). */
  cashbackEnabled: boolean;
}

export interface ComputeTradeFeesOptions {
  /** True when the trade is attributed to a referrer, so the referral share
   *  goes to them instead of folding into the House. Defaults to true so the
   *  canonical published split is shown. */
  hasReferrer?: boolean;
  /** Bonding curve ONLY: whether the coin's per-coin Cashback toggle is on
   *  (redirects the creator's share to traders). Ignored on the DEX.
   *  Default false. */
  cashbackEnabled?: boolean;
  /** Graduated tokens: market cap (USD) used to pick the DEX tier. Ignored
   *  on the bonding curve. */
  marketCapUsd?: number | null;
}

/** Compute the full fee split for a trade at a given tier. Applies the
 *  referral carve-out (referral → house when unreferred) and the bonding-
 *  curve cashback toggle (creator → cashback when on). */
export function computeTradeFeesForTier(
  tier: FeeTier,
  { hasReferrer = true, cashbackEnabled = false }: ComputeTradeFeesOptions = {}
): TradeFeeBreakdown {
  const s = tier.split;

  // Referral folds into the House when the trade is unreferred.
  const referral = hasReferrer ? s.referral : 0;
  let house = hasReferrer ? s.house : s.house + s.referral;

  // Cashback (bonding curve only): redirect the creator's share to traders.
  const cashbackApplies = tier.stage === "bonding" && cashbackEnabled;
  const creator = cashbackApplies ? 0 : s.creator;
  const cashback = cashbackApplies ? s.creator : 0;

  const recipients: FeeRecipientsBps = {
    creator,
    referral,
    house,
    lp: s.lp,
    cashback,
  };

  return {
    stage: tier.stage,
    tier,
    totalBps: tier.totalBps,
    recipients,
    hasReferrer,
    cashbackEnabled: cashbackApplies,
  };
}

/** Resolve the tier from a stage + options, then compute the split. Kept for
 *  callers that pass a `FeeStage` directly. */
export function computeTradeFees(
  stage: FeeStage,
  opts: ComputeTradeFeesOptions = {}
): TradeFeeBreakdown {
  const tier =
    stage === "dex" ? resolveDexTier(opts.marketCapUsd) : FEE_TIERS.bonding;
  return computeTradeFeesForTier(tier, opts);
}

/** Primary entry point for callers that have a token object (e.g. a Quick
 *  Trade card): resolve the correct tier from the token's status + market
 *  cap and compute its fee split in one call. */
export function getTokenTradeFees(
  token: FeeStageInput,
  opts: ComputeTradeFeesOptions = {}
): TradeFeeBreakdown {
  const tier = resolveFeeTier(token);
  return computeTradeFeesForTier(tier, {
    ...opts,
    marketCapUsd: opts.marketCapUsd ?? token.marketCapUsd,
  });
}

/* ── Amount helpers ──────────────────────────────────────────────────── */

/** Apply a bps fee to a notional trade amount (any unit — SOL, USD, …). */
export function applyBps(amount: number, bps: number): number {
  return (amount * bps) / BPS_DENOMINATOR;
}

/* ── Liquidity-provider APR ──────────────────────────────────────────── */

/** Canonical LP APR (annualized %) for a full-range position: the LP's slice
 *  of trading fees over a period, annualized against the pool's TVL.
 *
 *    apr = (volume × lpFeeBps / 10_000) × (365 / periodDays) / tvl × 100
 *
 *  This is THE single formula for LP yield across the app — pool rows, the
 *  Add-Liquidity modal, and positions all route through it so APR is always
 *  consistent with the fee config. `lpFeeBps` MUST come from the market-cap
 *  DEX tier (resolveDexTier(...).split.lp) — 25 under $15M, 20 above — so the
 *  yield reflects the real fee the pool earns. Concentrated positions scale
 *  this base by a capital-efficiency multiplier at the call site. */
export function lpAprPct(
  volumeUsd: number,
  tvlUsd: number,
  lpFeeBps: number,
  periodDays = 1
): number {
  if (tvlUsd <= 0 || periodDays <= 0) return 0;
  const lpFees = applyBps(volumeUsd, lpFeeBps);
  return ((lpFees * (365 / periodDays)) / tvlUsd) * 100;
}

/** Break a notional trade amount into per-recipient fee AMOUNTS plus the
 *  total and the net the trader effectively pays (total − cashback, since
 *  cashback is returned to them). Units match `notional`. */
export function computeTradeFeeAmounts(
  notional: number,
  breakdown: TradeFeeBreakdown
): {
  total: number;
  net: number;
  recipients: {
    creator: number;
    referral: number;
    house: number;
    lp: number;
    cashback: number;
  };
} {
  const r = breakdown.recipients;
  const recipients = {
    creator: applyBps(notional, r.creator),
    referral: applyBps(notional, r.referral),
    house: applyBps(notional, r.house),
    lp: applyBps(notional, r.lp),
    cashback: applyBps(notional, r.cashback),
  };
  const total = applyBps(notional, breakdown.totalBps);
  return { total, net: total - recipients.cashback, recipients };
}


/* ── CROSS-CHAIN ─────────────────────────────────────────────────────────── */

/** What a cross-chain order costs the trader, in micro-USD.
 *
 *  The referral is a DISCOUNT TO THE TRADER, not a payout to a referrer — the
 *  opposite of how the Solana tiers treat `split.referral`. That is deliberate:
 *  it matches how competitors present a referral code, and it keeps the whole
 *  fee accruing to one account, so cross-chain revenue is a single line rather
 *  than a split to reconcile.
 *
 *  The floor is applied AFTER the discount, so a referral can never take a
 *  small order below the rail cost. */
export function computeCrossChainFeeMicroUsd(
  notionalMicroUsd: bigint,
  opts?: { referred?: boolean }
): bigint {
  const tier = FEE_TIERS.cross_chain;
  const discount = opts?.referred ? (tier.referralDiscountPct ?? 0) : 0;
  const effectiveBps = (tier.totalBps * (100 - discount)) / 100;
  const pct =
    (notionalMicroUsd * BigInt(Math.round(effectiveBps * 100))) /
    BigInt(BPS_DENOMINATOR * 100);
  const floor = tier.minFeeMicroUsd ?? 0n;
  return pct > floor ? pct : floor;
}

/** The rate actually charged, for display: "0.50%" or "0.45%". */
export function crossChainFeeLabel(referred?: boolean): string {
  const t = FEE_TIERS.cross_chain;
  const bps = referred ? (t.totalBps * (100 - (t.referralDiscountPct ?? 0))) / 100 : t.totalBps;
  return `${(bps / 100).toFixed(2)}%`;
}
