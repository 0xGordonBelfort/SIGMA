// ╔═══════════════════════════════════════════════════════════════════════╗
// ║  SIGMA MASTER REVENUE MODEL — SINGLE SOURCE OF TRUTH                    ║
// ╠═══════════════════════════════════════════════════════════════════════╣
// ║  This file is the ONE canonical definition of every trading fee Sigma   ║
// ║  charges and how it is split between recipients. Frontend calculations  ║
// ║  & displays, backend distribution logic, transaction builders, fee-     ║
// ║  breakdown UI, and analytics MUST import from here — never hard-code a   ║
// ║  percentage or basis-points value anywhere else.                        ║
// ║                                                                          ║
// ║  VOCABULARY — TWO EVENTS, TWO NAMES. NEVER INTERCHANGE THEM.           ║
// ║                                                                          ║
// ║   GRADUATION  the bonding curve hands off to the DEX pool. It happens   ║
// ║               once, at a fixed amount of curve principal — PER CHAIN:   ║
// ║               85 SOL on Solana (Pump.fun's point), 4.2 ETH on           ║
// ║               Robinhood (Pons's point). The curve SHAPE is shared; the  ║
// ║               graduation POINT is not, and neither is derived from the  ║
// ║               other or from a dollar figure. "The same point on the     ║
// ║               same curve" was wrong here and this file declares itself  ║
// ║               the one place other files may take numbers from.          ║
// ║               See src/lib/launchpad/bondingProgress.ts and              ║
// ║               docs/dual-chain-curve.md.                                 ║
// ║               It is the moment the held LP leg becomes liquidity and    ║
// ║               the held protocol leg becomes revenue.                    ║
// ║                                                                          ║
// ║   THE CLIFF   a $15M MARKET CAP threshold, reached (if ever) long AFTER ║
// ║               graduation, on the AMM. It only changes the fee SCHEDULE: ║
// ║               1.30% -> 0.30%. Nothing migrates and nothing is released. ║
// ║                                                                          ║
// ║  A token graduates once and may never reach the cliff. Calling the      ║
// ║  cliff "graduation" makes a fee-schedule change sound like a migration, ║
// ║  which is how a UI ends up promising liquidity that does not move.      ║
// ║  Robinhood has graduation and NO cliff at all.                          ║
// ╠═══════════════════════════════════════════════════════════════════════╣
// ║  A token pays a DIFFERENT fee depending on where it is in its lifecycle ║
// ║  (and, once graduated, on its market cap). The correct tier + split is  ║
// ║  resolved automatically from the token's status — see `resolveFeeTier`  ║
// ║  / `computeTradeFees` / `getTokenTradeFees`.                            ║
// ╠═══════════════════════════════════════════════════════════════════════╣
// ║  Official fee structure (the numbers below are the source of truth):    ║
// ║                                                                          ║
// ║  1) BONDING CURVE / PRESALE  (SOLANA)  Total 1.30%  (130 bps)          ║
// ║       ├─ Creator     0.50%  ( 50 bps)                                   ║
// ║       ├─ Referral    0.10%  ( 10 bps)  held in treasury until live      ║
// ║       ├─ Liquidity   0.20%  ( 20 bps)  accrues, seeds the pool          ║
// ║       └─ House/Sigma  0.50%  ( 50 bps)                                  ║
// ║     FLAT FOREVER, NO CLIFF. The $15M tier below is post-graduation only. ║
// ║                                                                          ║
// ║  1b) BONDING CURVE (ROBINHOOD / EVM)   Total 1.30%  (130 bps)           ║
// ║       ├─ Creator     0.60%  ( 60 bps)  paid in ETH, never the token     ║
// ║       ├─ Liquidity   0.20%  ( 20 bps)                                   ║
// ║       ├─ Referral    0.10%  ( 10 bps)  carved from the CREATOR's leg    ║
// ║       └─ House/Sigma  0.40%  ( 40 bps)  whole — it funds no referral    ║
// ║     Enforced in contracts/evm/SigmaBondingCurve.sol, NOT from this file. ║
// ║     The chains split differently on purpose (founder 2026-09-06), but    ║
// ║     FEE_TIERS models BOTH sides — bonding_evm, dex_evm and               ║
// ║     nonplatform_evm all live here. Still never read a Robinhood          ║
// ║     disclosure off CREATOR_FEE_LABEL: that one is the SOLANA leg.        ║
// ║                                                                          ║
// ║  2) DEX (POST-GRADUATION)                                               ║
// ║     a) $69K – $15M market cap        Total 1.30%  (130 bps)            ║
// ║       ├─ Creator     0.40%  ( 40 bps)  funds the referral below         ║
// ║       ├─ Referral    0.10%  ( 10 bps)  carved from the creator's leg    ║
// ║       ├─ House/Sigma  0.60%  ( 60 bps)  whole                           ║
// ║       └─ Liquidity   0.20%  ( 20 bps)                                   ║
// ║     b) $15M+ market cap              Total 0.30%  ( 30 bps)            ║
// ║       ├─ Creator     0.05%  (  5 bps)                                   ║
// ║       ├─ Referral    0.00%  (  0 bps)                                   ║
// ║       ├─ House/Sigma  0.05%  (  5 bps)                                  ║
// ║       └─ Liquidity   0.20%  ( 20 bps)                                   ║
// ╠═══════════════════════════════════════════════════════════════════════╣
// ║  Referral: the referral share is part of the headline total. When a    ║
// ║  trade has no attributed referrer, that share stays with the House     ║
// ║  (it never increases the total). ON EVM THE PAYOUT IS LIVE: both       ║
// ║  SigmaBondingCurve and SigmaPool credit the referrer per trade, so     ║
// ║  "attribution is a future task" is true of SOLANA only, which still    ║
// ║  holds its 0.10% leg in treasury until that ships.                     ║
// ║                                                                          ║
// ║  Cashback: NOT IMPLEMENTED ON CHAIN, AND NOT SHOWN AS A SPLIT.         ║
// ║  This block used to say the toggle redirects "the creator's 0.45%" to  ║
// ║  traders. Two things wrong with one sentence: the creator leg is 0.50% ║
// ║  (CREATOR_FEE_BPS = 50), and nothing redirects anything — a repo-wide  ║
// ║  grep of programs/ and contracts/ for "cashback" returns NOTHING on    ║
// ║  either chain. split_trade_fee pays the creator their full leg on      ║
// ║  every trade, and computeTradeFeesForTier no longer moves the leg.     ║
// ║  Cashback is the SELECTABLE DEFAULT destination (D1): the create card  ║
// ║  is on by default and /api/launchpad/metadata accepts the flag. It     ║
// ║  implements nothing on chain — creator fees route to the creator. This ║
// ║  block used to say the route refused the flag and the toggle was       ║
// ║  disabled; verify:fees now asserts the inverse. This is the block that ║
// ║  declares itself the source of truth, so a stale claim here is the one ║
// ║  most likely to be copied.                                             ║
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
/** THE CLIFF. Canonical name for the $15M threshold — see the VOCABULARY block
 *  at the top of this file. Aliases the constant above rather than replacing
 *  it, so existing imports keep working while new code can say what it means. */
