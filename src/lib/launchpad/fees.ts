// Canonical platform trading-fee structure — the single source of truth
// for the TypeScript side (UI copy, cue cards, disclosures, Quick Trade /
// DEX fee computation). A token pays a DIFFERENT fee depending on where it
// is in its lifecycle, and the split is computed automatically from the
// token's current status (see `resolveFeeStage` + `computeTradeFees`):
//
//   ┌─ BONDING CURVE (lifecycle: "new" / "mid") ───────────────────────┐
//   │  Total trading fee  1.30%   (130 bps)                            │
//   │    ├─ Creator        0.45%  ( 45 bps)  → token creator           │
//   │    ├─ Referrer       0.15%  ( 15 bps)  → carved from Sigma share │
//   │    └─ Sigma (net)    0.70%  ( 70 bps)  → platform                │
//   └──────────────────────────────────────────────────────────────────┘
//   ┌─ GRADUATED (lifecycle: "graduated", trading on the DEX) ──────────┐
//   │  Total trading fee  1.00%   (100 bps)                            │
//   │    ├─ Sigma          0.50%  ( 50 bps)  → platform                │
//   │    ├─ Cashback       0.35%  ( 35 bps)  → back to the trader      │
//   │    └─ Referrer       0.15%  ( 15 bps)  → carved from Sigma share │
//   └──────────────────────────────────────────────────────────────────┘
//
// As of the 2026 pricing change we run a PURE trading-fee model: there is
// no separate launchpad subscription. A built-in affiliate/referral
// program pays referrers 0.15% on every trade in BOTH stages, funded out
// of Sigma's share (so it never increases the headline total). When a
// trade has no referrer, that 0.15% simply stays with Sigma.
//
// Cashback differs by stage:
//   • Bonding curve — OPT-IN per coin. When a coin's `cashback` toggle is
//     on, the creator's 0.45% is redirected to traders instead of paying
//     the creator. Sigma's + the referrer's shares are unaffected.
//   • Graduated/DEX — ALWAYS ON. 0.35% of every trade is returned to the
//     trader as cashback by design; there is no separate creator fee on
//     the DEX. The per-coin toggle is irrelevant once graduated.
//
// When a token graduates, the fee AUTOMATICALLY switches from the 1.30%
// bonding split to the 1.00% DEX split — callers just pass the token's
// current status and get the right breakdown back.
//
// NOTE: referral attribution + payout wiring (tracking which trades belong
// to which referrer and disbursing the 0.15%) is a FUTURE task. These
// helpers compute the split today so the UI/disclosures are correct and so
// Quick Trade applies the right numbers; nothing routes funds to referrers
// yet. Likewise the Quick Trade "buy" is a presentational placeholder — it
// never moves funds — so these fees are computed + displayed, not charged.
//
// ⚠️ ON-CHAIN ENFORCEMENT: the deployed `sigma` Anchor program charges and
// splits the fee on every trade using its own Rust constants (see
// PLATFORM_TREASURY in src/lib/solana/programs.ts). Editing the numbers
// here updates what we *display and compute in TS only*. It does NOT change
// what a trade actually charges until the program's Rust constants are
// updated to match and the program is redeployed. Keep the two in lockstep.

/* ── BONDING-CURVE fee (new + mid curve) ─────────────────────────────── */

/** Total bonding-curve trading fee charged on every buy/sell, in bps. */
export const TRADE_FEE_BPS = 130; // 1.30%
/** Creator's share of the bonding-curve fee, in bps. Redirected to traders
 *  as cashback when the coin's Cashback toggle is on. */
export const CREATOR_FEE_BPS = 45; // 0.45%
/** Platform's GROSS share of the bonding-curve fee, in bps. The
 *  affiliate/referrer payout (AFFILIATE_FEE_BPS) is carved out of this
 *  share, not added on top of the 1.30% total. */
export const PLATFORM_FEE_BPS = 85; // 0.85%
/** Affiliate/referrer share, in bps. Paid out of the platform's share, so
 *  it does NOT increase the total fee. Payout wiring is a future task. */
export const AFFILIATE_FEE_BPS = 15; // 0.15%
/** Platform's NET take on the bonding curve after the affiliate carve-out
 *  (PLATFORM_FEE_BPS − AFFILIATE_FEE_BPS). What Sigma keeps on a referred
 *  trade; on an unreferred trade Sigma keeps the full PLATFORM_FEE_BPS. */
