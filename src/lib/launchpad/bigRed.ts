// Big Red — the creator-opt-in, fee-funded buyback: the OFF-CHAIN half.
//
// When a creator picks Big Red as the destination for their creator leg
// (docs/TOKEN_CONTRACTS_SPEC.md §1.3, D1), the launchpad routes that leg into
// the launch's ["bigred", mint] vault instead of the creator's wallet, and the
// trigger they chose (BigRedMode) decides when it is spent:
//   TARGET_MCAP — AUTO: fires ONCE, the first time the DEX pool's reserves
//                 reach the target (`BigRedState.target_sol`, a lamport
//                 figure of POOL RESERVES the create flow derives from the
//                 USD market cap at launch time — through the pool's
//                 graduation geometry, `bigRedTargetLamportsForMcap` below,
//                 never the spot rate alone), spending the pot on the
//                 configured buyback / liquidity split. One-shot, latched ON
//                 CHAIN (`BigRedState.auto_fired`), permissionless to crank.
//   MANUAL      — the creator presses Fire now on the dashboard; repeatable,
//                 above an anti-spam floor.
//
// ── WHERE THE EXECUTION LIVES NOW ──
// This module used to carry a non-executing stub seam (`bigRedSeams.
// executeBuyback`) that moved no funds, because nothing in the repo could
// custody or spend a launch's creator fees. That is no longer true, and the
// seam is gone rather than left as a second, inert path beside the real one:
//   • the program: programs/sigma-launchpad `configure_big_red`,
//     `top_up_big_red`, `execute_big_red`, `reclaim_big_red` (the vault IS the
//     custody; the fire spends it through the DEX — LEG A buyback to the
//     creator, LEG B two-sided liquidity to the creator's LP);
//   • the client: src/lib/solana/programs.ts builders + the launchpad hook's
//     configureBigRed / topUpBigRed / executeBigRed / reclaimBigRed, driven
//     by the dashboard's BigRedPanel, which reads the pot, split, trigger and
//     latch from GET /api/launchpad/[mint]/bigred;
//   • the dispatcher: /api/launchpad/cron/bigred (hourly) and its sidecar
//     twin scripts/bigred-keeper.ts fire AUTO when the chain's own gate
//     (programs.ts `planBigRedFire`) says so.
// Audit finding F022 (src/app/audit/findings.ts) records the close.
//
// What stays here is the PURE off-chain mirror of the TARGET_MCAP decision
// in USD terms — the number the create form shows and the DB persists
// (`bigRedTargetMcapUsd`). The chain cannot read USD, so the on-chain trigger
// is `target_sol` in pool reserves; this helper is for surfaces that want to
// say "the target is $X and the market is at $Y" from indexed figures, and it
// must never be read as the fire gate. The gate is `planBigRedFire`.
// The USD → `target_sol` conversion itself also lives here
// (`bigRedTargetLamportsForMcap`), pure and web3-free, so the create form can
// show the creator the exact figure the pipeline will sign and the dashboard
// can read a stored figure back into the cap it means.
//
// Note: this is a creator buying back their OWN coin with their OWN disclosed
// creator fees, surfaced as an explicit, labeled feature — not a hidden
// market-making/volume mechanic.

import type { TokenLaunch } from "@prisma/client";

/** Subset of TokenLaunch the USD-target comparison needs. */
export interface BigRedTargetRow {
  bigRedButton: boolean;
  bigRedMode: TokenLaunch["bigRedMode"];
  bigRedTargetMcapUsd: TokenLaunch["bigRedTargetMcapUsd"];
  /** The chain's one-shot latch (`BigRedState.auto_fired`), when the caller
   *  has read it. True means the AUTO fire has already happened. */
  autoFired?: boolean | null;
}

/**
 * Has a TARGET_MCAP launch's indexed market cap reached its USD target? False
 * for MANUAL mode, when Big Red is off, when the chain's latch is set, or when
 * either figure is unknown.
 *
 * A DISPLAY predicate, not the fire gate: the program fires on
 * `pool.sol_reserves >= target_sol` and a pot above the floor, decided by
 * `planBigRedFire` from live chain state. Use this only to phrase the target
 * against an indexed USD market cap.
 */
export function targetMcapReached(
  row: BigRedTargetRow,
  currentMcapUsd: number | null
): boolean {
  if (!row.bigRedButton || row.bigRedMode !== "TARGET_MCAP") return false;
  if (row.autoFired) return false;
  if (row.bigRedTargetMcapUsd == null) return false;
  if (currentMcapUsd == null) return false;
  return currentMcapUsd >= Number(row.bigRedTargetMcapUsd);
}

/** @deprecated Renamed to `targetMcapReached` — the old name implied this
 *  decided a fire. Kept so a stale import still compiles; same behaviour. */