export const CLIFF_MARKET_CAP_USD = DEX_LARGE_TIER_MARKET_CAP_USD;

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
  /** Liquidity providers. NOT DEX-only: this said "DEX only; 0 on the bonding
   *  curve" and every bonding tier carries `lp: 20`. The 0.20% LP leg accrues
   *  during bonding and seeds the pool at graduation — the file's own note a
   *  hundred lines below says exactly that. */
  lp: number;
}

/** Where a token sits, which determines its fee schedule. */
export type FeeStage = "bonding" | "dex" | "cross_chain" | "nonplatform";

/** Stable identifier for each fee tier. */
export type FeeTierId =
  | "bonding"
  | "bonding_evm"
  | "dex_evm"
  | "dex_standard"
  | "dex_large"
  | "cross_chain"
  | "nonplatform_solana"
  | "nonplatform_evm";

/** One band of a size-banded schedule. Exactly one of `flatMicroUsd` / `bps`.
 *
 *  `upToMicroUsd` is an EXCLUSIVE upper bound; null means unbounded. Whether a
 *  boundary belongs to the band below or above is immaterial here because the
 *  schedule is continuous at every breakpoint by construction — see
 *  CROSS_CHAIN_BANDS. */
export interface FeeBand {
  upToMicroUsd: bigint | null;
  flatMicroUsd?: bigint;
  bps?: number;
}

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
  /** A size-banded schedule, for tiers that are not a single percentage.
   *  Only the cross-chain tier has one; the Solana tiers are flat rates. */
  bands?: readonly FeeBand[];
  /** Percentage discount a referral code gives the TRADER (not a payout to the
   *  referrer). Cross-chain only; the Solana tiers instead pay a referrer out
   *  of `split.referral`. */
  referralDiscountPct?: number;
}

/**
 * The cross-chain schedule, banded by order size.
 *
 * WHY BANDS AND NOT ONE RATE. The rail cost is nearly flat — measured on Relay,
 * ~$0.021 at $5 and ~$0.043 at $100 — so a single percentage either loses money
 * on small orders or overcharges large ones. Bands let the fee track the cost.
 *
 * CONTINUITY IS THE WHOLE DESIGN. Every breakpoint joins exactly:
 *
 *     2% of $5.00   = $0.10   (meets the flat band below)
 *     2% of $47.50  = $0.95   (meets the flat band above)
 *     0.5% of $190  = $0.95   (meets the flat band below)
 *
 * That matters for more than tidiness. A schedule whose rate DROPS at a
 * boundary without a flat bridge creates a cliff — at one point in design this
 * had 1% up to $100 then 0.5% above, which meant a $100 trade cost $1.00 and a
 * $101 trade cost $0.505. Users find that and trade $101. A flat bridge between
 * two rates is the fix, and it is why this shape has one.
 *
 * These breakpoints deliberately mirror a competitor's published schedule, so
 * the two are directly comparable at every size.
 */