export const PLATFORM_NET_FEE_BPS = PLATFORM_FEE_BPS - AFFILIATE_FEE_BPS; // 70 bps · 0.70%

/* ── GRADUATED / DEX fee (post-graduation) ───────────────────────────── */

/** Total DEX trading fee once a token has graduated, in bps. */
export const DEX_TRADE_FEE_BPS = 100; // 1.00%
/** Sigma's GROSS share of the DEX fee, in bps. The referrer carve-out
 *  comes out of this (so referred trades net Sigma 0.50%, unreferred
 *  0.65%). */
export const DEX_PLATFORM_FEE_BPS = 65; // 0.65% gross
/** Cashback returned to the trader on every DEX trade, in bps. Always on
 *  for graduated tokens — there is no creator fee on the DEX. */
export const DEX_CASHBACK_FEE_BPS = 35; // 0.35%
/** Affiliate/referrer share on the DEX, in bps. Carved out of Sigma's
 *  share, same as on the bonding curve. */
export const DEX_AFFILIATE_FEE_BPS = 15; // 0.15%
/** Sigma's NET take on the DEX after the affiliate carve-out. */
export const DEX_PLATFORM_NET_FEE_BPS =
  DEX_PLATFORM_FEE_BPS - DEX_AFFILIATE_FEE_BPS; // 50 bps · 0.50%

/* ── Formatting ──────────────────────────────────────────────────────── */

/** Format a basis-points fee as a 2-decimal percentage label, e.g.
 *  130 → "1.30%", 45 → "0.45%". */
export function feeLabel(bps: number): string {
  return `${(bps / 100).toFixed(2)}%`;
}

/** Ready-made labels for UI copy (bonding-curve defaults — kept for the
 *  existing launch-create + right-rail disclosures). */
export const TRADE_FEE_LABEL = feeLabel(TRADE_FEE_BPS); // "1.30%"
export const CREATOR_FEE_LABEL = feeLabel(CREATOR_FEE_BPS); // "0.45%"
export const PLATFORM_FEE_LABEL = feeLabel(PLATFORM_FEE_BPS); // "0.85%"
export const AFFILIATE_FEE_LABEL = feeLabel(AFFILIATE_FEE_BPS); // "0.15%"
export const PLATFORM_NET_FEE_LABEL = feeLabel(PLATFORM_NET_FEE_BPS); // "0.70%"

export const DEX_TRADE_FEE_LABEL = feeLabel(DEX_TRADE_FEE_BPS); // "1.00%"
export const DEX_PLATFORM_NET_FEE_LABEL = feeLabel(DEX_PLATFORM_NET_FEE_BPS); // "0.50%"
export const DEX_CASHBACK_FEE_LABEL = feeLabel(DEX_CASHBACK_FEE_BPS); // "0.35%"
export const DEX_AFFILIATE_FEE_LABEL = feeLabel(DEX_AFFILIATE_FEE_BPS); // "0.15%"

/* ── Legacy per-toggle helpers (bonding curve) ───────────────────────── */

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

/* ── Lifecycle-aware fee engine ──────────────────────────────────────── */

/** Where a token sits in its lifecycle, which determines the fee schedule.
 *  "new" + "mid" curve tokens both pay the BONDING schedule; only a
 *  graduated token pays the DEX schedule. */
export type FeeStage = "bonding" | "graduated";

/** The minimal token shape needed to decide the fee stage. Accepts either
 *  an explicit `graduated` flag (the canonical signal from the indexer /
 *  on-chain state) or a lifecycle `bucket` string ("new" | "mid" |
 *  "graduated") as used by the Sigma Terminal board. Either is enough; if
 *  both are present, an explicit `graduated === true` wins. */
export interface FeeStageInput {
  graduated?: boolean | null;
  bucket?: string | null;
}

/** Resolve the fee stage from a token's current status. This is the single
 *  detection point: as soon as a token's `graduated` flag flips true (or
 *  its board bucket becomes "graduated"), every fee computation switches
 *  from the 1.30% bonding split to the 1.00% DEX split automatically. */
export function resolveFeeStage(token: FeeStageInput): FeeStage {
  if (token.graduated === true) return "graduated";
  if (token.bucket === "graduated") return "graduated";
  return "bonding";
}

/** A trade's fee split, in basis points, broken out by recipient. Every
 *  field is a share of the trade notional; they sum to `totalBps`. */
