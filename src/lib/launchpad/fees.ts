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
// ║       ├─ Creator     0.50%  ( 50 bps)  incl. the optional 0.10% below   ║
// ║       │    └─ Referral 0.10% ( 10 bps) A SLICE OF the creator's 50,     ║
// ║       │                                paid to the launch referral      ║
// ║       │                                partner when one is named        ║
// ║       ├─ Liquidity   0.20%  ( 20 bps)  accrues, seeds the pool          ║
// ║       └─ House/Sigma  0.60%  ( 60 bps)  NEVER touched by the referral   ║
// ║     The three legs — creator, liquidity, house — sum to the total. The   ║
// ║     referral is INSIDE the creator's leg and is not a fourth leg.       ║
// ║     FLAT FOREVER, NO CLIFF. The $15M tier below is post-graduation only. ║
// ║                                                                          ║
// ║  1b) BONDING CURVE (ROBINHOOD / EVM)   Total 1.30%  (130 bps)           ║
// ║       ├─ Creator     0.70%  ( 70 bps)  paid in ETH, never the token;    ║
// ║       │    └─ Referral 0.10% ( 10 bps) the same slice, same rule        ║
// ║       ├─ Liquidity   0.20%  ( 20 bps)                                   ║
// ║       └─ House/Sigma  0.40%  ( 40 bps)  whole — it funds no referral    ║
// ║     Enforced in contracts/evm/SigmaBondingCurve.sol, NOT from this file. ║
// ║     The chains split differently on purpose (founder 2026-09-06), but    ║
// ║     FEE_TIERS models BOTH sides — bonding_evm, dex_evm and               ║
// ║     nonplatform_evm all live here. Still never read a Robinhood          ║
// ║     disclosure off CREATOR_FEE_LABEL: that one is the SOLANA leg.        ║
// ║                                                                          ║
// ║  2) DEX (POST-GRADUATION)                                               ║
// ║     a) $69K – $15M market cap        Total 1.30%  (130 bps)            ║
// ║       ├─ Creator     0.50%  ( 50 bps)  incl. the optional 0.10% below   ║
// ║       │    └─ Team wallet 0.10% (10 bps) A SLICE OF the creator's 50,   ║
// ║       │                                 theirs when none is named      ║
// ║       ├─ House/Sigma  0.60%  ( 60 bps)  whole, attributed or not        ║
// ║       └─ Liquidity   0.20%  ( 20 bps)                                   ║
// ║     Creator + house + lp sum to the total; the slice is INSIDE creator. ║
// ║     ⚠️ THIS READ "Creator 0.40 / Referral 0.10" AS FOUR LEGS, so an     ║
// ║     unreferred swap folded the slice into Sigma's — quoting creator      ║
// ║     0.40% / Sigma 0.70% where sigma-dex pays 0.50% / 0.60%.             ║
// ║     b2) ROBINHOOD / EVM AMM         Total 1.30%  (130 bps)              ║
// ║       ├─ Creator     0.70%  ( 70 bps)  incl. the same optional 0.10%    ║
// ║       ├─ House/Sigma  0.40%  ( 40 bps)  whole, attributed or not        ║
// ║       └─ Liquidity   0.20%  ( 20 bps)                                   ║
// ║     Same correction, same 10 bps — contracts/evm/SigmaPool.sol.         ║
// ║     b) $15M+ market cap              Total 0.30%  ( 30 bps)            ║
// ║       ├─ Creator     0.05%  (  5 bps)                                   ║
// ║       ├─ Referral    0.00%  (  0 bps)                                   ║
// ║       ├─ House/Sigma  0.05%  (  5 bps)                                  ║
// ║       └─ Liquidity   0.20%  ( 20 bps)                                   ║
// ╠═══════════════════════════════════════════════════════════════════════╣
// ║  Referral — TWO DIFFERENT MECHANISMS, AND THE STAGE DECIDES WHICH.     ║
// ║                                                                          ║
// ║  BONDING STAGE: the LAUNCH REFERRAL (docs/TOKEN_CONTRACTS_SPEC.md      ║
// ║  §1.6). At creation the creator may name ONE partner wallet for the     ║
// ║  life of the curve; 0.10% of every trade is then paid to that wallet    ║
// ║  INSTEAD of the creator (creator 0.40 + partner 0.10 on Solana, 0.60    ║
// ║  + 0.10 on Robinhood). No partner → the creator receives the whole      ║
// ║  cut. It is a DELEGATION OF THE CREATOR'S OWN LEG: the liquidity and    ║
// ║  Sigma legs are identical with and without a partner, and the trader    ║
// ║  pays the same 1.30% either way. Never describe it as "on top".         ║
// ║  ⚠️ THIS BLOCK USED TO SAY the unattributed share "stays with the       ║
// ║  House" and that Solana "holds its 0.10% leg in treasury". Both are    ║
// ║  repealed: TREASURY_FEE_BPS is 60 on chain (it was 50 + the 10 it      ║
// ║  held), the launchpad no longer pays the referral to the treasury at   ║
// ║  all, and an unreferred launch leaves the slice with the CREATOR.      ║
// ║  Sigma's take did not move — which is the point.                       ║
// ║                                                                          ║
// ║  DEX STAGE: the ATTRIBUTION is still per-trade (§1.6 D8) — the AMM on  ║
// ║  both chains names a referrer per swap rather than once at creation.   ║
// ║  ⚠️ BUT THE MONEY RULE IS THE SAME AS BONDING, AND THIS BLOCK SAID IT  ║
// ║  WAS NOT. It said the slice is "a fourth leg beside the creator's and  ║
// ║  folds elsewhere when unattributed". It does not fold elsewhere: on    ║
// ║  sigma-dex the unattributed slice stays in the creator's 50 and Sigma  ║
// ║  takes STD_HOUSE_FEE_BPS = 60 either way; on SigmaPool `_routeFee`     ║
// ║  returns it to the creator's 70 and HOUSE_FEE_BPS = 40 either way.     ║
// ║  Both AMM tiers therefore carry `referralInsideCreator` too, and the   ║
// ║  fourth-leg shape survives only on `nonplatform_*`, which has no       ║
// ║  creator to return anything to. Every tier still states which — see    ║
// ║  `FeeTier.referralInsideCreator`.                                      ║
// ║                                                                          ║
// ║  Cashback: A BINARY FORK AT CREATION, LOCKED FOREVER (founder,         ║
// ║  2026-10-11). The creator either keeps their leg or redirects it to    ║
// ║  traders. On a Cashback launch the creator's leg of every trade        ║
// ║  (CREATOR_FEE_BPS, plus the referral slice when no partner is named)   ║
// ║  is redirected to the trader who paid it, on the curve and after       ║
// ║  graduation. Sigma's leg and the LP leg are untouched and the total    ║
// ║  never moves, so the breakdown shows creator 0 and a Cashback row      ║
// ║  equal to the creator leg, and the rows still sum to the total.        ║
// ║  Implemented on EVM in SigmaBondingCurve._routeFee (isCashback) and    ║
// ║  SigmaPool._rebateCashbackLeg (undeployed), pull-claimable; and on the ║
// ║  Solana CURVE (2026-10-11): create_launch_cashback locks the kind as   ║
// ║  the ["cashback", mint] PDA, and buy/sell/buy_v2/sell_v2 pay the leg   ║
// ║  back push-shaped - not charged on a buy, paid out with a sell - when  ║
// ║  that PDA rides in the remaining accounts; and on the Solana DEX (the  ║
// ║  same day): sigma_dex's swap reads the same PDA from its remaining     ║
// ║  accounts and pays the leg back on both directions, on SOL and quote   ║
// ║  pools alike. verify:fees section 4c pins the shape on every venue:    ║
// ║  the creator leg moves, Sigma's and the LP's do not, and no rate is    ║
// ║  added.                                                                ║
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
 *  is expressed in these terms.
 *
 *  ⚠️ WHAT SUMS TO THE TOTAL DEPENDS ON `FeeTier.referralInsideCreator`.
 *  On a tier with that flag — every tier that HAS a creator: both bonding
 *  tiers and both AMM tiers — `referral` is a SLICE OF `creator`, so
 *  `creator + house + lp === totalBps` and adding `referral` to that sum
 *  double-counts 10 bps. On a tier without it (`nonplatform_*`, where there is
 *  no creator) it is a fourth leg and all four sum to the total. Read the
 *  flag; never assume either shape.
 *
 *  This said the flagged shape was "both BONDING tiers" and the four-leg shape
 *  was "the DEX's per-trade referrer" — see the flag's own docblock for why
 *  that split was wrong on both chains' AMMs. */