export const CROSS_CHAIN_BANDS: readonly FeeBand[] = [
  { upToMicroUsd: 5_000_000n, flatMicroUsd: 100_000n }, // < $5      -> $0.10
  { upToMicroUsd: 47_500_000n, bps: 200 }, //              $5-47.50  -> 2%
  { upToMicroUsd: 190_000_000n, flatMicroUsd: 950_000n }, // $47.50-190 -> $0.95
  { upToMicroUsd: null, bps: 50 }, //                       > $190    -> 0.50%
] as const;

/** THE source-of-truth tier table. Everything else is derived from this. */
export const FEE_TIERS: Record<FeeTierId, FeeTier> = {
  // ── BONDING CURVE — founder-locked 2026-09-06, FLAT FOREVER, NO CLIFF ──
  // 0.50 creator / 0.10 referral / 0.20 LP / 0.50 house = 1.30%.
  //
  // The previous 45/15/70/0 was not merely a different number, it was FICTION:
  // nothing on chain split anything. programs/sigma-launchpad routed the whole
  // 130 bps to platform_treasury in one transfer and its CREATOR/REFERRAL/HOUSE
  // constants had zero readers. The program now enforces this exact split
  // (constants.rs + split_trade_fee in lib.rs), so these four numbers finally
  // describe behaviour instead of intent.
  //
  // `lp: 20` is real and is NOT paid out during bonding — the curve IS the
  // liquidity until graduation, so the program accrues it in Market.lp_fee_reserve
  // and folds it into the pool seed at graduation.
  //
  // The $15M cliff lives on dex_large and applies only AFTER graduation, where a
  // pool and a market cap exist. Nothing tiers during bonding.
  bonding: {
    id: "bonding",
    stage: "bonding",
    label: "Bonding curve",
    totalBps: 130, // 1.30%
    split: { creator: 50, referral: 10, house: 50, lp: 20 },
  },
  // ── BONDING CURVE, ROBINHOOD / EVM — founder-locked 2026-09-06 ──
  // 0.60 creator / 0.20 LP / 0.10 referral / 0.40 house = 1.30%. Same total as Solana, a
  // DIFFERENT split, and that is deliberate rather than drift.
  //
  // ⚠️ WHY THIS TIER HAD TO EXIST. Without it every Robinhood disclosure read
  // CREATOR_FEE_LABEL — the SOLANA constant — and understated the creator by
  // 20 bps on their own launch. A single module-level label cannot describe two
  // chains that pay differently, so the tier is the fix and the chain-aware
  // helpers below are how surfaces reach it.
  //
  // A REAL REFERRAL LEG, CARVED OUT OF THE CREATOR'S LEG. This block used to say
  // the EVM split had no such carve-out and that `referral: 0` was "a real zero,
  // not an unfilled placeholder". That is no longer true: SigmaBondingCurve
  // declares REFERRAL_FEE_BPS = 10 and credits claimable[referrer] on every
  // trade. The 10 bps came OUT of the creator's leg (70 -> 60); treasury is
  // whole at 40 and the trader's total never moved.
  //
  // ⚠️ THIS BLOCK SAID THE OPPOSITE — "carved out of treasury (40 -> 30)" —
  // three lines above a row whose house is 40. That was the model the contract
  // replaced, and its own header carries the same repudiation. Sigma's portion
  // is never touched by the referral on any contract (spec §0.1); a 30 written
  // here would have been copied into the next fee surface as Sigma's number.
  //
  // Where the slice lands when it cannot be paid is the contract's call
  // (_routeFee), and the two cases differ: a SELF-referral returns it to the
  // creator it was carved from, so the trader gains nothing; NO referrer folds
  // it to treasury via the remainder. §1.6 moves that second case to the
  // creator with the launch referral (unset → the creator keeps the whole
  // cut); this row follows the contract as written until that lands.
  //
  // Enforced on chain by contracts/evm/SigmaBondingCurve.sol, whose constructor
  // asserts the same four numbers sum to 130. This table mirrors that contract;
  // it does not drive it.
  bonding_evm: {
    id: "bonding_evm",
    stage: "bonding",
    label: "Bonding curve · Robinhood",
    totalBps: 130, // 1.30%
    split: { creator: 60, referral: 10, house: 40, lp: 20 },
  },
  // ── POST-GRADUATION AMM, ROBINHOOD / EVM ──
  // 0.60 creator / 0.20 lp / 0.10 referral / 0.40 house = 1.30%. Total, LP share
  // AND referral leg are now IDENTICAL to dex_standard — which is what a trader
  // and an LP actually compare; only the creator/house division differs.
  //
  // This block used to say Solana's referral leg was "folded into house here
  // because there is no referral programme on EVM to pay it to", and that
  // leaving a leg nothing pays would be a fiction. Both claims have inverted:
  // SigmaPool pays the referrer on chain, and the fiction would now be the
  // claim that it does not. The leg is carved OUT of the CREATOR's leg (70 ->
  // 60); house is whole at 40 — SigmaPool's HOUSE_FEE_BPS, "Sigma's leg, whole".
  //
  // ⚠️ THIS SAID "carved OUT of house", AND THAT A SELF-REFERRAL FOLDS TO HOUSE.
  // Both wrong, per SigmaPool._routeFee: a trader naming themselves returns the
  // slice to the creator it was carved from (so there is nothing to gain), and
  // only address(0) — no referrer at all — lands in house via the remainder.
  //
  // Enforced by contracts/evm/SigmaPool.sol, whose constructor asserts the same
  // four numbers sum to 130. This table mirrors the contract, not vice versa.
  //
  // NO LARGE-CAP CLIFF ENTRY. The $15M tier is Solana-only today: the EVM pool
  // has no large_cap flag and charges one rate at every size. When that
  // changes, it needs a tier here AND a setter there, in the same commit.
  dex_evm: {
    id: "dex_evm",
    stage: "dex",
    label: "AMM · Robinhood",
    totalBps: 130, // 1.30%
    split: { creator: 60, referral: 10, house: 40, lp: 20 },
    minMarketCapUsd: GRADUATION_MARKET_CAP_USD,
  },
  dex_standard: {
    id: "dex_standard",
    stage: "dex",
    label: "DEX · $69K–$15M",
    totalBps: 130, // 1.30%
    split: { creator: 40, referral: 10, house: 60, lp: 20 },
    minMarketCapUsd: GRADUATION_MARKET_CAP_USD,
    maxMarketCapUsd: DEX_LARGE_TIER_MARKET_CAP_USD,
  },
  dex_large: {
    id: "dex_large",
    stage: "dex",
    label: "DEX · past the cliff ($15M+)",
    totalBps: 30, // 0.30%
    split: { creator: 5, referral: 0, house: 5, lp: 20 },
    minMarketCapUsd: DEX_LARGE_TIER_MARKET_CAP_USD,
  },

  // ── NON-PLATFORM TOKENS — a pair Sigma did not launch ──
  // ⚠️ THESE ARE NOT THE BONDING SCHEDULE, AND THE DIFFERENCE IS NOT COSMETIC.
  // The DEX screener showed Sigma's PLATFORM bonding tier — 1.30% with a 0.50%
  // "Creator" leg and the line "Auto-switches to the DEX fee when $X graduates"
  // — on external Base / BNB / Ethereum / HyperEVM pairs. None of that exists
  // for a token Sigma never launched: no bonding curve to be on, no creator to
  // pay, and nothing to graduate. It overstated the rate by 2.6x on EVM and
  // named a recipient who does not exist.
  //
  // No creator leg and no LP leg: Sigma is routing someone else's pair, not
  // running the venue.
  nonplatform_solana: {
    id: "nonplatform_solana",
    stage: "nonplatform",
    label: "Non-platform token",
    totalBps: 70, // 0.70%
    split: { creator: 0, referral: 20, house: 50, lp: 0 },
  },
  nonplatform_evm: {
    id: "nonplatform_evm",
    stage: "nonplatform",
    label: "Non-platform token",
    totalBps: 50, // 0.50%
    split: { creator: 0, referral: 10, house: 40, lp: 0 },
  },
  // ── CROSS-CHAIN: A SEPARATE BUSINESS WITH SEPARATE COSTS ──
  // Buying a token on another chain is not a Sigma launch. There is no creator
  // to pay and no pool of ours to reward, so the split is house-only — which is
  // also why this can be priced independently of the Solana tiers without
  // touching them. `stage: "cross_chain"` keeps it outside resolveFeeTier's
  // reach, so it can never price a Solana trade (asserted by verify:fees).
  //
  // The schedule is BANDED, not a single rate — see CROSS_CHAIN_BANDS.
  // `totalBps` is the headline rate (the top band), which is what we advertise.
  // ⚠️ THIS BLOCK SAT NINE LINES ABOVE THE WRONG TIER. The non-platform
  // tiers were inserted between it and `cross_chain`, so every claim it
  // makes — house-only split, priced independently, outside
  // resolveFeeTier's reach — read as a description of
  // `nonplatform_solana`, and all three are false of that tier.
  cross_chain: {
    id: "cross_chain",
    stage: "cross_chain",
    label: "Cross-chain",
    totalBps: 50, // 0.50% — the rate above $190, and the headline number
    split: { creator: 0, referral: 0, house: 50, lp: 0 },
    bands: CROSS_CHAIN_BANDS,
    referralDiscountPct: 10,
  },
} as const;

