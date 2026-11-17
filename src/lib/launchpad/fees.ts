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
// ║               WHO DECIDES IT: the pool. On every swap the Solana DEX    ║
// ║               compares supply x SOL reserves / token reserves, read     ║
// ║               before the trade, against a fixed line of 170,455 SOL     ║
// ║               (about $15M when it was set). No oracle, no keeper, no    ║
// ║               flag. Below the line it is back at 1.30% at once. The     ║
// ║               dollar figure is a display estimate, never the rule.      ║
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
// ║     The 0.10% slice is the LEGACY partner rule (markets created before  ║
// ║     2026-10-11); a SPLIT launch divides the whole creator leg team /    ║
// ║     dev / holders by its own locked ratios — see FEE SPLIT below.       ║
// ║     FLAT FOREVER, NO CLIFF. The $15M tier below is post-graduation only. ║
// ║                                                                          ║
// ║  1b) BONDING CURVE (ROBINHOOD / EVM)   Total 1.30%  (130 bps)           ║
// ║       ├─ Creator     0.70%  ( 70 bps)  paid in ETH, never the token;    ║
// ║       │                                NO fixed slice: the team share   ║
// ║       │                                is the launch's split (below)    ║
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
// ║       ├─ Creator     0.70%  ( 70 bps)  divided by the launch's split    ║
// ║       ├─ House/Sigma  0.40%  ( 40 bps)  whole, attributed or not        ║
// ║       └─ Liquidity   0.20%  ( 20 bps)                                   ║
// ║     No fixed slice on EVM at all — contracts/evm/SigmaPool.sol.         ║
// ║     b) $15M+ market cap              Total 0.30%  ( 30 bps)            ║
// ║       ├─ Creator     0.05%  (  5 bps)                                   ║
// ║       ├─ Referral    0.00%  (  0 bps)                                   ║
// ║       ├─ House/Sigma  0.05%  (  5 bps)                                  ║
// ║       └─ Liquidity   0.20%  ( 20 bps)                                   ║
// ╠═══════════════════════════════════════════════════════════════════════╣
// ║  Referral — TWO DIFFERENT MECHANISMS, AND THE STAGE DECIDES WHICH.     ║
// ║  ⚠️ LEGACY PATH. Everything in this block is the FIXED 10-bps rule a   ║
// ║  market created before the fee-split pivot trades on. On a SPLIT       ║
// ║  launch the team wallet IS the referral partner, at the TEAM share the ║
// ║  creator set at creation (`LaunchSplitBps.teamBps`), and the chain     ║
// ║  REFUSES a trade that hides the team wallet (TeamWalletMissing) rather ║
// ║  than folding the share to the creator. The LaunchReferral PDA is not  ║
// ║  consulted on a split market.                                          ║
// ║                                                                          ║
// ║  BONDING STAGE: the LAUNCH REFERRAL (docs/TOKEN_CONTRACTS_SPEC.md      ║
// ║  §1.6). At creation the creator may name ONE partner wallet for the     ║
// ║  life of the curve; 0.10% of every trade is then paid to that wallet    ║
// ║  INSTEAD of the creator (creator 0.40 + partner 0.10 on Solana — the    ║
// ║  deployed launchpad; the EVM contracts were undeployed and the pivot    ║
// ║  retired their fixed slice outright, so no EVM market ever paid one).   ║
// ║  No partner → the creator receives the whole                           ║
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
// ║  FEE SPLIT — THE CREATOR LEG, DIVIDED AT CREATION (founder, 2026-10-11, ║
// ║  docs/fee-split-pivot-2026-10-11.md §6). The retired rebate kind is   ║
// ║  GONE — nothing of it was deployed, and every symbol left with it. On  ║
// ║  every new launch the creator leg is divided across THREE destinations ║
// ║  — the TEAM wallet (the launch referral partner, at the rate the       ║
// ║  creator set), the DEV (the creator; Big Red redirects this share) and ║
// ║  HOLDERS (Gold, the one holders destination) — by three whole-bps      ║
// ║  sliders that must sum to the leg: 50 on Solana, 70 on the EVM curve   ║
// ║  and pool (the EVM 404's leg is 50 — D17 — built on its own branch).   ║
// ║  Locked at creation: no setter, no admin key. On every venue each      ║
// ║  share is applied as a RATIO of THAT tier's creator leg — cut = leg ×  ║
// ║  share / LEG — so one split divides the curve's 50, the standard AMM's ║
// ║  50 and the large tier's 5 alike; team and holders floor, the dev      ║
// ║  takes the remainder (dust to the dev). Sigma's leg and the LP leg are ║
// ║  untouched and the total never moves. The Golden Hour waives the       ║
// ║  HOLDERS share only (O4): team and dev are paid in the hour, and a     ║
// ║  launch with holders 0 has no hour (255). A market with no split —     ║
// ║  every launch before the pivot — trades the LEGACY path: the whole leg ║
// ║  to the creator, less the fixed 10-bps slice when a partner was named. ║
// ║  Model: `LaunchSplitBps`, `splitCutsForTier`, `computeTradeFeesForTier`║
// ║  ({ split, goldHour }); verify:fees §4c pins the shape on every venue. ║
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