export const shouldFireTargetBuyback = targetMcapReached;

/* ── TARGET_MCAP → `target_sol`: the pool-geometry conversion ───────────── */

// MIRRORS programs/sigma-launchpad/src/constants.rs. These are the curve
// defaults the program's Config is initialised with and every Market copies
// at open (`m.lp_reserved_tokens = cfg.lp_reserved_tokens`; `graduate`
// compares against `config.graduation_sol_threshold`). /api/terminal/board
// and /api/launchpad/newest mirror the 85 SOL figure the same way. Reading
// the live Config instead (marketDecode `decodeConfigAccount` already
// decodes graduationSolThreshold / lpReservedTokens / curveTokens) would be
// stricter; the launchpad client hook does not expose that read today and
// `update_config` has never moved these, so a mirror with its source named
// is the honest shape for now.
const LAMPORTS_PER_SOL = 1_000_000_000n;
/** TOTAL_SUPPLY — 1e9 tokens at 6 decimals, raw base units. */
export const BIG_RED_TOTAL_SUPPLY_RAW = 1_000_000_000n * 1_000_000n;
/** CURVE_TOKENS — what the curve sells; the remainder seeds the pool. */
const BIG_RED_CURVE_TOKENS_RAW = 793_100_000n * 1_000_000n;
/** LP_RESERVED_TOKENS — the token side of the pool at graduation (~206.9M). */
export const BIG_RED_LP_RESERVED_TOKENS_RAW = BIG_RED_TOTAL_SUPPLY_RAW - BIG_RED_CURVE_TOKENS_RAW;
/** GRADUATION_SOL_THRESHOLD — the SOL side of the pool at graduation.
 *  GRADUATION_FEE_BPS is 0, so the whole raise seeds the pool; the accrued
 *  LP leg joins it and only deepens the seed. */
export const BIG_RED_GRADUATION_SOL_LAMPORTS = 85n * LAMPORTS_PER_SOL;

/** Floor square root of a non-negative bigint (Newton's method, monotone
 *  descent from a power of two above the root). */
export function bigintSqrt(n: bigint): bigint {
  if (n < 0n) throw new RangeError("bigintSqrt of a negative bigint");
  if (n < 2n) return n;
  let x = 1n << BigInt(Math.ceil(n.toString(2).length / 2));
  for (;;) {
    const y = (x + n / x) >> 1n;
    if (y >= x) return x;
    x = y;
  }
}

/** The minted supply in raw units: TOTAL_SUPPLY plus the marketing allocation,
 *  which `create_launch_marketing` mints IN ADDITION to the curve supply
 *  (TOTAL_SUPPLY × bps / 10_000 into the vault) — a 20% allocation is a 1.2e9
 *  supply, and a cap over a larger supply is fewer lamports per token. */
function mintedSupplyRaw(marketingAllocationBps: number): bigint {
  return (BIG_RED_TOTAL_SUPPLY_RAW * (10_000n + BigInt(marketingAllocationBps))) / 10_000n;
}

/**
 * The creator's USD market cap → `configure_big_red`'s `target_sol`, in
 * lamports of POOL RESERVES.
 *
 * ── WHY NOT USD ÷ SOL PRICE ──
 * The program fires on `pool.sol_reserves >= target_sol` (lib.rs
 * execute_big_red; mirrored by programs.ts `planBigRedFire`). Reserves and
 * market cap are different quantities. The pool opens at graduation with
 * GRADUATION_SOL_THRESHOLD lamports against LP_RESERVED_TOKENS, so 85 SOL of
 * reserves is a fully diluted value of TOTAL_SUPPLY × 85 / 206.9M ≈ 411 SOL,
 * and under constant product (k = sol × tokens, fixed by trades) the FDV
 * grows with the SQUARE of the SOL side: FDV(sr) = S × sr² / k. Sending the
 * cap divided by the spot rate as `target_sol` therefore armed a $1M target
 * (5,000 SOL at $200/SOL) at reserves that are only reached at ≈ $284M — 284×
 * the figure the form promised. The honest reserves for that $1M are ≈ 296.5
 * SOL, which is what this returns.
 *
 * ── THE CONVERSION ──
 *   mcap_lamports = usd × 1e9 / solUsd              (spot, as spec §1.3 says)
 *   target_sol    = isqrt(mcap_lamports × k / S)    (k at the graduation seed)
 * with k = GRADUATION_SOL_THRESHOLD × LP_RESERVED_TOKENS and S the minted
 * supply (`mintedSupplyRaw`). Integer arithmetic throughout — micro-dollars
 * over micro-dollars, then a bigint square root — so a large cap never
 * rounds through a double.
 *
 * ── WHAT "ABOUT" MEANS ──
 * k is pinned at the graduation seed. Every swap's LP fee and every Big Red
 * LEG B add grow k afterwards, and a larger k means the same reserves are a
 * LOWER market cap — so the fire lands at or a little BEFORE the typed cap,
 * never orders of magnitude from it, and the copy says "about your cap at
 * graduation-depth liquidity" rather than promising the dollar. Exactness
 * would need an on-chain FDV gate (TOTAL_SUPPLY × sol / tokens), a new
 * instruction on a deployed, append-only program — not this pass.
 *
 * "Market cap" here is the fully diluted value, as the Robinhood twin's
 * `marketCapQuote()` (reserveQuote × totalSupply / reserveToken) and the
 * program's own "market-cap proxy" wording both are. The indexer's displayed
 * `marketCapUsd` is circulating × price, which excludes the pool's own
 * tokens — a display convention, not the trigger's.
 *
 * Returns null when either figure is unusable; the pipeline refuses with
 * BIG_RED_NO_TARGET / BIG_RED_NO_RATE before anything is signed.
 */