export interface FeeRecipientsBps {
  /** Token creator. Non-zero only on the bonding curve with cashback OFF. */
  creator: number;
  /** Referrer/affiliate. Non-zero only when the trade is referred. */
  referrer: number;
  /** Sigma platform (net, after the referrer carve-out). */
  sigma: number;
  /** Returned to the trader as cashback. */
  cashback: number;
}

export interface TradeFeeBreakdown {
  stage: FeeStage;
  /** Total fee charged to the trader, in bps (130 bonding / 100 DEX). */
  totalBps: number;
  /** Per-recipient split, in bps — sums to `totalBps`. */
  recipients: FeeRecipientsBps;
  /** Whether a referrer share was carved out (vs. staying with Sigma). */
  hasReferrer: boolean;
  /** Whether trader cashback applies (bonding toggle on, or any DEX trade). */
  cashbackEnabled: boolean;
}

export interface ComputeTradeFeesOptions {
  /** True when the trade is attributed to a referrer, so the 0.15% is
   *  carved out to them instead of staying with Sigma. Default false
   *  (referral payout wiring is a future task). */
  hasReferrer?: boolean;
  /** Bonding curve ONLY: whether the coin's per-coin Cashback toggle is on
   *  (redirects the creator's 0.45% to traders). Ignored when graduated —
   *  the DEX always returns 0.35% cashback regardless. Default false. */
  cashbackEnabled?: boolean;
}

/** Compute the full fee split for a trade at a given lifecycle stage.
 *
 *  Bonding curve (130 bps):
 *    referrer = referred ? 15 : 0
 *    creator  = cashback ? 0 : 45
 *    cashback = cashback ? 45 : 0
 *    sigma    = 130 − referrer − creator − cashback   (70 referred / 85 not)
 *
 *  Graduated / DEX (100 bps):
 *    referrer = referred ? 15 : 0
 *    creator  = 0                 (no creator fee on the DEX)
 *    cashback = 35                (always)
 *    sigma    = 100 − referrer − cashback             (50 referred / 65 not)
 */
export function computeTradeFees(
  stage: FeeStage,
  { hasReferrer = false, cashbackEnabled = false }: ComputeTradeFeesOptions = {}
): TradeFeeBreakdown {
  if (stage === "graduated") {
    const referrer = hasReferrer ? DEX_AFFILIATE_FEE_BPS : 0;
    const cashback = DEX_CASHBACK_FEE_BPS;
    const sigma = DEX_TRADE_FEE_BPS - referrer - cashback;
    return {
      stage,
      totalBps: DEX_TRADE_FEE_BPS,
      recipients: { creator: 0, referrer, sigma, cashback },
      hasReferrer,
      // On the DEX cashback is structural, not a per-coin toggle.
      cashbackEnabled: true,
    };
  }

  // Bonding curve (new + mid).
  const referrer = hasReferrer ? AFFILIATE_FEE_BPS : 0;
  const creator = cashbackEnabled ? 0 : CREATOR_FEE_BPS;
  const cashback = cashbackEnabled ? CREATOR_FEE_BPS : 0;
  const sigma = TRADE_FEE_BPS - referrer - creator - cashback;
  return {
    stage,
    totalBps: TRADE_FEE_BPS,
    recipients: { creator, referrer, sigma, cashback },
    hasReferrer,
    cashbackEnabled,
  };
}

/** Convenience: resolve the stage from a token's status AND compute its fee
 *  split in one call. This is the primary entry point for callers that have
 *  a token object (e.g. a Quick Trade card) — pass the token plus optional
 *  referral/cashback context and get the correct, lifecycle-aware split. */
export function getTokenTradeFees(
  token: FeeStageInput,
  opts: ComputeTradeFeesOptions = {}
): TradeFeeBreakdown {
  return computeTradeFees(resolveFeeStage(token), opts);
}

/** Apply a bps fee to a notional trade amount (any unit — SOL, USD, …). */
export function applyBps(amount: number, bps: number): number {
  return (amount * bps) / 10_000;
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
  recipients: { creator: number; referrer: number; sigma: number; cashback: number };
} {
  const r = breakdown.recipients;
  const recipients = {
    creator: applyBps(notional, r.creator),
    referrer: applyBps(notional, r.referrer),
    sigma: applyBps(notional, r.sigma),
    cashback: applyBps(notional, r.cashback),
  };
  const total = applyBps(notional, breakdown.totalBps);
  return { total, net: total - recipients.cashback, recipients };
}