/** Approx market cap at which a bonding-curve token graduates to the DEX.
 *
 *  ⚠️ A TYPED APPROXIMATION OVER THE STANDARD 1B SUPPLY. The figure is the
 *  curve's graduation price × the launchpad's `TOTAL_SUPPLY` (1e9 tokens) at a
 *  SOL/USD rate of the day it was written; nothing here reads the mint. A ZERO
 *  CAPITAL launch (docs/zero-capital-launch-2026-11-06.md §3) mints 1.03e9 —
 *  the same price at every point, 3% more tokens — so its FDV at graduation is
 *  1.03× this (~$71K at the same rate). Unchanged on purpose: this constant is
 *  copy and a DEX-tier threshold for standard launches, and a FDV surface that
 *  wants the exact figure must read `mint.supply`, never a constant. */
export const GRADUATION_MARKET_CAP_USD = 69_000;
/** The large-tier line, IN DOLLARS, FOR DISPLAY ONLY.
 *
 *  The chain has no dollar figure. The Solana DEX compares the pool's own
 *  market cap in SOL against LARGE_TIER_MARKET_CAP_LAMPORTS (170,455 SOL —
 *  src/lib/solana/dexPoolDecode.ts, mirroring the program), which was about
 *  $15M at about $88/SOL when it was set. As SOL moves, the dollar value of
 *  that line moves with it and this constant does not. So this is copy and an
 *  ESTIMATE for surfaces that hold no pool read; it never decides a fee. */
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
 *  On a tier with that flag — the two SOLANA tiers that have a creator and a
 *  deployed legacy slice: the curve and the standard AMM — `referral` is a
 *  SLICE OF `creator`, so `creator + house + lp === totalBps` and adding
 *  `referral` to that sum double-counts 10 bps. On a tier without it, either
 *  `referral` is 0 (the EVM tiers — the fixed slice never existed there; the
 *  split's team share replaced it before any EVM market was deployed — and
 *  `dex_large`) or it is a fourth leg of its own (`nonplatform_*`, where there
 *  is no creator) and all four sum to the total. Read the flag; never assume
 *  either shape.
 *
 *  This said the flagged shape was "both BONDING tiers" and the four-leg shape
 *  was "the DEX's per-trade referrer" — see the flag's own docblock for why
 *  that split was wrong on both chains' AMMs. */