/* ── Flat constant exports (derived from FEE_TIERS) ──────────────────── */
/*  Kept so existing imports keep working and so callers that only need a
 *  single number don't have to reach into the tier table. */

/** BONDING CURVE / PRESALE */
export const TRADE_FEE_BPS = FEE_TIERS.bonding.totalBps; // 130 · 1.30%
export const CREATOR_FEE_BPS = FEE_TIERS.bonding.split.creator; // 50 · 0.50%
export const REFERRAL_FEE_BPS = FEE_TIERS.bonding.split.referral; // 10 · 0.10%
export const HOUSE_FEE_BPS = FEE_TIERS.bonding.split.house; // 50 · 0.50%
/** LP's share of the bonding fee. Accrued on chain, paid into the pool at
 *  graduation — never paid out mid-bonding. */
export const LP_FEE_BPS = FEE_TIERS.bonding.split.lp; // 20 · 0.20%
/** @deprecated use REFERRAL_FEE_BPS — kept for back-compat. */
export const AFFILIATE_FEE_BPS = REFERRAL_FEE_BPS; // 10
/** House's GROSS share before the referral carve-out (house + referral).
 *  Matches what the treasury actually receives today, because the referral
 *  programme is not live and its leg is held in the treasury — see the note in
 *  programs/sigma-launchpad/src/constants.rs. */
