// The creator's first ("atomic") buy at create — pure math for the Create
// modal (FirstBuyModal) and the create callers. No React, no RPC: callers pass
// the on-chain Config snapshot and the wallet balance they read.
//
// The creator pays NO snipe fee (curve.rs `snipe_fee_bps_for`, review
// 2026-11-01) and buys a FRESH curve, so the fill is fully determined by
// Config: quoteBuyFill at elapsed 0 with isCreator — the exact numbers the
// program settles (pinned by `creator_atomic_buy_pays_exactly_trade_fee_and_
// zero_snipe` and the 390-vector TS↔Rust cross-check).

import {
  maxUsefulSolIn,
  quoteBuyFill,
  type BuyFillQuote,
  type SigmaConfigSnapshot,
} from "@/lib/solana/marketDecode";

export type FirstBuyConfig = Pick<
  SigmaConfigSnapshot,
  "initVirtualSol" | "initVirtualToken" | "curveTokens" | "tradeFeeBps"
>;

/** sigma-launchpad MIN_BUY_LAMPORTS (constants.rs) — smaller is TradeTooSmall. */
export const FIRST_BUY_MIN_LAMPORTS = 1_000_000n;
/** sigma-launchpad TOTAL_SUPPLY (1e9 tokens × 1e6). */
export const LAUNCH_TOTAL_SUPPLY = 1_000_000_000_000_000n;
/** ESTIMATED account rent + base signature fees for a create plus its first
 *  buy, kept back from the balance so the create itself can still be paid.
 *  An upper-bound estimate, not a quote: market, Token-2022 mint + vault,
 *  Big Red state, Gold config/vault + hook meta list, split record, the
 *  marketing allocation + vault when on, then the buyer's ATA (~0.0021),
 *  the contribution PDA (0.0014616) and up to two fee-vault rent top-ups
 *  (≤ 0.00089088 each) — about 0.028 SOL at today's rent. The wallet prompt
 *  shows the exact figure. */
export const CREATE_RENT_ESTIMATE_LAMPORTS = 30_000_000n;

const LAMPORTS_PER_SOL = 1_000_000_000n;

/** A decimal SOL string → lamports, exactly (≤ 9 decimals). null if it is
 *  not a plain non-negative decimal. */
export function parseSolToLamports(input: string): bigint | null {
  const s = input.trim();
  if (!/^\d*(\.\d*)?$/.test(s) || s === "" || s === ".") return null;
  const [whole, frac = ""] = s.split(".");
  if (frac.length > 9) return null;
  return BigInt(whole || "0") * LAMPORTS_PER_SOL + BigInt((frac + "000000000").slice(0, 9));
}

/** Lamports → SOL as a JS number for the create callers' `firstBuySol`
 *  (they convert back with Math.round(sol × 1e9), exact at these sizes). */
export function lamportsToSol(lamports: bigint): number {
  return Number(lamports) / 1e9;
}

/** The fresh curve the atomic buy executes against (open_market seeds). */
export function freshCurve(cfg: FirstBuyConfig) {
  return {
    virtualSol: cfg.initVirtualSol,
    virtualToken: cfg.initVirtualToken,
    realTokenReserves: cfg.curveTokens,
  };
}

export interface FirstBuyPreview extends BuyFillQuote {
  /** tokensOut as a % of the launch's total supply (marketing launches mint
   *  TOTAL_SUPPLY × bps / 10_000 more into their vault). */
  pctOfSupply: number;
}

/** The exact fill of the creator's first buy: elapsed 0, isCreator. */
export function previewFirstBuy(
  cfg: FirstBuyConfig,
  lamports: bigint,
  marketingBps = 0
): FirstBuyPreview | null {
  if (lamports <= 0n) return null;
  const fill = quoteBuyFill(freshCurve(cfg), lamports, cfg.tradeFeeBps, {
    elapsedSeconds: 0n,
    isCreator: true,
  });
  if (!fill) return null;
  const supply = LAUNCH_TOTAL_SUPPLY + (LAUNCH_TOTAL_SUPPLY * BigInt(Math.max(0, marketingBps))) / 10_000n;
  // 1e-6 % resolution, computed in bigint so 1B-scale numbers stay exact.
  const pctMicro = (fill.tokensOut * 100_000_000n) / supply;
  return { ...fill, pctOfSupply: Number(pctMicro) / 1e6 };
}

/** min_tokens_out for the ATOMIC path: the exact Config quote minus one base
 *  unit (never 0 — the program refuses 0 with MinTokensOutZero). */