export interface FeeSplitBps {
  /** Token creator. On every tier that pays one this is the creator's WHOLE
   *  leg, including the `referral` slice they may delegate out of it — the
   *  figure a creator is quoted before they choose to delegate any of it. */
  creator: number;
  /** The LEGACY referral slice — the fixed 10 bps a pre-pivot market pays its
   *  optional TEAM WALLET, carved out of `creator` and left with the creator
   *  when none is named. The bonding tiers name it once at creation (§1.6); the
   *  AMM tiers read the same PDA after graduation. Either way it is part of
   *  `creator` and never touches `house`. On a tier with no creator
   *  (`nonplatform_*`) it is a leg of its own and folds into `house` when
   *  unattributed. A SPLIT launch (2026-10-11) never reads this field: its team
   *  share is `LaunchSplitBps.teamBps`, applied as a ratio of `creator`. */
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
   *  ⚠️ IT IS NOT A BONDING-ONLY FLAG, AND THAT WAS THE WHOLE DEFECT. This
   *  said "the LAUNCH REFERRAL (§1.6), which both bonding tiers use", and that
   *  the DEX tiers were the absent/false case. The Solana AMM carves the slice
   *  out of the CREATOR's leg and returns it to the creator when no team
   *  wallet is named — sigma-dex's `STD_CREATOR 40 + STD_REFERRAL 10` is the
   *  creator's 50 divided, not a creator leg plus a house-funded extra. So
   *  both SOLANA tiers that have a creator carry the flag, and the fold
   *  survives only where there is no creator to fold back to (`nonplatform_*`,
   *  where `creator` is 0 and Sigma is routing someone else's pair).
   *
   *  ⚠️ THE EVM TIERS LOST THEIR FLAG WITH THE FEE-SPLIT PIVOT (2026-10-11),
   *  AND THAT IS NOT DRIFT. Both EVM contracts were undeployed when the pivot
   *  landed, so it retired their fixed REFERRAL_FEE_BPS outright: the team
   *  share on EVM is a per-launch ratio of the gross 70 (`splits[token]`), and
   *  no EVM market ever paid a fixed 10. Their `referral` is therefore a real
   *  0 — like `dex_large` — and the flag would claim a slice inside a leg that
   *  has none. Solana keeps its slice because the launchpad and the DEX are
   *  DEPLOYED and every pre-pivot market still pays it.
   *
   *  The MECHANISM still differs by stage — bonding names one partner for the
   *  life of the curve (§1.6), the AMM reads the same PDA after graduation —
   *  but this flag is about the MONEY: whose leg the slice comes out of, and
   *  whether Sigma's leg moves with attribution. On every venue above, it does
   *  not.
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
  // NO FIXED REFERRAL SLICE ON EVM — `referral: 0` IS A REAL ZERO (fee-split
  // pivot, 2026-10-11). This row went 0 → 10 → 0: it first said the EVM curve
  // had no carve-out; then the contract grew REFERRAL_FEE_BPS = 10 (§1.6) and
  // the row followed; then the pivot retired that constant outright — the
  // contract was undeployed, so nothing had to stay for a live market — and
  // made the team share a per-launch ratio of the gross 70 (`splits[token]`,
  // `_shareOfLeg`). No EVM market ever paid a fixed 10, so the row says 0 and
  // carries no `referralInsideCreator`: there is no slice to be inside the leg.
  //
  // ⚠️ THIS BLOCK ONCE SAID "carved out of treasury (40 -> 30)" three lines
  // above a row whose house is 40. That was the model the contract replaced.
  // Sigma's portion is never touched by any share on any contract (spec §0.1);
  // a 30 written here would have been copied into the next fee surface as
  // Sigma's number.
  //
  // `creator` IS THE GROSS 70 — the contract's own CREATOR_FEE_BPS now, the
  // same encoding as the launchpad — and it is the figure a creator is quoted
  // before they divide it. The division (team / dev / holders) is the
  // launch's split, applied by `splitCutsForTier`; this row holds the leg.
  //
  // Enforced on chain by contracts/evm/SigmaBondingCurve.sol, whose constructor
  // asserts its three constants sum to 130. This table mirrors that contract;
  // it does not drive it.
  bonding_evm: {
    id: "bonding_evm",
    stage: "bonding",
    label: "Bonding curve · Robinhood",
    totalBps: 130, // 1.30%
    split: { creator: 70, referral: 0, house: 40, lp: 20 },
  },
  // ── POST-GRADUATION AMM, ROBINHOOD / EVM ──
  // 0.70 creator / 0.20 lp / 0.40 house = 1.30%. Total and LP share are
  // IDENTICAL to dex_standard — which is what a trader and an LP actually
  // compare; only the creator/house division differs, and the creator leg is
  // divided by the launch's split exactly as on the curve.
  //
  // NO FIXED REFERRAL SLICE — `referral: 0` IS A REAL ZERO, for the reason the
  // bonding_evm block gives: the pool was undeployed, the pivot retired its
  // REFERRAL_FEE_BPS, and `_routeFee(fee, teamWallet, teamBps, holdersBps)`
  // divides the gross 70 by the split it reads from the launchpad's record.
  // House is whole at 40 — SigmaPool's HOUSE_FEE_BPS, "Sigma's leg, whole" —
  // and no share of the split can reach it: every share comes out of the 70.
  //
  // ⚠️ THIS BLOCK ONCE SAID the slice was "carved OUT of house" and that a
  // self-referral folded to house; later that the row should read the NET 60
  // with a slice beside it. All retired: the contract's own CREATOR_FEE_BPS is
  // the gross 70 now, there is no slice, and the popover quotes creator 0.70%
  // / Sigma 0.40% on every path because that is what the pool pays.
  //
  // Enforced by contracts/evm/SigmaPool.sol, whose constructor asserts its
  // three numbers sum to 130. This table mirrors the contract, not vice versa.
  //
  // NO LARGE-CAP CLIFF ENTRY. The large tier is Solana-only today: the EVM pool
  // computes no market cap and charges one rate at every size. When that
  // changes, it needs a tier here AND the rule in the contract, in the same
  // commit.
  dex_evm: {
    id: "dex_evm",
    stage: "dex",
    label: "AMM · Robinhood",
    totalBps: 130, // 1.30%
    split: { creator: 70, referral: 0, house: 40, lp: 20 },
    minMarketCapUsd: GRADUATION_MARKET_CAP_USD,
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
/** The LEGACY launch referral slice — part of CREATOR_FEE_BPS above, never
 *  beside it (§1.6). Mirrors the launchpad's REFERRAL_FEE_BPS, which only a
 *  market with no `LaunchSplit` still pays; a split launch pays its team wallet
 *  `teamBps` of the leg instead. */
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

/* The old per-toggle helpers (`creatorFeeBps` and the retired kind's rebate helper) are gone,
  * and so is the rebate kind they described (the fee-split pivot, 2026-10-11).
 * The one rule is computeTradeFeesForTier — tier-aware: hand it the launch's
 * split and it divides THAT tier's creator leg by ratio on every platform tier
 * (both EVM tiers, the Solana curve and both Solana DEX tiers); a non-platform
 * tier has no creator leg, so there is nothing to divide. */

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
 * Pick the DEX tier.
 *
 * ⚠️ THE POOL'S RESERVES ARE THE AUTHORITY. A DOLLAR MARKET CAP IS AN ESTIMATE.
 *
 * On every swap of a Sigma-launched token, sigma-dex works the tier out from
 * the pool's own PRE-TRADE reserves and the mint's live supply: market cap in
 * SOL = supply × SOL reserves ÷ token reserves, against a fixed line of
 * 170,455 SOL. At or above it the split is the large one (0.30%); below it,
 * the standard one (1.30%), again the moment the cap falls back. No oracle, no
 * keeper, no authority signature — and the stored `Pool.large_cap` byte, which
 * used to be the whole answer and which nothing ever flipped, prices nothing.
 * The client's copy of that rule is poolIsLargeCap in
 * src/lib/solana/dexPoolDecode.ts (same cross-multiplication, in bigint).
 *
 * So `poolLargeTier` — that function's result for a pool read — IS the tier,
 * and market cap is ignored when it is given. EVERY CALLER WITH A POOL IN HAND
 * MUST PASS IT (fetchDexPoolState's `largeTier`). Never pass the pool
 * account's stored `largeCap` byte here: it is an inert leftover.
 *
 * Without it this falls back to the USD market cap against
 * DEX_LARGE_TIER_MARKET_CAP_USD. That is a DISPLAY ESTIMATE, for surfaces that
 * list many tokens and read no pool: the chain's line is in lamports, so the
 * two disagree by however far SOL has moved from the rate the line was set at,
 * and a USD cap from an indexer lags the reserves besides. Nothing that
 * quotes, sizes or executes a trade may use the fallback — the quote path
 * (dexPoolDecode / useSigmaDex) takes the tier from reserves and supply only.
 * A missing/zero market cap estimates standard (a freshly graduated token
 * starts ~$69K).
 */
export function resolveDexTier(
  marketCapUsd?: number | null,
  poolLargeTier?: boolean | null
): FeeTier {
  // The pool's own answer wins outright when we have it.
  if (poolLargeTier != null) {
    return poolLargeTier ? FEE_TIERS.dex_large : FEE_TIERS.dex_standard;
  }
  if (marketCapUsd != null && marketCapUsd >= DEX_LARGE_TIER_MARKET_CAP_USD) {
    return FEE_TIERS.dex_large;
  }
  return FEE_TIERS.dex_standard;
}

/** Resolve the full fee tier for a token: bonding tier while on the curve,
 *  or the DEX tier its pool is in once graduated. */
export function resolveFeeTier(
  token: FeeStageInput,
  /** The tier computed from the pool's reserves and the mint's supply
   *  (poolIsLargeCap) when a pool has been read — authoritative; the token's
   *  USD market cap is only the estimate used without it. See resolveDexTier. */
  poolLargeTier?: boolean | null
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
    // The EVM pool has one rate at every size — it computes no market cap and
    // has no tier, so passing one here would imply a cliff the contract cannot
    // honour.
    if (token.chain === "robinhood") return FEE_TIERS.dex_evm;
    return resolveDexTier(token.marketCapUsd, poolLargeTier);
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

/** The creator's WHOLE leg: "0.50%" on Solana, "0.70%" on Robinhood — the
 *  figure the split divides (`creatorLegBpsFor`).
 *
 *  ⚠️ IT IS THE GROSS LEG, and that is the honest number for this label: how
 *  a creator divides it (team / dev / holders) is their own choice, made once
 *  at creation, so a label net of any share would understate what the leg is.
 *  A surface that needs the division prints `teamFeeLabelFor` /
 *  `devFeeLabelFor` / `holdersFeeLabelFor` beside it from the row's split.
 *
 *  This said "0.60% on Robinhood" while the per-trade referrer was live,
 *  which was correct then — see the bonding_evm block. */
export function creatorFeeLabelFor(chain?: FeeChain | null): string {
  /* The creator leg as the tier declares it — 0.50% on Solana, the gross
     0.70% on Robinhood. The fee-split pivot retired the referral carve-out
     (`referral` is 0 on every tier): the partner is paid a per-launch RATIO of
     this leg (teamFeeLabelFor), never a fixed slice netted out of it, so there
     is nothing to fold back. Main's 2026-10-13 correction (the Robinhood label
     read 0.60%, the leg net of a 10-bps slice) is honoured by the tier itself. */
  return feeLabel(bondingTierFor(chain).split.creator);
}
/** LEGACY — the fixed launch referral slice a PRE-PIVOT market pays: "0.10%"
 *  on Solana (§1.6), "0.00%" on Robinhood, whose contracts never deployed a
 *  fixed slice. A split launch's partner rate is per launch: print
 *  `teamFeeLabelFor(chain, split)` instead; this helper describes only Solana
 *  markets created before 2026-10-11. */
export function referralFeeLabelFor(chain?: FeeChain | null): string {
  return feeLabel(launchReferralBpsFor(chain));
}
/** LEGACY — the fixed launch referral slice in bps — 10 while the tier carries
 *  one, else 0. The pre-pivot rule; a split launch reads `teamBps`. */
export function launchReferralBpsFor(chain?: FeeChain | null): number {
  const t = bondingTierFor(chain);
  return t.referralInsideCreator ? t.split.referral : 0;
}
/** LEGACY — what the CREATOR of a pre-pivot market keeps once a partner is
 *  named: "0.40%" on Solana; on Robinhood the whole "0.70%", since no fixed
 *  slice ever existed there. Only meaningful beside `referralFeeLabelFor` —
 *  the pair is the creator's own leg divided, never a new fee. A split launch
 *  prints `devFeeLabelFor(chain, split)` instead. */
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

/* ── The per-launch fee split (docs/fee-split-pivot-2026-10-11.md §6) ────
 * The founder's pivot: the creator leg is divided at creation across the
 * team wallet, the dev and holders by three whole-bps sliders summing to the
 * leg, and the division is LOCKED — no setter, no admin key. The chain stores
 * the three figures as entered (Solana: the `LaunchSplit` PDA ["split", mint],
 * team_bps / dev_bps / holders_bps; EVM: `splits[token]`) and applies each as
 * a RATIO of the venue's creator leg, so the same split divides the curve's
 * 50, the standard AMM's 50 and the large tier's 5 (T1). Everything below is
 * the TypeScript mirror of that arithmetic: the form validates with it before
 * a signature, the popovers quote with it, and verify:fees §4c executes it
 * against every tier. */

/** How a launch divides its CREATOR leg: whole bps of the 130, summing to the
 *  chain's creator leg (`creatorLegBpsFor`). Mirrors the launchpad's
 *  `LaunchSplit` and the curve's `LaunchSplit` struct field for field. Each
 *  share is a RATIO of the tier's creator leg, never an absolute number of bps
 *  — see `splitCutsForTier`. */
export interface LaunchSplitBps {
  /** To the team wallet — the launch referral partner, at this rate. A team
   *  share needs a wallet (`team_bps > 0 ⇒ team_wallet`, O7) and a trade on
   *  such a market is REFUSED without it (`TeamWalletMissing`, O2). */
  teamBps: number;
  /** To the creator — or to the Big Red vault when Big Red is armed (O3: Big
   *  Red redirects the dev share only). The remainder after team and holders
   *  floor, so rounding dust lands here. */
  devBps: number;
  /** To holders through Gold, the one holders destination (F7). Waived inside
   *  the Golden Hour (O4) — the trader keeps it; team and dev are still paid.
   *  0 ⇒ no hour (`hour_utc = 255`), and 0 on a pair market (O6). */
  holdersBps: number;
}

/** The denominator every share is a ratio OF: the chain's creator leg, read
 *  from the bonding tier — 50 on Solana (the launchpad's `LEG_BPS`, the DEX's
 *  `SPLIT_LEG_BPS`), 70 on the EVM curve and pool (`CREATOR_FEE_BPS`). The
 *  sliders' sum must equal this figure.
 *
 *  THE EVM 404 IS NOT HERE ON PURPOSE. Its creator leg is 50, not 70 (D17,
 *  founder 2026-10-11), so its sliders sum to 50 — but the 404 contract lives
 *  on its own branch and this file has no 404 tier to read the figure from.
 *  When that branch is picked up, the constant belongs beside this function
 *  as a tier, never as a literal in a surface. */
export function creatorLegBpsFor(chain?: FeeChain | null): number {
  return bondingTierFor(chain).split.creator;
}

/** Which chain's leg a tier divides. The EVM tiers are the `_evm` ids; every
 *  other tier is Solana's schedule (the cross-chain tier has no creator leg,
 *  so the answer is moot there). */
export function feeChainOfTier(tier: FeeTier): FeeChain {
  return tier.id.endsWith("_evm") ? "robinhood" : "solana";
}

/** The sum rule, exactly as the programs check it (`SplitSumMismatch` on the
 *  launchpad, `SplitSumMismatch()` on the curve): three whole, non-negative
 *  bps that add up to the chain's creator leg. Zeros are allowed on any share
 *  (O8) — a creator who keeps everything sets dev = leg. Anything else is
 *  rejected before a signature is asked for. */
export function splitSumIsValid(split: LaunchSplitBps, chain?: FeeChain | null): boolean {
  const shares = [split.teamBps, split.devBps, split.holdersBps];
  if (!shares.every((s) => Number.isInteger(s) && s >= 0)) return false;
  return shares.reduce((a, b) => a + b, 0) === creatorLegBpsFor(chain);
}

/** What a market with NO split pays, stated as a split: the whole leg to the
 *  dev — a legacy row's creator leg is the creator's (less the fixed slice when
 *  a partner was named, which this shape does not model; see FeeSplitBps.
 *  referral). The display fallback for every pre-pivot row, so a breakdown can
 *  always show team / dev / holders. */
export function legacySplitFor(chain?: FeeChain | null): LaunchSplitBps {
  return { teamBps: 0, devBps: creatorLegBpsFor(chain), holdersBps: 0 };
}

/** The three cuts of a tier's creator leg, in bps of the trade notional. */
export interface SplitCutsBps {
  team: number;
  dev: number;
  holders: number;
}

/** Divide THIS tier's creator leg by the launch's split — the ratio rule the
 *  programs apply (`split_cuts` on both Solana venues, `_shareOfLeg` on the
 *  curve, `_routeFee` on the pool): `team = leg × teamBps / LEG`, `holders =
 *  leg × holdersBps / LEG`, both floored, `dev = leg − team − holders` so the
 *  three sum to the leg exactly and the dust goes to the dev. `leg` is the
 *  tier's GROSS creator leg (50 / 70 / 5 — `FeeSplitBps.creator`) and LEG the
 *  chain's denominator, so a 10/20/20 split on the large tier's 5 bps is
 *  1 / 2 / 2 and a 25/25/0 split is 2 / 3 / 0 — never a figure the slider
 *  typed. A tier with no creator leg (`nonplatform_*`, `cross_chain`) yields
 *  three zeros: there is nothing to divide. */
export function splitCutsForTier(tier: FeeTier, split: LaunchSplitBps): SplitCutsBps {
  const leg = tier.split.creator;
  const denominator = creatorLegBpsFor(feeChainOfTier(tier));
  const team = Math.floor((leg * split.teamBps) / denominator);
  const holders = Math.floor((leg * split.holdersBps) / denominator);
  return { team, holders, dev: leg - team - holders };
}

/** The TEAM share as the label a surface prints — at the bonding stage, where
 *  the leg IS the denominator, this is the slider's own figure ("0.10%").
 *  These three replace the whole-leg assumption `referralFeeLabelFor` /
 *  `creatorNetFeeLabelFor` carried: the partner's rate is per launch now. */
export function teamFeeLabelFor(chain: FeeChain | null | undefined, split: LaunchSplitBps): string {
  return feeLabel(splitCutsForTier(bondingTierFor(chain), split).team);
}
/** The DEV share — what the creator keeps (or Big Red redirects). */
export function devFeeLabelFor(chain: FeeChain | null | undefined, split: LaunchSplitBps): string {
  return feeLabel(splitCutsForTier(bondingTierFor(chain), split).dev);
}
/** The HOLDERS share — what reflects through Gold, and what the hour waives. */
export function holdersFeeLabelFor(chain: FeeChain | null | undefined, split: LaunchSplitBps): string {
  return feeLabel(splitCutsForTier(bondingTierFor(chain), split).holders);
}
/** The three shares in one line, built from the row — "team 0.10% · dev 0.20%
 *  · holders 0.20%" — for the Split badge's popover. Every figure is a label
 *  derived from the split, never typed (verify-usd-surfaces §8a). */
export function splitSummaryLabelFor(chain: FeeChain | null | undefined, split: LaunchSplitBps): string {
  return `team ${teamFeeLabelFor(chain, split)} · dev ${devFeeLabelFor(chain, split)} · holders ${holdersFeeLabelFor(chain, split)}`;
}
/** What a trade costs INSIDE the Golden Hour on a split launch: the total less
 *  the HOLDERS share only (O4 — Gold waives what Gold receives; team and dev
 *  are paid in the hour). Depends on the row's `holdersBps`: "1.10%" for a
 *  holders share of 0.20%, and the full total when holders is 0 — such a launch
 *  has no hour at all. Replaces the whole-leg "0.80% / 0.60%" figure the
 *  legacy Gold hour priced. */
export function goldHourTradeFeeLabelFor(chain: FeeChain | null | undefined, split: LaunchSplitBps): string {
  const t = bondingTierFor(chain);
  return feeLabel(t.totalBps - splitCutsForTier(t, split).holders);
}

/* ── The same labels, for the tier a coin ACTUALLY trades at ─────────────
 * The `…LabelFor(chain, …)` helpers above price off the bonding tier, which
 * is what a create form needs. A surface about a LIVE coin must price off the
 * tier its pool is in (useLaunchFeeTier): past the cliff the total is 0.30%
 * and the creator leg 0.05%, so the hour's price and the holders share are
 * different numbers there, not the bonding ones. */
/** The tier's total — "1.30%", or "0.30%" on a large pool. */
export function tierTradeFeeLabel(tier: FeeTier): string {
  return feeLabel(tier.totalBps);
}
/** The tier's whole creator leg. */
export function tierCreatorFeeLabel(tier: FeeTier): string {
  return feeLabel(tier.split.creator);
}
/** The HOLDERS share of this tier's creator leg, by the launch's ratio. */
export function tierHoldersFeeLabel(tier: FeeTier, split: LaunchSplitBps): string {
  return feeLabel(splitCutsForTier(tier, split).holders);
}
/** A trade inside the Golden Hour on a split launch at this tier: the total
 *  less the holders share only. */
export function tierGoldHourTradeFeeLabel(tier: FeeTier, split: LaunchSplitBps): string {
  return feeLabel(tier.totalBps - splitCutsForTier(tier, split).holders);
}
/** A trade inside the hour when the WHOLE creator leg is waived (a handed-over
 *  coin, or a pre-pivot Gold launch): Sigma's take plus the liquidity leg —
 *  "0.80%" at 1.30%, "0.25%" on a large pool. */
export function tierCreatorLegWaivedFeeLabel(tier: FeeTier): string {
  return feeLabel(tier.totalBps - tier.split.creator);
}

/* ── Fee computation ─────────────────────────────────────────────────── */

/** A trade's fee split, in basis points, broken out by recipient. Every
 *  field is a share of the trade notional; `creator + referral + holders +
 *  house + lp === totalBps` on every tier, split or legacy.
 *
 *  TWO VIEWS OF ONE LEG. `team` / `dev` / `holders` are the split's three
 *  cuts, always populated. `creator` and `referral` are the SAME money under
 *  the names the deployed events use — on a split market sigma_dex reports
 *  `SwapEvent.creator_fee = dev` and `referral_fee = team`, and this mirrors
 *  that exactly: `creator === dev`, `referral === team`. On a legacy row
 *  (no split) `dev` is the creator's net leg and `team` the fixed slice, so
 *  the two views agree there too. Read whichever pair the surface speaks. */
export interface FeeRecipientsBps {
  /** The DEV share of the creator leg (== `dev`): the creator, or the Big Red
   *  vault when Big Red is armed. On a legacy row the creator's leg net of the
   *  fixed slice. Sigma's leg and the LP leg never move with it. */
  creator: number;
  /** The TEAM share of the creator leg (== `team`), as ACTUALLY PAID on this
   *  trade — unlike FeeSplitBps.referral this is never inside `creator`. On a
   *  legacy row it is the fixed slice when a partner is named and 0 when not,
   *  leaving the creator whole; on `nonplatform_*` it is its own leg and is 0
   *  when unattributed, having folded into `house`. */
  referral: number;
  /** House — the Sigma platform. On every tier that has a creator it is the
   *  same number with and without a partner, with any split and with none,
   *  on both chains and at both stages: nothing in the creator leg ever
   *  touches Sigma's. */
  house: number;
  /** Liquidity providers. Not DEX-only: the bonding tiers carry 20 bps. */
  lp: number;
  /** The split's team cut — `leg × teamBps / LEG`, floored. */
  team: number;
  /** The split's dev cut — the remainder after team and holders (dust here). */
  dev: number;
  /** The split's holders cut — `leg × holdersBps / LEG`, floored — paid into
   *  the Gold vault, or WAIVED inside the hour (`waived` says how much). 0 on
   *  a legacy row: no pre-pivot market this model knows reflects to holders. */
  holders: number;
  /** What the trader KEEPS of the rows above — the holders cut, inside the
   *  Golden Hour on a split launch; 0 otherwise. The rows still sum to the
   *  total; the trader's effective fee is `totalBps − waived`. */
  waived: number;
}

export interface TradeFeeBreakdown {
  stage: FeeStage;
  /** The resolved tier. */
  tier: FeeTier;
  /** Total fee charged to the trader, in bps. */
  totalBps: number;
  /** Per-recipient split, in bps — sums to `totalBps`. */
  recipients: FeeRecipientsBps;
  /** Whether a partner is paid on this trade: the split's `teamBps > 0`, or
   *  on a legacy row whether the fixed slice was carved out. */
  hasReferrer: boolean;
  /** The split the breakdown applied, or null on the legacy path (no split,
   *  or a tier with no creator leg to divide). */
  split: LaunchSplitBps | null;
  /** Whether the Golden Hour waived something in this breakdown: the holders
   *  cut on a split launch (`recipients.waived`), or the WHOLE creator leg on
   *  a handed-over one (`creatorLegWaivedBps`). */
  goldHour: boolean;
  /** Set when the breakdown was computed for a HANDED-OVER market: the whole
   *  creator leg is one row (`recipients.creator` / `.dev`) paid to the locked
   *  fee sharing list — no team, no holders. Outside the launch's hour that
   *  row is the tier's full creator leg; INSIDE it the row is 0 and
   *  `totalBps` is the tier's total less that leg (see
   *  `creatorLegWaivedBps`). Absent otherwise. */
  handedOver?: boolean;
  /** HANDED-OVER + inside the hour only: the tier's whole creator leg, which
   *  the chain does not charge on a buy and returns to the seller on a sell.
   *  It is ALREADY out of `totalBps` and out of every row — unlike
   *  `recipients.waived`, which is still inside the total — so nothing
   *  subtracts it again; it is carried for the surface that says how much
   *  the trader kept. Absent (never 0) everywhere else. */
  creatorLegWaivedBps?: number;
}

export interface ComputeTradeFeesOptions {
  /** LEGACY PATH ONLY — is there a fixed-slice partner to pay?
   *
   *  Every tier with a creator (`referralInsideCreator` — both bonding tiers,
   *  both AMM tiers): a team wallet is named, so the slice comes out of the
   *  creator's leg instead of staying with them. The House is the same either
   *  way — pass `false` for the unnamed case.
   *
   *  `nonplatform_*`: the trade is attributed to a referrer, so the referral
   *  leg goes to them instead of folding into the House.
   *
   *  Ignored when `split` is given: a split market's partner is the team
   *  wallet at `teamBps`, and the chain refuses a trade that omits it.
   *
   *  Defaults to true so the canonical published split is shown. */
  hasReferrer?: boolean;
  /** The DEX tier computed from the pool's reserves and the mint's supply
   *  (poolIsLargeCap / fetchDexPoolState's `largeTier`). Authoritative when
   *  given; without it `marketCapUsd` is only an estimate of the tier. Pass
   *  it wherever a pool has been read. See resolveDexTier. */
  poolLargeTier?: boolean | null;
  /** The launch's locked split (its `LaunchSplit` / `splits[token]`). Divides
   *  this tier's creator leg by ratio into team / dev / holders. null or
   *  absent = the LEGACY path (a market created before the pivot). */
  split?: LaunchSplitBps | null;
  /** Inside the launch's Golden Hour. With a split, the HOLDERS cut is waived
   *  (O4) and reported in `recipients.waived`; team and dev are paid as
   *  outside the hour. Without a split it is ignored: this model never priced
   *  the legacy Gold whole-leg hour (badges.ts carries that legacy label). */
  goldHour?: boolean;
  /** The creator handed this market's WHOLE creator leg to a locked fee
   *  sharing list (fee sharing, 2026-11-15). The chain then pays the tier's
   *  full creator leg to that list on every venue: `split` is ignored — no
   *  team wallet, no holders share.
   *
   *  WITH `goldHour` (founder, 2026-11-15, second round): inside the launch's
   *  one-hour daily window the WHOLE creator leg is waived — not charged to a
   *  buyer, returned to a seller, on the curve and on the DEX — so the list
   *  receives nothing for that leg in the hour, the creator row is 0 and the
   *  trader's total drops by the whole leg. Outside the hour the leg is paid
   *  in full and the total is the tier's.
   *
   *  ⚠️ THE CALLER OWNS "HAS AN HOUR". Pass `goldHour: true` only for a coin
   *  whose Gold config carries an hour (hour_utc 0–23 — the launch was
   *  created with a holders share) AND while the clock is inside it. A
   *  handed-over coin with no hour (255) never discounts: pass false. This
   *  function cannot tell the two apart — `split` is not read on this arm.
   *
   *  Sigma's leg and the LP leg are untouched either way. */
  handedOver?: boolean;
  /** Graduated tokens: market cap (USD) used to pick the DEX tier. Ignored
   *  on the bonding curve. */
  marketCapUsd?: number | null;
}

/** Compute the full fee split for a trade at a given tier. With a `split` the
 *  tier's creator leg is divided by ratio into team / dev / holders — the
 *  programs' `split_cuts` and the curve's `_shareOfLeg`, on every platform
 *  tier (both EVM tiers, the Solana curve and both Solana DEX tiers; a tier
 *  with no creator leg has nothing to divide and takes the legacy path).
 *  Without one, the legacy fixed-slice rule the tier carries (see
 *  `FeeTier.referralInsideCreator`). Sigma's leg and the LP leg are the same
 *  figures on both paths. */
export function computeTradeFeesForTier(
  tier: FeeTier,
  { hasReferrer = true, split = null, goldHour = false, handedOver = false }: ComputeTradeFeesOptions = {}
): TradeFeeBreakdown {
  const s = tier.split;

  // ── HANDED OVER: THE WHOLE LEG, ONE RECIPIENT ──
  // The programs' handed-over arm runs BEFORE the split arm (launchpad buy /
  // sell, the DEX's `handed_over_split`): the tier's full creator leg goes to
  // the sharing config. So the leg is one row and the split is not applied.
  // Only a tier WITH a creator leg can be handed over; the rest fall through.
  //
  // INSIDE THE HOUR (a handed-over coin that has one — the caller's claim,
  // see ComputeTradeFeesOptions.handedOver) the chain waives that whole leg:
  // a buyer is not charged it and a seller gets it back. The row is 0, the
  // total is the tier's total LESS the leg, and the rows (Sigma + LP) still
  // sum to it. `waived` stays 0 — it means "inside the total, handed back",
  // and computeTradeFeeAmounts subtracts it from the total; here the leg is
  // already out, so the amount rides on `creatorLegWaivedBps` instead and is
  // never taken off twice. Sigma's leg and the LP leg are the tier's, in the
  // hour and out of it.
  if (handedOver && s.creator > 0) {
    const leg = goldHour ? 0 : s.creator;
    return {
      stage: tier.stage,
      tier,
      totalBps: tier.totalBps - (s.creator - leg),
      recipients: {
        creator: leg,
        referral: 0,
        house: s.house,
        lp: s.lp,
        team: 0,
        dev: leg,
        holders: 0,
        waived: 0,
      },
      hasReferrer: false,
      split: null,
      goldHour,
      handedOver: true,
      ...(goldHour ? { creatorLegWaivedBps: s.creator } : {}),
    };
  }

  // ── TWO LEGACY RULES, AND THE TIER SAYS WHICH ──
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

  // ── THE SPLIT: THE CREATOR LEG, DIVIDED BY RATIO (2026-10-11) ──
  // On a split market the three cuts are `splitCutsForTier` — the same
  // floor-floor-remainder the launchpad, the DEX and both EVM contracts
  // compute — and the legacy slice is never read: the team wallet IS the
  // partner, at its own rate. `creator` / `referral` carry dev / team under
  // the deployed events' names (sigma_dex: creator_fee = dev, referral_fee =
  // team). House is `s.house` whole — a creator-bearing tier never folds —
  // and the rows still sum to the total. Inside the hour the HOLDERS cut is
  // what the trader keeps; the row stays so the popover can say "waived".
  // Only a tier WITH a creator leg can be divided; the non-platform and
  // cross-chain tiers have `creator: 0` and fall through to the legacy rule
  // with `split: null`, because there is nothing for a split to divide.
  if (split && s.creator > 0) {
    const cuts = splitCutsForTier(tier, split);
    const waived = goldHour ? cuts.holders : 0;
    const recipients: FeeRecipientsBps = {
      creator: cuts.dev,
      referral: cuts.team,
      house: s.house,
      lp: s.lp,
      team: cuts.team,
      dev: cuts.dev,
      holders: cuts.holders,
      waived,
    };
    return {
      stage: tier.stage,
      tier,
      totalBps: tier.totalBps,
      recipients,
      hasReferrer: cuts.team > 0,
      split,
      goldHour: waived > 0,
    };
  }

  // ── THE LEGACY PATH: a market created before the pivot, or a tier with no
  // creator leg. The whole leg to the creator, less the fixed slice when a
  // partner is named; the slice folds to the House only where there is no
  // creator to return it to.
  const referral = hasReferrer ? s.referral : 0;
  const house = insideCreator ? s.house : hasReferrer ? s.house : s.house + s.referral;
  // On a launch-referral tier the partner's slice comes OUT of this number, so
  // the rows still add up to the total; on a per-trade-referrer tier the
  // creator's leg is untouched by attribution.
  const creatorLeg = insideCreator ? s.creator - referral : s.creator;

  const recipients: FeeRecipientsBps = {
    creator: creatorLeg,
    referral,
    house,
    lp: s.lp,
    team: referral,
    dev: creatorLeg,
    holders: 0,
    waived: 0,
  };

  return {
    stage: tier.stage,
    tier,
    totalBps: tier.totalBps,
    recipients,
    hasReferrer,
    split: null,
    goldHour: false,
  };
}

/** Resolve the tier from a stage + options, then compute the split. Kept for
 *  callers that pass a `FeeStage` directly. */
export function computeTradeFees(
  stage: FeeStage,
  opts: ComputeTradeFeesOptions = {}
): TradeFeeBreakdown {
  const tier =
    stage === "dex" ? resolveDexTier(opts.marketCapUsd, opts.poolLargeTier) : FEE_TIERS.bonding;
  return computeTradeFeesForTier(tier, opts);
}

/** Primary entry point for callers that have a token object (e.g. a Quick
 *  Trade card): resolve the correct tier from the token's status + market
 *  cap and compute its fee split in one call. */
export function getTokenTradeFees(
  token: FeeStageInput,
  opts: ComputeTradeFeesOptions = {}
): TradeFeeBreakdown {
  const tier = resolveFeeTier(token, opts.poolLargeTier);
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
 *  consistent with the fee config. `lpFeeBps` MUST come from the pool's DEX
 *  tier (resolveDexTier(...).split.lp) — 20 bps at BOTH tiers now, where it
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
 *  total and the net the trader effectively pays (total − waived: the holders
 *  cut the Golden Hour hands back to them on a split launch; the total
 *  otherwise). Units match `notional`. */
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
    team: number;
    dev: number;
    holders: number;
    waived: number;
  };
} {
  const r = breakdown.recipients;
  const recipients = {
    creator: applyBps(notional, r.creator),
    referral: applyBps(notional, r.referral),
    house: applyBps(notional, r.house),
    lp: applyBps(notional, r.lp),
    team: applyBps(notional, r.team),
    dev: applyBps(notional, r.dev),
    holders: applyBps(notional, r.holders),
    waived: applyBps(notional, r.waived),
  };
  const total = applyBps(notional, breakdown.totalBps);
  return { total, net: total - recipients.waived, recipients };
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