export const PLATFORM_FEE_BPS = HOUSE_FEE_BPS + REFERRAL_FEE_BPS; // 60 · 0.60%
/** House's NET take once referrals ship and the 0.10% is paid out. */
export const PLATFORM_NET_FEE_BPS = HOUSE_FEE_BPS; // 50 · 0.50%

/** DEX · $69K–$15M (standard tier) */
export const DEX_TRADE_FEE_BPS = FEE_TIERS.dex_standard.totalBps; // 130 · 1.30%
export const DEX_CREATOR_FEE_BPS = FEE_TIERS.dex_standard.split.creator; // 40 · 0.40%
export const DEX_REFERRAL_FEE_BPS = FEE_TIERS.dex_standard.split.referral; // 10 · 0.10%
export const DEX_HOUSE_FEE_BPS = FEE_TIERS.dex_standard.split.house; // 60 · 0.60%
export const DEX_LP_FEE_BPS = FEE_TIERS.dex_standard.split.lp; // 20 · 0.20%
/** @deprecated DEX no longer pays trader cashback in the master model. */
export const DEX_CASHBACK_FEE_BPS = 0;
/** @deprecated use DEX_REFERRAL_FEE_BPS. */
export const DEX_AFFILIATE_FEE_BPS = DEX_REFERRAL_FEE_BPS; // 10
export const DEX_PLATFORM_NET_FEE_BPS = DEX_HOUSE_FEE_BPS; // 60 · 0.60%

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
export const CREATOR_FEE_LABEL = feeLabel(CREATOR_FEE_BPS); // "0.50%"
export const REFERRAL_FEE_LABEL = feeLabel(REFERRAL_FEE_BPS); // "0.10%"
export const HOUSE_FEE_LABEL = feeLabel(HOUSE_FEE_BPS); // "0.50%"
export const PLATFORM_FEE_LABEL = feeLabel(PLATFORM_FEE_BPS); // "0.60%"
export const AFFILIATE_FEE_LABEL = feeLabel(AFFILIATE_FEE_BPS); // "0.10%"
export const PLATFORM_NET_FEE_LABEL = feeLabel(PLATFORM_NET_FEE_BPS); // "0.50%"
/** LP's bonding-curve share as copy. */
export const LP_FEE_LABEL = feeLabel(LP_FEE_BPS); // "0.20%"

/** DEX labels. `DEX_TRADE_FEE_LABEL` is the standard (first) DEX tier. */
export const DEX_TRADE_FEE_LABEL = feeLabel(DEX_TRADE_FEE_BPS); // "1.30%"
export const DEX_PLATFORM_NET_FEE_LABEL = feeLabel(DEX_HOUSE_FEE_BPS); // "0.50%"
export const DEX_LP_FEE_LABEL = feeLabel(DEX_LP_FEE_BPS); // "0.20%"
/** Creator's share of a POST-GRADUATION swap. Distinct from
 *  CREATOR_FEE_LABEL, which is the bonding-curve share — conflating the two
 *  is why a dashboard line about locked graduation liquidity quoted the
 *  bonding number. */
export const DEX_CREATOR_FEE_LABEL = feeLabel(DEX_CREATOR_FEE_BPS); // "0.40%"
export const DEX_AFFILIATE_FEE_LABEL = feeLabel(DEX_REFERRAL_FEE_BPS); // "0.10%"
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
/** Which chain's economics apply. BOTH stages differ by chain: bonding_evm vs
 *  bonding, and dex_evm vs dex_standard/dex_large. The claim that the AMM was
 *  "Solana-only today, so the DEX tiers are shared" was already false when it
 *  was written — dex_evm exists and resolveFeeTier returns it for robinhood. */
export type FeeChain = "solana" | "robinhood";