export interface FeeSplitBps {
  /** Token creator. On every tier that pays one this is the creator's WHOLE
   *  leg, including the `referral` slice they may delegate out of it — the
   *  figure a creator is quoted before they choose to delegate any of it. */
  creator: number;
  /** The referral slice — the creator's optional TEAM WALLET, carved out of
   *  `creator` and left with the creator when none is named. The bonding tiers
   *  name it once at creation (§1.6); the AMM tiers attribute per trade (D8).
   *  Either way it is part of `creator` and never touches `house`. On a tier
   *  with no creator (`nonplatform_*`) it is a leg of its own and folds into
   *  `house` when unattributed. */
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
  /** True when `split.referral` is a SLICE OF `split.creator` rather than a
   *  leg beside it. Then `creator + house + lp === totalBps`, the creator
   *  keeps the slice when nobody was named, and `house` is the same number in
   *  both worlds. Absent/false is a leg of its own: four legs summing to the
   *  total, the slice folding into `house` when unattributed.
   *
   *  ⚠️ IT IS NOT A BONDING-ONLY FLAG ANY MORE, AND THAT WAS THE WHOLE DEFECT.
   *  This said "the LAUNCH REFERRAL (§1.6), which both bonding tiers use", and
   *  that the DEX tiers were the absent/false case. Both AMMs now carve the
   *  slice out of the CREATOR's leg and return it to the creator when no team
   *  wallet is named — sigma-dex's `STD_CREATOR 40 + STD_REFERRAL 10` and
   *  SigmaPool's `CREATOR 60 + REFERRAL 10` are the creator's 50 and 70
   *  divided, not a creator leg plus a house-funded extra. So all four trading
   *  tiers that HAVE a creator carry the flag, and the fold survives only
   *  where there is no creator to fold back to (`nonplatform_*`, where
   *  `creator` is 0 and Sigma is routing someone else's pair).
   *
   *  The MECHANISM still differs by stage — bonding names one partner for the
   *  life of the curve (§1.6), the AMM attributes per trade (D8) — but this
   *  flag is about the MONEY: whose leg the slice comes out of, and whether
   *  Sigma's leg moves with attribution. On every venue above, it does not.
   *
   *  `dex_large` deliberately has no flag: its `referral` is a real 0, so the
   *  fold is a no-op either way and setting it would claim a slice inside a
   *  leg that has none (verify:fees §1 asserts `0 < referral < creator` on
   *  every flagged tier, and would fail).
   *
   *  It is a FLAG rather than a tier-id check on purpose: three functions
   *  below and two gates have to branch on this, and a list of tier ids in
   *  five places is how the fifth one gets missed. */
  referralInsideCreator?: boolean;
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
  // 0.50 creator (0.10 of it delegable) / 0.20 LP / 0.60 house = 1.30%.
  //
  // ⚠️ THE 10 BPS MOVED SIDES, AND THE TOTAL DID NOT MOVE WITH IT (§1.6,
  // founder 2026-10-03). It used to be a fourth leg "held in treasury until
  // the referral programme ships", so Sigma's real take was 50 + 10 and
  // `house` here said 50. The launchpad now declares TREASURY_FEE_BPS = 60
  // and `split_trade_fee` computes `treasury = fee − creator − lp`, so the
  // same 60 bps reaches Sigma — the difference is where the OTHER 10 comes
  // from. It is the creator's now: `referral` below is a slice of their 50,
  // paid to the partner they named at creation and kept by them when they
  // named nobody. Hence `referralInsideCreator`, and hence creator + house +
  // lp — not all four fields — is what sums to 130.
  //
  // The previous 45/15/70/0 was not merely a different number, it was FICTION:
  // nothing on chain split anything. programs/sigma-launchpad routed the whole
  // 130 bps to platform_treasury in one transfer and its CREATOR/REFERRAL/HOUSE
  // constants had zero readers. The program now enforces this exact split
  // (constants.rs + split_trade_fee in lib.rs), so these numbers finally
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
    split: { creator: 50, referral: 10, house: 60, lp: 20 },
    referralInsideCreator: true,
  },
  // ── BONDING CURVE, ROBINHOOD / EVM — founder-locked 2026-09-06 ──
  // 0.70 creator (0.10 of it delegable) / 0.20 LP / 0.40 house = 1.30%. Same
  // total as Solana, a DIFFERENT split, and that is deliberate rather than drift.
  //
  // ⚠️ WHY THIS TIER HAD TO EXIST. Without it every Robinhood disclosure read
  // CREATOR_FEE_LABEL — the SOLANA constant — and understated the creator by
  // 20 bps on their own launch. A single module-level label cannot describe two
  // chains that pay differently, so the tier is the fix and the chain-aware
  // helpers below are how surfaces reach it.
  //
  // A REAL REFERRAL SLICE, CARVED OUT OF THE CREATOR'S LEG. This block used to
  // say the EVM split had no such carve-out and that `referral: 0` was "a real
  // zero, not an unfilled placeholder". That is no longer true: the curve
  // declares REFERRAL_FEE_BPS = 10 and pays it out of the creator's 70.
  //
  // ⚠️ THIS BLOCK SAID THE OPPOSITE — "carved out of treasury (40 -> 30)" —
  // three lines above a row whose house is 40. That was the model the contract
  // replaced, and its own header carries the same repudiation. Sigma's portion
  // is never touched by the referral on any contract (spec §0.1); a 30 written
  // here would have been copied into the next fee surface as Sigma's number.
  //
  // ⚠️ `creator` IS 70 HERE, NOT 60, AND THAT IS THE §1.6 CHANGE.
  // Under the retired PER-TRADE referrer the creator really did receive only
  // 60 on every referred trade and the slice went to whichever address the
  // TRADER named — so 60 was the creator's honest expectation. The launch
  // referral makes the partner the CREATOR's one-time choice: name nobody (the
  // overwhelmingly common case) and the whole 70 is theirs. A row that still
  // said 60 would understate a Robinhood creator's own leg by 10 bps on every
  // disclosure, which is the same class of defect this tier was added to fix.
  // The contract keeps its two constants (CREATOR 60 + REFERRAL 10 = this 70);
  // `referralInsideCreator` is how one row describes both.
  //
  // Where the slice lands when there is no partner is the contract's call
  // (_routeFee): it folds into the CREATOR's cut, never into Sigma's — the
  // one behaviour §1.6 changed on this chain beyond retiring the per-trade
  // `referrer` parameter (kept in the ABI, ignored on the curve; SigmaPool
  // keeps its own).
  //
  // Enforced on chain by contracts/evm/SigmaBondingCurve.sol, whose constructor
  // asserts its own constants sum to 130. This table mirrors that contract;
  // it does not drive it.
  bonding_evm: {
    id: "bonding_evm",
    stage: "bonding",
    label: "Bonding curve · Robinhood",
    totalBps: 130, // 1.30%
    split: { creator: 70, referral: 10, house: 40, lp: 20 },
    referralInsideCreator: true,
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
  // ⚠️ `creator` IS 70 HERE, NOT 60, AND IT IS THE GROSS CUT — same correction
  // bonding_evm already carries, now applied to the pool it mirrors. The row
  // read 60 with the slice BESIDE it, which is the contract's own encoding
  // (CREATOR_FEE_BPS 60 + REFERRAL_FEE_BPS 10) but NOT the shape this table
  // publishes. Under that shape an unreferred swap folded the slice into HOUSE,
  // so the fee popover quoted creator 0.60% / Sigma 0.50% on the overwhelmingly
  // common path while SigmaPool._routeFee pays creator 0.70% / Sigma 0.40%.
  // `referralInsideCreator` is how one row describes both numbers, and it is
  // the same flag, with the same meaning, as the two bonding tiers above:
  // creator + house + lp === totalBps, and HOUSE IS 40 EITHER WAY.
  //
  // Enforced by contracts/evm/SigmaPool.sol, whose constructor asserts its four
  // numbers (the NET creator 60 among them) sum to 130. This table mirrors the
  // contract, not vice versa — it just states the creator's leg gross, because
  // the gross figure is the one a creator is quoted.
  //
  // NO LARGE-CAP CLIFF ENTRY. The $15M tier is Solana-only today: the EVM pool
  // has no large_cap flag and charges one rate at every size. When that
  // changes, it needs a tier here AND a setter there, in the same commit.
  dex_evm: {
    id: "dex_evm",
    stage: "dex",
    label: "AMM · Robinhood",
    totalBps: 130, // 1.30%
    split: { creator: 70, referral: 10, house: 40, lp: 20 },
    minMarketCapUsd: GRADUATION_MARKET_CAP_USD,
    referralInsideCreator: true,
  },
  // ── POST-GRADUATION AMM, SOLANA (TIER 1, $69K–$15M) ──
  // 0.50 creator (0.10 of it delegable) / 0.20 LP / 0.60 house = 1.30%.
  //
  // ⚠️ SAME CORRECTION AS dex_evm, AND THE SAME 10 BPS. `creator` read 40 with
  // the slice beside it — sigma-dex's own encoding (STD_CREATOR_FEE_BPS 40 +
  // STD_REFERRAL_FEE_BPS 10) — so an unreferred swap folded the slice into
  // house and the popover quoted creator 0.40% / Sigma 0.70%. The DEX program
  // pays Sigma STD_HOUSE_FEE_BPS = 60 and nothing else, on every trade,
  // attributed or not; the unattributed slice goes back to the creator's 50.
  // A row that still said 40 overstated Sigma by 10 bps and understated the
  // creator by 10 on the common path — the retired fold, one venue over.
  //
  // THE SLICE IS THE CREATOR'S OPTIONAL TEAM WALLET, never an extra charge: the
  // trader pays 1.30% with or without one, and Sigma's 60 is untouched by it
  // (spec §0.1). Hence `referralInsideCreator` — creator + house + lp === 130.
  dex_standard: {
    id: "dex_standard",
    stage: "dex",
    label: "DEX · $69K–$15M",
    totalBps: 130, // 1.30%
    split: { creator: 50, referral: 10, house: 60, lp: 20 },
    minMarketCapUsd: GRADUATION_MARKET_CAP_USD,
    maxMarketCapUsd: DEX_LARGE_TIER_MARKET_CAP_USD,
    referralInsideCreator: true,
  },
  // NO `referralInsideCreator` HERE, AND IT IS NOT AN OVERSIGHT. Past the cliff
  // the referral is a real 0, so there is no slice to be inside anything: the
  // flag would change no rendered figure (the fold adds 0) while claiming a
  // carve-out that does not exist, and verify:fees §1 — which requires
  // `0 < referral < creator` on every flagged tier — would fail. Four legs or
  // three, this tier renders creator 5 / house 5 / lp 20 either way.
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
/** The creator's WHOLE bonding leg, including the 10 bps they may delegate to
 *  a launch referral partner. Mirrors the launchpad's CREATOR_FEE_BPS. */
export const CREATOR_FEE_BPS = FEE_TIERS.bonding.split.creator; // 50 · 0.50%
/** The launch referral slice — part of CREATOR_FEE_BPS above, never beside it
 *  (§1.6). Mirrors the launchpad's REFERRAL_FEE_BPS. */
export const REFERRAL_FEE_BPS = FEE_TIERS.bonding.split.referral; // 10 · 0.10%
/** Sigma's bonding leg. Mirrors the launchpad's TREASURY_FEE_BPS, which went
 *  50 → 60 with §1.6 WITHOUT changing Sigma's take: it was 50 plus the 10 it
 *  held for a referral programme that never paid out. */
export const HOUSE_FEE_BPS = FEE_TIERS.bonding.split.house; // 60 · 0.60%
/** LP's share of the bonding fee. Accrued on chain, paid into the pool at
 *  graduation — never paid out mid-bonding. */
export const LP_FEE_BPS = FEE_TIERS.bonding.split.lp; // 20 · 0.20%
/** @deprecated use REFERRAL_FEE_BPS — kept for back-compat. */
export const AFFILIATE_FEE_BPS = REFERRAL_FEE_BPS; // 10
/** What the treasury receives on a bonding trade. 0.60%.
 *
 *  ⚠️ IT IS `HOUSE_FEE_BPS` NOW, NOT `HOUSE + REFERRAL`. The old expression
 *  was right for the old model — the 10 bps sat in the treasury waiting for a
 *  referral programme — and it produced the same 60 by adding 50 + 10. Under
 *  §1.6 the referral comes out of the CREATOR's leg, so adding it here would
 *  present 10 bps of the creator's money as Sigma revenue and print 0.70%. */
export const PLATFORM_FEE_BPS = HOUSE_FEE_BPS; // 60 · 0.60%
/** House's NET take. IDENTICAL to PLATFORM_FEE_BPS, and now identical BY
 *  CONSTRUCTION rather than by coincidence: no referral is ever paid out of
 *  Sigma's leg, on either chain, so there is no gross/net distinction left to
 *  draw. Both names are kept because surfaces import both. */
export const PLATFORM_NET_FEE_BPS = HOUSE_FEE_BPS; // 60 · 0.60%

/** DEX · $69K–$15M (standard tier) */
export const DEX_TRADE_FEE_BPS = FEE_TIERS.dex_standard.totalBps; // 130 · 1.30%
/** The creator's WHOLE Tier-1 AMM leg, including the 10 bps they may delegate
 *  to a team wallet — the figure sigma-dex pays a creator who named nobody.
 *
 *  ⚠️ IT IS 50 NOW, NOT 40. It read `STD_CREATOR_FEE_BPS` (40), the program's
 *  constant NET of the slice, so every surface importing it quoted the
 *  delegated figure to creators who had delegated nothing. */
export const DEX_CREATOR_FEE_BPS = FEE_TIERS.dex_standard.split.creator; // 50 · 0.50%
/** The team-wallet slice — part of DEX_CREATOR_FEE_BPS above, never beside it.
 *  Mirrors sigma-dex's STD_REFERRAL_FEE_BPS. */
export const DEX_REFERRAL_FEE_BPS = FEE_TIERS.dex_standard.split.referral; // 10 · 0.10%
/** Sigma's Tier-1 AMM leg — STD_HOUSE_FEE_BPS, whole, attributed or not. */
export const DEX_HOUSE_FEE_BPS = FEE_TIERS.dex_standard.split.house; // 60 · 0.60%
export const DEX_LP_FEE_BPS = FEE_TIERS.dex_standard.split.lp; // 20 · 0.20%
/** @deprecated Cashback is not a RATE: on a Cashback pool the creator leg itself
 *  is redirected to the trader (SigmaPool.setCashback / _rebateCashbackLeg). Kept
 *  at 0 for the old shape; nothing reads it. */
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
export const HOUSE_FEE_LABEL = feeLabel(HOUSE_FEE_BPS); // "0.60%"
export const PLATFORM_FEE_LABEL = feeLabel(PLATFORM_FEE_BPS); // "0.60%"
export const AFFILIATE_FEE_LABEL = feeLabel(AFFILIATE_FEE_BPS); // "0.10%"
export const PLATFORM_NET_FEE_LABEL = feeLabel(PLATFORM_NET_FEE_BPS); // "0.60%"
/** LP's bonding-curve share as copy. */
export const LP_FEE_LABEL = feeLabel(LP_FEE_BPS); // "0.20%"

/** DEX labels. `DEX_TRADE_FEE_LABEL` is the standard (first) DEX tier. */
export const DEX_TRADE_FEE_LABEL = feeLabel(DEX_TRADE_FEE_BPS); // "1.30%"
export const DEX_PLATFORM_NET_FEE_LABEL = feeLabel(DEX_HOUSE_FEE_BPS); // "0.60%"
export const DEX_LP_FEE_LABEL = feeLabel(DEX_LP_FEE_BPS); // "0.20%"
/** Creator's WHOLE share of a POST-GRADUATION swap. Distinct from
 *  CREATOR_FEE_LABEL, which is the bonding-curve share — conflating the two
 *  is why a dashboard line about locked graduation liquidity quoted the
 *  bonding number. Includes the optional team-wallet slice, for the same
 *  reason CREATOR_FEE_LABEL does: delegating is the creator's own choice and
 *  most make it for nobody. */
export const DEX_CREATOR_FEE_LABEL = feeLabel(DEX_CREATOR_FEE_BPS); // "0.50%"
export const DEX_AFFILIATE_FEE_LABEL = feeLabel(DEX_REFERRAL_FEE_BPS); // "0.10%"
export const DEX_LARGE_TRADE_FEE_LABEL = feeLabel(DEX_LARGE_TRADE_FEE_BPS); // "0.30%"

/* The old per-toggle helpers (`creatorFeeBps` / `traderCashbackBps`) are gone:
 * they switched on the Solana constant with no chain axis and had no callers.
 * The one rule is computeTradeFeesForTier — tier-aware: every platform tier
 * (both EVM tiers, the Solana curve and both Solana DEX tiers) pays the rebate
 * since the sigma_dex append (2026-10-11); the non-platform tiers never do. */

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

/** The creator's WHOLE leg: "0.50%" on Solana, "0.70%" on Robinhood.
 *
 *  ⚠️ IT INCLUDES THE 10 BPS THEY MAY DELEGATE (§1.6), and that is the honest
 *  number for this label: naming a partner is the creator's own choice, made
 *  once at creation, and most launches name nobody — so a label net of the
 *  slice would understate what the median creator is paid. A surface that
 *  needs the split prints `creatorNetFeeLabelFor` + `referralFeeLabelFor`
 *  beside it; the create form's referral field does exactly that.
 *
 *  This said "0.60% on Robinhood" while the per-trade referrer was live,
 *  which was correct then — see the bonding_evm block. */
export function creatorFeeLabelFor(chain?: FeeChain | null): string {
  return feeLabel(bondingTierFor(chain).split.creator);
}
/** The launch referral slice: "0.10%" on both chains (§1.6). Zero on a tier
 *  that has no launch referral, so a caller cannot print the DEX's per-trade
 *  leg as if a creator had delegated it. */
export function referralFeeLabelFor(chain?: FeeChain | null): string {
  return feeLabel(launchReferralBpsFor(chain));
}
/** The launch referral slice in bps — 10 while the tier carries one, else 0. */
export function launchReferralBpsFor(chain?: FeeChain | null): number {
  const t = bondingTierFor(chain);
  return t.referralInsideCreator ? t.split.referral : 0;
}
/** What the CREATOR keeps once a partner is named: "0.40%" on Solana, "0.60%"
 *  on Robinhood. Only meaningful beside `referralFeeLabelFor` — the pair is
 *  the creator's own leg divided, never a new fee. */
export function creatorNetFeeLabelFor(chain?: FeeChain | null): string {
  return feeLabel(
    bondingTierFor(chain).split.creator - launchReferralBpsFor(chain)
  );
}
/** Sigma's take at the BONDING stage: "0.60%" on Solana, "0.40%" on Robinhood.
 *  The same two figures this printed before §1.6 — Sigma's take did not move.
 *
 *  ⚠️ IT IS `split.house` ALONE NOW, ON BOTH CHAINS. This used to add the
 *  referral leg on Solana, with a careful rationale: the leg was DORMANT there,
 *  routed to the treasury by `split_trade_fee` because no curve-side payout
 *  existed, so those 10 bps really were Sigma's. That is over — the launchpad
 *  declares TREASURY_FEE_BPS = 60 and pays the referral out of the creator's
 *  leg or not at all (§1.6). The addition would now double-count 10 bps and
 *  print 0.70%, presenting the creator's money as Sigma revenue.
 *
 *  ⚠️ A DUPLICATE OF THIS RULE LIVES IN src/lib/launchpad/badges.ts
 *  (`sigmaBpsFor`, which goldHourFeeLabelFor and verify-badges read). It still
 *  adds the Solana referral and must drop that term for the same reason.
 *
 *  Scope is the bonding stage by construction: every caller passes a chain and
 *  nothing else (chains/route.ts, LaunchCreateInline), and all of them describe
 *  what a creator will pay on a launch they are about to make. A graduated DEX
 *  pool reaches its numbers through resolveFeeTier, not through here. */
export function platformFeeLabelFor(chain?: FeeChain | null): string {
  return feeLabel(bondingTierFor(chain).split.house);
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
  /** Token creator. Paid on every trade, on both chains — unless the launch
   *  is Cashback, a fork locked at creation that redirects this whole leg to
   *  the trader who paid it (`cashback` below carries it then, and this is 0).
   *  Sigma's leg and the LP leg never move. */
  creator: number;
  /** The referral, as ACTUALLY PAID on this trade — unlike FeeSplitBps.referral
   *  this is never inside `creator`. On every tier that has a creator (bonding
   *  AND both AMMs) it was taken out of the creator's leg above and is 0 when
   *  nobody is named, leaving the creator whole; on `nonplatform_*` it is its
   *  own leg and is 0 when unattributed, having folded into `house`. Every
   *  field here sums to `totalBps` in both cases. */
  referral: number;
  /** House — the Sigma platform. On every tier that has a creator it is the
   *  same number with and without a referral, on both chains and at both
   *  stages: the team-wallet slice never touches Sigma's leg. This said
   *  "on a bonding tier", which read as a licence for the AMM to differ. */
  house: number;
  /** Liquidity providers. Same correction as FeeSplitBps.lp above: not
   *  DEX-only, the bonding tiers carry 20 bps. */
  lp: number;
  /** The creator leg, when the launch is Cashback and the chain pays it:
   *  EVM (SigmaBondingCurve / SigmaPool) and the Solana CURVE (the launchpad's
   *  create_launch_cashback + the trade handlers, 2026-10-11) and both Solana
   *  DEX tiers (the sigma_dex append, the same day); 0 on every other kind.
   *  See the CASHBACK note in computeTradeFeesForTier. */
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
  /** Whether the Cashback redirect was applied to this breakdown — the launch
   *  is Cashback AND the tier is one whose chain pays it (both EVM tiers and
   *  the Solana curve; not the Solana DEX tiers yet). */
  cashbackEnabled: boolean;
}

export interface ComputeTradeFeesOptions {
  /** Is there a referral to pay?
   *
   *  Every tier with a creator (`referralInsideCreator` — both bonding tiers,
   *  both AMM tiers): a team wallet is named, so the slice comes out of the
   *  creator's leg instead of staying with them. The House is the same either
   *  way — pass `false` for the unnamed case, which is most trades.
   *
   *  `nonplatform_*`: the trade is attributed to a referrer, so the referral
   *  leg goes to them instead of folding into the House.
   *
   *  ⚠️ THIS DESCRIBED THE DEX TIERS AS THE FOLDING CASE. They are not, on
   *  either chain — see `FeeTier.referralInsideCreator`.
   *
   *  Defaults to true so the canonical published split is shown. */
  hasReferrer?: boolean;
  /** Whether the launch is the Cashback kind (locked at creation). On EVM
   *  tiers, curve AND pool, and on every Solana platform tier (curve and both
   *  DEX tiers) it moves the whole creator leg to `cashback`; the non-platform
   *  tiers move nothing (see computeTradeFeesForTier). Default false. */
  cashbackEnabled?: boolean;
  /** Graduated tokens: market cap (USD) used to pick the DEX tier. Ignored
   *  on the bonding curve. */
  marketCapUsd?: number | null;
}

/** Compute the full fee split for a trade at a given tier. Applies whichever
 *  referral rule the tier carries (see `FeeTier.referralInsideCreator`). On a
 *  Cashback launch the creator leg is redirected to the trader — exactly that
 *  leg, on every platform tier (both EVM tiers, the Solana curve and both
 *  Solana DEX tiers — `cashbackPaidOnTier`); never on a non-platform tier. */
export function computeTradeFeesForTier(
  tier: FeeTier,
  { hasReferrer = true, cashbackEnabled = false }: ComputeTradeFeesOptions = {}
): TradeFeeBreakdown {
  const s = tier.split;

  // ── TWO RULES, AND THE TIER SAYS WHICH ──
  // Slice inside the creator (`referralInsideCreator` — both bonding tiers AND
  // both AMM tiers): the slice is part of the CREATOR's leg, so it moves
  // between the creator and their team wallet and the House never sees it.
  // That is the invariant both chains enforce — Sigma's leg is a function of
  // the fee alone — and the breakdown has to show the same thing or a fee
  // popover would claim the team wallet was paid by Sigma.
  //
  // Leg of its own (`nonplatform_*`): the slice folds into the House when the
  // trade is unattributed, because there is no creator leg to fold it back
  // into — Sigma is routing a pair it did not launch.
  //
  // ⚠️ THE BRANCH IS UNCHANGED; WHAT MOVED IS THE DATA. The AMM tiers used to
  // take the `else` path, so an unreferred swap added the slice to `house` and
  // understated the creator by 10 bps on both chains. They now declare the
  // flag and a GROSS creator leg, which is the shape the programs actually
  // pay. Fixing it here instead — by special-casing a list of tier ids — is
  // what the flag exists to prevent (see its docblock).
  const insideCreator = tier.referralInsideCreator === true;
  const referral = hasReferrer ? s.referral : 0;
  let house = insideCreator ? s.house : hasReferrer ? s.house : s.house + s.referral;

  // ── CASHBACK: THE CREATOR LEG, REDIRECTED TO THE TRADER ──
  // A binary fork at creation, locked forever (founder, 2026-10-11). On a
  // Cashback launch the contracts credit the creator's leg to the trader who
  // paid it — SigmaBondingCurve._routeFee under `isCashback`, and
  // SigmaPool._rebateCashbackLeg after the pinned splitter — so the breakdown
  // moves exactly that leg from the Creator row to the Cashback row. Sigma's
  // leg (`house`) and `lp` are untouched, the referral slice is taken first
  // as on every kind (§1.6), and the rows still sum to the total.
  //
  // This block used to zero the creator leg and re-label it "Cashback" when
  // NO program paid it, then swung to "moves nothing" when the refusal was
  // lifted. Both were right for their day; the contract exists now.
  //
  // WHICH TIERS PAY IT, AS OF 2026-10-11 — the literal verify:fees §4c pins.
  //   bonding_evm, dex_evm — live: SigmaBondingCurve._routeFee / SigmaPool.
  //   bonding              — LIVE NOW, the Solana launchpad curve. The append
  //                          landed: create_launch_cashback locks the kind as
  //                          the ["cashback", mint] PDA, and buy / sell /
  //                          buy_v2 / sell_v2 pay the creator leg back to the
  //                          trader — not charged on a buy, paid out with a
  //                          sell — when the client appends that PDA
  //                          (lib.rs find_cashback_config; the house client
  //                          always does).
  //   dex_standard, dex_large — LIVE NOW too (same day): sigma_dex's swap
  //                          reads the same ["cashback", mint] PDA from its
  //                          remaining accounts (lib.rs find_cashback_config)
  //                          and pays `fees.creator` back to the trader on
  //                          both directions — on the LARGE tier that is the
  //                          5 bps the tier gives the creator, which is why
  //                          the row is derived, never typed.
  //   every other tier     — never: no creator leg to redirect.
  const cashbackPaidOnTier =
    tier.id === "bonding_evm" ||
    tier.id === "dex_evm" ||
    tier.id === "bonding" ||
    tier.id === "dex_standard" ||
    tier.id === "dex_large";
  const cashbackApplies = cashbackEnabled && cashbackPaidOnTier;
  // On a launch-referral tier the partner's slice comes OUT of this number, so
  // the rows still add up to the total; on a per-trade-referrer tier the
  // creator's leg is untouched by attribution.
  const creatorLeg = insideCreator ? s.creator - referral : s.creator;
  const creator = cashbackApplies ? 0 : creatorLeg;
  const cashback = cashbackApplies ? creatorLeg : 0;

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