export function bigRedTargetLamportsForMcap(args: {
  /** The creator's typed cap, USD. */
  mcapUsd: number;
  /** The live SOL/USD rate the create form already prices with. */
  solUsd: number;
  /** Marketing allocation in bps of the curve supply (0 / undefined = none). */
  marketingAllocationBps?: number;
}): bigint | null {
  const { mcapUsd, solUsd } = args;
  if (!Number.isFinite(mcapUsd) || mcapUsd <= 0) return null;
  if (!Number.isFinite(solUsd) || solUsd <= 0) return null;
  const bps = args.marketingAllocationBps ?? 0;
  if (!Number.isInteger(bps) || bps < 0) return null;
  // Whole dollars (the form strips to digits) stay exact past 2^53 this way;
  // a fractional cap takes the micro-dollar rounding.
  const usdMicros = Number.isInteger(mcapUsd)
    ? BigInt(mcapUsd) * 1_000_000n
    : BigInt(Math.round(mcapUsd * 1_000_000));
  const solUsdMicros = BigInt(Math.round(solUsd * 1_000_000));
  if (usdMicros <= 0n || solUsdMicros <= 0n) return null;
  const mcapLamports = (usdMicros * LAMPORTS_PER_SOL) / solUsdMicros;
  const k = BIG_RED_GRADUATION_SOL_LAMPORTS * BIG_RED_LP_RESERVED_TOKENS_RAW;
  return bigintSqrt((mcapLamports * k) / mintedSupplyRaw(bps));
}

/**
 * The stored trigger priced for display: the USD value, at the given rate, of
 * the pool's SOL side at the moment the trigger is met — i.e. `target_sol`
 * in dollars. The create form shows this rather than a SOL figure because
 * every amount on that form is USD at today's rate (the display convention
 * scripts/verify-usd-surfaces.mjs holds user-facing surfaces to; the division
 * lives here, in the helper, not in the component). Null when the inputs
 * cannot be converted.
 */
export function bigRedTargetDepthUsd(args: {
  mcapUsd: number;
  solUsd: number;
  marketingAllocationBps?: number;
}): number | null {
  const lamports = bigRedTargetLamportsForMcap(args);
  if (lamports === null || lamports <= 0n) return null;
  const usd = (Number(lamports) / Number(LAMPORTS_PER_SOL)) * args.solUsd;
  return Number.isFinite(usd) ? usd : null;
}

/**
 * The inverse, for reading a stored `target_sol` back: the fully diluted cap
 * in USD that those pool reserves mean at graduation-depth liquidity,
 * FDV(sr) = S × sr² / k. The dashboard shows this from the CHAIN'S figure so
 * a row armed under a different conversion displays the trigger it actually
 * has, not the cap that was typed. Null when the rate is unusable.
 */
export function bigRedMcapUsdAtGraduationDepth(args: {
  targetLamports: bigint;
  solUsd: number;
  marketingAllocationBps?: number;
}): number | null {
  const { targetLamports, solUsd } = args;
  if (targetLamports <= 0n) return null;
  if (!Number.isFinite(solUsd) || solUsd <= 0) return null;
  const bps = args.marketingAllocationBps ?? 0;
  if (!Number.isInteger(bps) || bps < 0) return null;
  const k = BIG_RED_GRADUATION_SOL_LAMPORTS * BIG_RED_LP_RESERVED_TOKENS_RAW;
  const fdvLamports = (mintedSupplyRaw(bps) * targetLamports * targetLamports) / k;
  const usd = (Number(fdvLamports) / Number(LAMPORTS_PER_SOL)) * solUsd;
  return Number.isFinite(usd) ? usd : null;
}