export interface FeeStageInput {
  graduated?: boolean | null;
  bucket?: string | null;
  marketCapUsd?: number | null;
  /** Defaults to "solana" when absent, which keeps every existing caller on
   *  exactly the behaviour it had before this field existed. */
  chain?: FeeChain | null;
  /**
   * Did SIGMA launch this token?
   *
   * ⚠️ ABSENT MEANS "YES", to keep every pre-existing caller on the behaviour it
   * had — every one of them is a Sigma launch surface. The DEX screener is the
   * one caller that must pass false: its rows come from /api/market-tokens and
   * are external pairs on Base, BNB, Ethereum and HyperEVM, and it was
   * inheriting the platform bonding schedule for all of them.
   */
  isPlatformLaunch?: boolean | null;
}

/** Resolve the lifecycle stage from a token's current status. */
export function resolveFeeStage(token: FeeStageInput): FeeStage {
  // A token Sigma did not launch has no lifecycle here: it was never on a
  // bonding curve and cannot graduate off one. Checked FIRST, because both
  // clauses below would otherwise answer a question that does not apply.
  if (token.isPlatformLaunch === false) return "nonplatform";
  if (token.graduated === true) return "dex";
  if (token.bucket === "graduated") return "dex";
  return "bonding";
}

/**
 * Pick the DEX tier. Below the large-cap threshold → standard; at/above → large.
 * A missing/zero market cap defaults to standard (a freshly graduated token
 * starts ~$69K).
 *
 * ⚠️ MARKET CAP IS A PREDICTION OF THE TIER. IT IS NOT THE TIER.
 *
 * The chain does not read a market cap, a price, or an oracle. sigma-dex's
 * swap() derives the whole fee split from ONE BOOLEAN, `Pool.large_cap`
 * (programs/sigma-dex/src/lib.rs), and DEX_LARGE_TIER_MARKET_CAP_USD is dead
 * code inside the program — declared and never read. The flag is hard-set to
 * false by init_pool and can only be changed by the authority-gated
 * set_pool_tier, whose only callers today are test files.
 *
 * So a token ABOVE $15M is charged the STANDARD 1.30% on chain while this
 * function returns the 0.30% large tier — a fee shown to the user that is
 * 4.33x lower than the one they pay.
 *
 * ⚠️ "The quote path is already correct" USED TO FOLLOW HERE, AND IT WAS THE
 * SENTENCE THAT KEPT A REAL BUG ALIVE. quoteDexBuy does read the real flag via
 * dexTotalBps — but dexPoolDecode.ts hardcoded its STANDARD total at 125 after
 * the program moved to 130, so the quote path was mispricing every standard
 * trade while this comment vouched for it. It is 130 there now. Say only what
 * is pinned: the display can diverge from the tier, and the quote path is
 * correct exactly as long as dexPoolDecode's constants track the program.
 *
 * Pass `onChainLargeCap` wherever a pool snapshot is in hand — it is
 * authoritative and market cap is ignored. Callers that cannot supply it are
 * showing an estimate of what the tier WOULD be if a tier keeper existed.
 * Building that keeper is what makes the two agree; until then, prefer the
 * flag at every site that can reach one.
 */
export function resolveDexTier(
  marketCapUsd?: number | null,
  onChainLargeCap?: boolean | null
): FeeTier {
  // The chain's own answer wins outright when we have it.
  if (onChainLargeCap != null) {
    return onChainLargeCap ? FEE_TIERS.dex_large : FEE_TIERS.dex_standard;
  }
  if (marketCapUsd != null && marketCapUsd >= DEX_LARGE_TIER_MARKET_CAP_USD) {
    return FEE_TIERS.dex_large;
  }
  return FEE_TIERS.dex_standard;
}

/** Resolve the full fee tier for a token: bonding tier while on the curve,
 *  or the market-cap-appropriate DEX tier once graduated. */
export function resolveFeeTier(
  token: FeeStageInput,
  /** The pool's on-chain `large_cap` flag when known — authoritative over
   *  market cap. See resolveDexTier for why the two can disagree. */
  onChainLargeCap?: boolean | null
): FeeTier {
  const stage = resolveFeeStage(token);
  if (stage === "nonplatform") {
    // No cliff on either chain: Sigma is not the venue, so there is no pool
    // whose tier could change.
    return token.chain === "robinhood"
      ? FEE_TIERS.nonplatform_evm
      : FEE_TIERS.nonplatform_solana;
  }
  if (stage === "dex") {
    // The EVM pool has one rate at every size — no large_cap flag exists on it,
    // so passing a market cap here would imply a cliff the contract cannot
    // honour.
    if (token.chain === "robinhood") return FEE_TIERS.dex_evm;
    return resolveDexTier(token.marketCapUsd, onChainLargeCap);
  }
  return bondingTierFor(token.chain);
}

/**
 * Narrow any chain-ish string to the two the fee model distinguishes.
 *
 * ⚠️ THE OLD DOCBLOCK WAS WRONG, AND THE COMMENT IS WHERE THE BUG LIVED.
 * It said base / bnb "can never reach a bonding or DEX tier". They reached
 * FEE_TIERS.bonding every day, through this very function: the DEX screener
 * passes external Base / BNB / Ethereum / HyperEVM rows, everything not
 * literally "robinhood" folded to Solana, and resolveFeeStage read their "mid"
 * bucket as "bonding". A Base pair was quoted Sigma's Solana PLATFORM schedule.
 *
 * Every EVM chain now maps to the EVM side, because the fee model's two values
 * are really "the Solana schedule" and "the EVM schedule" — Robinhood is just
 * the only EVM chain Sigma launches on. For a PLATFORM launch that is
 * unchanged: a platform launch is only ever solana or robinhood. For a
 * NON-PLATFORM pair it is the difference between quoting 0.70% and 0.50%.
 */