export function atomicFirstBuyMinOut(cfg: FirstBuyConfig, lamports: bigint): bigint {
  const out = previewFirstBuy(cfg, lamports)?.tokensOut ?? 0n;
  return out > 1n ? out - 1n : 1n;
}

/** The most a first buy can usefully spend: the fee-inclusive amount that
 *  sells out the fresh curve (larger sends are clamped). */
export function firstBuyCurveMaxLamports(cfg: FirstBuyConfig): bigint | null {
  return maxUsefulSolIn(freshCurve(cfg), cfg.tradeFeeBps);
}

/** Solana's base fee per signature, lamports. */
export const LAMPORTS_PER_SIGNATURE = 5_000n;
/** Signatures on the atomic launch: the creator and the mint keypair. */
export const ATOMIC_LAUNCH_SIGNATURES = 2;

/** What ONE transaction costs to send, beyond rent: the priority fee the
 *  network charges (compute-unit price × the requested LIMIT, in
 *  µLamports, rounded up), the Jito tip when the plan carries one, and the
 *  base fee per signature. Pass the plan the transaction will be sent with
 *  (resolveSniperPlan with the same limit) so this is the number signed. */
export function executionFeeLamports(
  plan: { computeUnitPriceMicroLamports: number; tipLamports: number },
  computeUnits: number,
  signatures: number = ATOMIC_LAUNCH_SIGNATURES
): bigint {
  const price = BigInt(Math.max(0, Math.ceil(plan.computeUnitPriceMicroLamports)));
  const priority = (price * BigInt(Math.max(0, computeUnits)) + 999_999n) / 1_000_000n;
  return priority + BigInt(Math.max(0, Math.ceil(plan.tipLamports))) + LAMPORTS_PER_SIGNATURE * BigInt(Math.max(1, signatures));
}

/** Lamports to keep back for the create: estimated rent plus what the ONE
 *  launch transaction costs to send (executionFeeLamports). Since t35u the
 *  create and the first buy are a single transaction, so this is one fee,
 *  not two. */
export function createReserveLamports(executionLamports: bigint): bigint {
  return CREATE_RENT_ESTIMATE_LAMPORTS + (executionLamports > 0n ? executionLamports : 0n);
}

/** The refusal for an entered amount, or null when it can be sent. */
export function validateFirstBuy(args: {
  lamports: bigint | null;
  cfg: FirstBuyConfig | null;
  balanceLamports: bigint | null;
  reserveLamports: bigint;
}): string | null {
  const { lamports, cfg, balanceLamports, reserveLamports } = args;
  if (lamports === null) return "Enter an amount in SOL, e.g. 0.5.";
  if (lamports <= 0n) return "Enter an amount above 0, or choose Skip.";
  if (lamports < FIRST_BUY_MIN_LAMPORTS) return "The smallest buy is 0.001 SOL.";
  if (!cfg) return "Launchpad config unavailable — can't price the buy. Try again, or Skip.";
  const curveMax = firstBuyCurveMaxLamports(cfg);
  if (curveMax !== null && lamports > curveMax) {
    return `The curve sells out at ${fmtSol(curveMax)} SOL — enter that or less.`;
  }
  if (balanceLamports === null) return "Couldn't read your wallet balance. Try again, or Skip.";
  const spendable = balanceLamports - reserveLamports;
  if (lamports > spendable) {
    return spendable > 0n
      ? `You can spend up to ${fmtSol(spendable)} SOL after keeping ~${fmtSol(reserveLamports)} SOL for the create's rent and fees.`
      : `Your balance doesn't cover a buy on top of the create's ~${fmtSol(reserveLamports)} SOL rent and fees. Skip, or add SOL.`;
  }
  return null;
}

/** Lamports → "1.234567" (≤ 6 decimals, trailing zeros trimmed, floored). */
export function fmtSol(lamports: bigint): string {
  const neg = lamports < 0n;
  const v = neg ? -lamports : lamports;
  const whole = v / LAMPORTS_PER_SOL;
  const frac = ((v % LAMPORTS_PER_SOL) / 1_000n).toString().padStart(6, "0").replace(/0+$/, "");
  return `${neg ? "-" : ""}${whole}${frac ? "." + frac : ""}`;
}

/** Raw token units (6 decimals) → "50,462,238.53". */
export function fmtTokens(raw: bigint): string {
  const whole = raw / 1_000_000n;
  const cents = (raw % 1_000_000n) / 10_000n;
  return `${whole.toLocaleString("en-US")}.${cents.toString().padStart(2, "0")}`;
}