const EVM_FEE_CHAINS = new Set(["robinhood", "ethereum", "base", "bnb", "bsc", "hyperevm"]);

export function toFeeChain(chain?: string | null): FeeChain {
  return chain && EVM_FEE_CHAINS.has(chain) ? "robinhood" : "solana";
}

/** The bonding tier for a chain. Absent/unknown → Solana, so a caller that has
 *  not been taught about chains keeps its previous behaviour rather than
 *  silently quoting EVM economics for a Solana launch. */
export function bondingTierFor(chain?: FeeChain | null): FeeTier {
  return chain === "robinhood" ? FEE_TIERS.bonding_evm : FEE_TIERS.bonding;
}

/* ── Chain-aware labels ───────────────────────────────────────────────────
 * Use these on any surface that can show a Robinhood launch. The bare
 * CREATOR_FEE_LABEL / HOUSE_FEE_LABEL constants below are the SOLANA numbers
 * and are correct only for a Solana launch. */

/** "0.50%" on Solana, "0.60%" on Robinhood — the EVM creator leg funds that
 *  chain's referral (70 -> 60), which is why the two differ by 10 rather than
 *  the 20 they did before creator-pays. */
export function creatorFeeLabelFor(chain?: FeeChain | null): string {
  return feeLabel(bondingTierFor(chain).split.creator);
}
/** Sigma's take at the BONDING stage: "0.60%" on Solana, "0.40%" on Robinhood.
 *
 *  ⚠️ THE OLD RATIONALE WAS FALSE ON BOTH HALVES. It read "house + referral,
 *  since the referral leg is held in treasury on Solana and does not exist on
 *  EVM" and added the referral unconditionally. EVM has a referral leg now, and
 *  under creator-pays that leg is carved out of the CREATOR's share on both
 *  chains — so adding it everywhere presented 10 bps of the creator's money as
 *  Sigma revenue.
 *
 *  The leg counts here only while it is DORMANT. On the Solana curve
 *  `split_trade_fee` routes it to the treasury because no curve-side referral
 *  payout exists yet, so those 10 bps really are Sigma's today and belong in
 *  this number. On the EVM curve SigmaBondingCurve credits claimable[referrer]
 *  per trade, so they are not.
 *
 *  Scope is the bonding stage by construction: every caller passes a chain and
 *  nothing else (chains/route.ts, LaunchCreateInline), and all of them describe
 *  what a creator will pay on a launch they are about to make. A graduated DEX
 *  pool reaches its numbers through resolveFeeTier, not through here. */
export function platformFeeLabelFor(chain?: FeeChain | null): string {
  const t = bondingTierFor(chain);
  // Matches bondingTierFor's own default: absent/unknown chain means Solana.
  const referralIsDormant = chain !== "robinhood";
  return feeLabel(t.split.house + (referralIsDormant ? t.split.referral : 0));
}
/** "0.20%" on both today, but read it from the tier rather than assuming. */
export function lpFeeLabelFor(chain?: FeeChain | null): string {
  return feeLabel(bondingTierFor(chain).split.lp);
}
/** "1.30%" on both. Kept chain-aware so a future divergence cannot go unnoticed. */
export function tradeFeeLabelFor(chain?: FeeChain | null): string {
  return feeLabel(bondingTierFor(chain).totalBps);
}

/* ── Fee computation ─────────────────────────────────────────────────── */

/** A trade's fee split, in basis points, broken out by recipient. Every
 *  field is a share of the trade notional; they sum to `totalBps`. */
export interface FeeRecipientsBps {
  /** Token creator. Paid on every trade, on both chains, always — no toggle
   *  redirects it. This said it was "redirected to `cashback` on the bonding
   *  curve when the coin's Cashback toggle is on"; nothing implements cashback
   *  and computeTradeFeesForTier no longer moves the leg. */
  creator: number;
  /** Referrer/affiliate. Folded into `house` when the trade is unreferred. */
  referral: number;
  /** House — the Sigma platform. */
  house: number;
  /** Liquidity providers. Same correction as FeeSplitBps.lp above: not
   *  DEX-only, the bonding tiers carry 20 bps. */
  lp: number;
  /** ALWAYS ZERO. Kept so the shape of the breakdown is stable for callers,
   *  but no program on either chain pays a trader rebate, so nothing ever
   *  populates it. See the CASHBACK note in computeTradeFeesForTier. */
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
  /** Bonding curve ONLY: whether the coin's per-coin Cashback toggle is on.
   *  It moves NO money — no program pays cashback, so the creator's share stays
   *  the creator's (see computeTradeFeesForTier). Ignored on the DEX.
   *  Default false. */
  cashbackEnabled?: boolean;
  /** Graduated tokens: market cap (USD) used to pick the DEX tier. Ignored
   *  on the bonding curve. */
  marketCapUsd?: number | null;
}

/** Compute the full fee split for a trade at a given tier. Applies the
 *  referral carve-out (referral → house when unreferred). The cashback toggle
 *  moves nothing: no program pays cashback, so the creator leg is always the
 *  creator's. */
export function computeTradeFeesForTier(
  tier: FeeTier,
  { hasReferrer = true, cashbackEnabled = false }: ComputeTradeFeesOptions = {}
): TradeFeeBreakdown {
  const s = tier.split;

  // Referral folds into the House when the trade is unreferred.
  const referral = hasReferrer ? s.referral : 0;
  let house = hasReferrer ? s.house : s.house + s.referral;

  // ⚠️ CASHBACK IS NOT PAID BY ANY PROGRAM, SO IT IS NOT SHOWN AS A SPLIT.
  //
  // This used to zero the creator leg and re-label it "Cashback" whenever the
  // per-coin toggle was on. On chain, `split_trade_fee`
  // (programs/sigma-launchpad/src/lib.rs) computes `leg(CREATOR_FEE_BPS)` and
  // pays the market creator, unconditionally — there is no cashback branch in
  // any program or contract (`git grep -i cashback -- programs/ contracts/`
  // returns nothing). So on a coin with the flag set, the Fast-Buy popover told
  // the trader "Cashback -> you 0.50%" and DROPPED the Creator row entirely
  // (rows are filtered by `bps > 0`), while the trader's 0.50% went to the
  // creator exactly as before. Both halves of that breakdown were false.
  //
  // The flag is ACCEPTED at creation — Cashback is the selectable default
  // destination (D1; client AND /api/launchpad/metadata) and implements
  // nothing on chain. This used to say the flag was refused; those refusals
  // were removed deliberately and verify:fees asserts the inverse. New rows
  // carry the flag as a matter of course, so this must be correct for every
  // launch, not only for legacy data. The breakdown shows what the chain does.
  //
  // `cashbackEnabled` is still accepted and still surfaces on the FEATURE list;
  // what it no longer does is move money on a screen where none moves on chain.
  const cashbackApplies = false;
  const creator = s.creator;
  const cashback = 0;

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
 *  DEX tier (resolveDexTier(...).split.lp) — 20 bps at BOTH tiers now, where it
 *  used to be 25 under $15M and 20 above — so the yield reflects the real fee
 *  the pool earns. Keep reading it from the tier rather than inlining 20: the
 *  two tiers agreeing today is a coincidence of values, not a guarantee. Concentrated positions scale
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
 *  Walks CROSS_CHAIN_BANDS. The referral is a DISCOUNT TO THE TRADER, not a
 *  payout to a referrer — the opposite of how the Solana tiers treat
 *  `split.referral`. Deliberate: it is how a referral code is presented
 *  competitively, and it keeps cross-chain revenue a single line rather than a
 *  split to reconcile.
 *
 *  The discount applies to EVERY band, including the flat ones, so a referred
 *  user is better off at every size rather than only above $190. */
export function computeCrossChainFeeMicroUsd(
  notionalMicroUsd: bigint,
  opts?: { referred?: boolean }
): bigint {
  const bands = FEE_TIERS.cross_chain.bands ?? [];
  let fee = 0n;
  for (const band of bands) {
    const within =
      band.upToMicroUsd === null || notionalMicroUsd < band.upToMicroUsd;
    if (!within) continue;
    fee =
      band.flatMicroUsd !== undefined
        ? band.flatMicroUsd
        : (notionalMicroUsd * BigInt(band.bps ?? 0)) / BigInt(BPS_DENOMINATOR);
    break;
  }
  if (opts?.referred) {
    const pct = FEE_TIERS.cross_chain.referralDiscountPct ?? 0;
    fee = (fee * BigInt(100 - pct)) / 100n;
  }
  return fee;
}

/** How the fee reads for THIS order, ALWAYS as a percentage: the EFFECTIVE
 *  rate (fee / notional), which in a flat band is what that flat dollar amount
 *  works out to at this size — $0.10 on a $2 order reads "5.00%". It
 *  deliberately does not print the headline 0.50%, which would be wrong for
 *  most sizes on a banded schedule. If a flat band should ever render as a
 *  dollar amount instead, that is a change to this function AND to every
 *  surface reading `sigmaFeeLabel` — it does not happen today. */
export function crossChainFeeLabel(
  notionalMicroUsd: bigint,
  referred?: boolean
): string {
  const fee = computeCrossChainFeeMicroUsd(notionalMicroUsd, { referred });
  if (notionalMicroUsd <= 0n) return "—";
  const pct = (Number(fee) / Number(notionalMicroUsd)) * 100;
  return `${pct.toFixed(2)}%`;
}
