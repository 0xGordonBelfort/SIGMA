// marketDecode — server-safe decode of the sigma_launchpad on-chain
// accounts (Market / Config / Contribution) + the bonding-curve quote
// math, mirroring programs/sigma-launchpad/src/{state.rs,curve.rs,lib.rs}.
//
// This module is imported by BOTH the browser hook (useSigma) and Node
// workers (scripts/sigma-indexer.ts, aggregateSweep) — it must never
// import React, Privy, or anything browser-only. @solana/web3.js
// PublicKey is the only dependency.
//
// Layouts are the Anchor borsh wire format in the exact field order of
// state.rs; all byte offsets below derive from that order. Account
// discriminators are copied verbatim from the canonical IDL,
// target/idl/sigma_launchpad.json (accounts[].discriminator).

import { PublicKey } from "@solana/web3.js";
import { MAX_SLIPPAGE_BPS } from "../trading/slippage";

/* ── Account discriminators (target/idl/sigma_launchpad.json) ── */

export const MARKET_ACCOUNT_DISCRIMINATOR = Uint8Array.from([
  219, 190, 213, 55, 0, 227, 198, 154,
]);
export const CONFIG_ACCOUNT_DISCRIMINATOR = Uint8Array.from([
  155, 12, 170, 224, 30, 250, 204, 130,
]);
export const CONTRIBUTION_ACCOUNT_DISCRIMINATOR = Uint8Array.from([
  182, 187, 14, 111, 72, 167, 242, 212,
]);

/* ── Constants mirrored from constants.rs ────────────────────── */

/** BPS_DENOMINATOR (constants.rs). */
export const BPS_DENOMINATOR = 10_000n;

/** TRADE_FEE_BPS default baked into Config at initialize_config
 *  (constants.rs). Quote callers should prefer the live
 *  Config.trade_fee_bps; this is the fallback when the Config account
 *  hasn't been read yet. */
export const DEFAULT_TRADE_FEE_BPS = 130;

/* ── Snapshot types ──────────────────────────────────────────── */

/** Full decode of the on-chain `Market` account (8 + 206 bytes; this said
 *  8 + 190, the size before `created_at` and `trading_starts_at` were
 *  appended — see MARKET_ACCOUNT_LEN below, which is the one copy).
 *  Field set mirrors state.rs; `launchType` is the app-facing
 *  two-value kind the DB/UI use (both presale modes → "pump_max"). */
export interface SigmaMarketSnapshot {
  mint: string;
  creator: string;
  /** Raw LaunchMode byte — 0=FairLaunch, 1=PresaleFixed, 2=PresaleWhitelist. */
  launchMode: number;
  /** "fair_launch" (mode 0) | "pump_max" (modes 1 and 2). */
  launchType: "pump_max" | "fair_launch";
  /** Virtual SOL reserves (lamports). */
  virtualSol: bigint;
  /** Virtual token reserves (raw, 6 decimals). */
  virtualToken: bigint;
  /** Real SOL collected on the curve (lamports). */
  realSolReserves: bigint;
  /** Curve tokens still available to sell (raw). */
  realTokenReserves: bigint;
  /** Tokens held back for the LP (raw). */
  lpReservedTokens: bigint;
  /** PRESALE_FIXED hard cap (lamports); 0 for other modes. */
  fixedRaiseTarget: bigint;
  /** PRESALE_FIXED running total contributed (lamports). */
  totalContributed: bigint;
  /** PRESALE_WHITELIST merkle root; all-zero otherwise. */
  whitelistRoot: Uint8Array;
  /** The 0.20% LP leg accrued across bonding (lamports). Held in the Market
   *  PDA — NOT counted in realSolReserves, so it never moves the graduation
   *  trigger — and folded into lpReservedSol by `graduate`. */
  lpFeeReserve: bigint;
  /** Unix seconds of the last trade (or creation, if none). The reference
   *  point for `sweep_stalled_lp_reserve` — it measures STALENESS, not age, so
   *  a market that is still trading can never be swept however old it is. */
  lastActivityAt: bigint;
  /** The TREASURY leg accrued across bonding (lamports), HELD rather than paid
   *  out. Released to the treasury at graduation; swept with the LP reserve if
   *  the market stalls.
   *
   *  ⚠️ THE REFERRAL LEG IS NOT IN HERE, and this said "Referral + treasury".
   *  `split_trade_fee` computes `treasury = fee − creator − lp` and the trade
   *  handlers accrue `treasury_cut` alone (programs/sigma-launchpad/src/lib.rs);
   *  the 10 bps team-wallet slice is paid out of the CREATOR's leg, in real
   *  time, to the partner — or kept by the creator when none is named. Reading
   *  this field as "referral + treasury" overstates Sigma's held revenue by the
   *  partner's slice, which is the retired four-leg model.
   *
   *  The creator and referral legs are the ones paid in real time during
   *  bonding. */
  protocolFeeReserve: bigint;
  createdAt: bigint;
  tradingStartsAt: bigint;
  /** MarketStatus — Active=0, Graduated=1. */
  status: "active" | "graduated";
  /** True once the curve is locked (post-graduation). */
  finalized: boolean;
  /** True once `migrate` has seeded the Sigma DEX pool. */
  migrated: boolean;
  /** SOL reserved for the LP at graduation (lamports). */
  lpReservedSol: bigint;
  vaultBump: number;
  bump: number;
}

/** Decode of the global `Config` account (8 + 126 bytes). */
export interface SigmaConfigSnapshot {
  authority: string;
  platformTreasury: string;
  tradeFeeBps: number;
  graduationFeeBps: number;
  initVirtualSol: bigint;
  initVirtualToken: bigint;
  curveTokens: bigint;
  lpReservedTokens: bigint;
  graduationSolThreshold: bigint;
  presaleFixedTarget: bigint;
  paused: boolean;
  launchCount: bigint;
  bump: number;
}

/** Decode of a `Contribution` account (8 + 74 bytes). */
export interface SigmaContributionSnapshot {
  market: string;
  user: string;
  /** Lamports contributed to the fixed-raise presale. */
  amount: bigint;
  claimed: boolean;
  bump: number;
}

/* ── Decoders ────────────────────────────────────────────────── */

function hasDiscriminator(bytes: Buffer, disc: Uint8Array): boolean {
  if (bytes.length < 8) return false;
  for (let i = 0; i < 8; i++) {
    if (bytes[i] !== disc[i]) return false;
  }
  return true;
}

function toBuffer(data: Buffer | Uint8Array): Buffer {
  return data instanceof Buffer ? data : Buffer.from(data);
}

// Market layout (state.rs field order):
//   disc[8] mint[32] creator[32] launch_mode[1] virtual_sol[8]
//   virtual_token[8] real_sol_reserves[8] real_token_reserves[8]
//   lp_reserved_tokens[8] fixed_raise_target[8] total_contributed[8]
//   whitelist_root[32] status[1] finalized[1] migrated[1]
//   lp_reserved_sol[8] lp_fee_reserve[8] vault_bump[1] bump[1] created_at[8]
//   protocol_fee_reserve[8] created_at[8] trading_starts_at[8] = 8 + 206 bytes.  (created_at was renamed
//   last_activity_at; same slot, same width.)
//
// ⚠️ LAYOUT GREW on the 1.30%-split rewrite: `lp_fee_reserve` was inserted
// after `lp_reserved_sol`, moving vault_bump 164->180 and bump 165->181. A
// Market written by the previous program is 8 bytes shorter and now fails the
// length check below, returning null rather than silently mis-reading
// vault_bump as the high byte of a u64. (Offsets quoted here are
// ACCOUNT-relative, i.e. they include the 8-byte discriminator, matching the
// readBigUInt64LE calls below — not struct-relative.) That is the correct behaviour for a
// devnet-only program being redeployed; it is NOT safe as an in-place upgrade
// over live markets, which is why state.rs says so at the field.
// 8 + 206 since S3: `created_at` and `trading_starts_at` appended after
// protocol_fee_reserve (state.rs). The check below is `<`, so a LONGER account still
// decodes — every offset above is unchanged, which is the property appending buys.
// EXPORTED because it was copied once and the copy rotted:
// scripts/backfill-bigred-state.ts kept its own `MARKET_LEN = 198` ("8 + 190")
// and passed it as an EXACT `{ dataSize }` filter to getProgramAccounts, so it
// matched none of the three live 214-byte markets on devnet and reported
// success over zero rows. One source, imported, and section 6 of
// verify-client-ordinals pins it against the built IDL.
export const MARKET_ACCOUNT_LEN = 8 + 206;

export function decodeMarketAccount(
  data: Buffer | Uint8Array
): SigmaMarketSnapshot | null {
  const bytes = toBuffer(data);
  if (bytes.length < MARKET_ACCOUNT_LEN) return null;
  if (!hasDiscriminator(bytes, MARKET_ACCOUNT_DISCRIMINATOR)) return null;
  const launchMode = bytes[72]!;
  return {
    mint: new PublicKey(bytes.subarray(8, 40)).toBase58(),
    creator: new PublicKey(bytes.subarray(40, 72)).toBase58(),
    launchMode,
    // LaunchMode (state.rs): FairLaunch=0 → "fair_launch";
    // PresaleFixed=1 / PresaleWhitelist=2 → the app's "pump_max" kind.
    launchType: launchMode === 0 ? "fair_launch" : "pump_max",
    virtualSol: bytes.readBigUInt64LE(73),
    virtualToken: bytes.readBigUInt64LE(81),
    realSolReserves: bytes.readBigUInt64LE(89),
    realTokenReserves: bytes.readBigUInt64LE(97),
    lpReservedTokens: bytes.readBigUInt64LE(105),
    fixedRaiseTarget: bytes.readBigUInt64LE(113),
    totalContributed: bytes.readBigUInt64LE(121),
    whitelistRoot: Uint8Array.from(bytes.subarray(129, 161)),
    status: bytes[161] === 1 ? "graduated" : "active",
    finalized: bytes[162] === 1,
    migrated: bytes[163] === 1,
    lpReservedSol: bytes.readBigUInt64LE(164),
    lpFeeReserve: bytes.readBigUInt64LE(172),
    vaultBump: bytes[180]!,
    bump: bytes[181]!,
    // APPENDED after bump, so every offset above is unchanged. The fork's Big
    // Red fields sit after THIS one, which is what keeps one decoder valid for
    // both programs — asserted by verify-fork-parity.mjs until Phase C merged
    // them into one; the layout claim now stands on the single crate itself.
    lastActivityAt: bytes.readBigInt64LE(182),
    protocolFeeReserve: bytes.readBigUInt64LE(190),
    /** Creation time, never rewritten by a trade — unlike lastActivityAt. */
    createdAt: bytes.readBigInt64LE(198),
    /** Unix seconds before which every swap is refused, and the snipe-fee anchor. */
    tradingStartsAt: bytes.readBigInt64LE(206),
  };
}

// Config layout (state.rs field order):
//   disc[8] authority[32] platform_treasury[32] trade_fee_bps[2]
//   graduation_fee_bps[2] init_virtual_sol[8] init_virtual_token[8]
//   curve_tokens[8] lp_reserved_tokens[8] graduation_sol_threshold[8]
//   presale_fixed_target[8] paused[1] launch_count[8] bump[1] = 8 + 126.
const CONFIG_ACCOUNT_LEN = 8 + 126;

export function decodeConfigAccount(
  data: Buffer | Uint8Array
): SigmaConfigSnapshot | null {
  const bytes = toBuffer(data);
  if (bytes.length < CONFIG_ACCOUNT_LEN) return null;
  if (!hasDiscriminator(bytes, CONFIG_ACCOUNT_DISCRIMINATOR)) return null;
  return {
    authority: new PublicKey(bytes.subarray(8, 40)).toBase58(),
    platformTreasury: new PublicKey(bytes.subarray(40, 72)).toBase58(),
    tradeFeeBps: bytes.readUInt16LE(72),
    graduationFeeBps: bytes.readUInt16LE(74),
    initVirtualSol: bytes.readBigUInt64LE(76),
    initVirtualToken: bytes.readBigUInt64LE(84),
    curveTokens: bytes.readBigUInt64LE(92),
    lpReservedTokens: bytes.readBigUInt64LE(100),
    graduationSolThreshold: bytes.readBigUInt64LE(108),
    presaleFixedTarget: bytes.readBigUInt64LE(116),
    paused: bytes[124] === 1,
    launchCount: bytes.readBigUInt64LE(125),
    bump: bytes[133]!,
  };
}

// Contribution layout (state.rs field order):
//   disc[8] market[32] user[32] amount[8] claimed[1] bump[1] = 8 + 74.
const CONTRIBUTION_ACCOUNT_LEN = 8 + 74;

export function decodeContributionAccount(
  data: Buffer | Uint8Array
): SigmaContributionSnapshot | null {
  const bytes = toBuffer(data);
  if (bytes.length < CONTRIBUTION_ACCOUNT_LEN) return null;
  if (!hasDiscriminator(bytes, CONTRIBUTION_ACCOUNT_DISCRIMINATOR)) return null;
  return {
    market: new PublicKey(bytes.subarray(8, 40)).toBase58(),
    user: new PublicKey(bytes.subarray(40, 72)).toBase58(),
    amount: bytes.readBigUInt64LE(72),
    claimed: bytes[80] === 1,
    bump: bytes[81]!,
  };
}

/* ── Curve quote math (mirror of curve.rs + lib.rs) ──────────── */
//
// All math is bigint (JS bigints are arbitrary precision, covering the
// program's u128 intermediates). Rounding mirrors the program exactly: fees
// are CEILED (curve::fee_cut), tokens out are FLOORED (ceil on new_vt), and
// the clamp inverse / gross-up are ceilings. Cross-checked against fixture
// vectors emitted by curve.rs `creator_exemption_tests::emit_quote_fixture`.

/** Fee cut: `amount * bps / 10_000`, FLOORED. Kept for the DEX quote
 *  (dexPoolDecode imports it); the launchpad curve uses feeCutCeil. */
export function feeCut(amount: bigint, bps: number): bigint {
  return (amount * BigInt(bps)) / BPS_DENOMINATOR;
}

/** `ceil(a / b)` for non-negative bigints, b > 0. */
function ceilDiv(a: bigint, b: bigint): bigint {
  return (a + b - 1n) / b;
}

/** Launchpad fee cut: `ceil(amount * bps / 10_000)` (curve.rs::fee_cut). */
export function feeCutCeil(amount: bigint, bps: number): bigint {
  return ceilDiv(amount * BigInt(bps), BPS_DENOMINATOR);
}

/** Snipe-fee schedule (curve.rs::snipe_fee_bps / constants.rs SNIPE_FEE_*):
 *  9900 bps at the open, halving every second, zero from 3 s on. */
export const SNIPE_FEE_OPENING_BPS = 9_900;
export const SNIPE_FEE_WINDOW_SECONDS = 3n;
export const SNIPE_FEE_HALF_LIFE_SECONDS = 1n;

export function snipeFeeBps(elapsedSeconds: bigint | number): number {
  const e = BigInt(elapsedSeconds);
  if (e >= SNIPE_FEE_WINDOW_SECONDS) return 0;
  const halvings = (e < 0n ? 0n : e) / SNIPE_FEE_HALF_LIFE_SECONDS;
  return SNIPE_FEE_OPENING_BPS >> Number(halvings > 15n ? 15n : halvings);
}

/** The rate THIS buyer pays (curve.rs::snipe_fee_bps_for): the market's
 *  creator is exempt for every buy; everyone else pays the schedule. */
export function snipeFeeBpsFor(
  elapsedSeconds: bigint | number,
  isCreator: boolean
): number {
  return isCreator ? 0 : snipeFeeBps(elapsedSeconds);
}

export interface BuyQuoteOptions {
  /** Whole seconds since `trading_starts_at` at execution. Omitted → treated
   *  as past the snipe window (no snipe fee), the previous behaviour. */
  elapsedSeconds?: bigint | number;
  /** Signer is `market.creator` → snipe fee 0 at any elapsed. */
  isCreator?: boolean;
}

export interface BuyFillQuote {
  taxBps: number;
  snipeFee: bigint;
  fee: bigint;
  solForCurve: bigint;
  tokensOut: bigint;
}

/** The full curve-buy fill, mirroring curve.rs::quote_buy (shared by the
 *  program's `buy` and `buy_v2`) bit for bit, partial-fill clamp included:
 *    snipe = ceil(sol_in*tax); fee = ceil((sol_in-snipe)*bps);
 *    out = vt - ceil(k/(vs + curve_leg)), floored;
 *    if out > left: out = left; charged = min(gross_up(inverse(left)), after_tax);
 *    fee/curve leg re-derived from charged; snipe = min(gross_up(charged,tax), sol_in) - charged.
 *  Returns null on inputs the program would reject with MathOverflow. */
export function quoteBuyFill(
  market: Pick<
    SigmaMarketSnapshot,
    "virtualSol" | "virtualToken" | "realTokenReserves"
  >,
  solInLamports: bigint,
  tradeFeeBps: number = DEFAULT_TRADE_FEE_BPS,
  opts: BuyQuoteOptions = {}
): BuyFillQuote | null {
  if (solInLamports < 0n) return null;
  const taxBps =
    opts.elapsedSeconds === undefined
      ? 0
      : snipeFeeBpsFor(opts.elapsedSeconds, opts.isCreator === true);
  const vs = market.virtualSol;
  const vt = market.virtualToken;
  const left = market.realTokenReserves;
  const grossUp = (net: bigint, bps: number): bigint | null => {
    const denom = BPS_DENOMINATOR - BigInt(bps);
    return denom > 0n ? ceilDiv(net * BPS_DENOMINATOR, denom) : null;
  };
  let snipeFee = taxBps === 0 ? 0n : feeCutCeil(solInLamports, taxBps);
  const afterTax = solInLamports - snipeFee;
  let fee = feeCutCeil(afterTax, tradeFeeBps);
  let solForCurve = afterTax - fee;
  const newVs = vs + solForCurve;
  if (newVs <= 0n) return null;
  let tokensOut = vt - ceilDiv(vs * vt, newVs);
  if (tokensOut < 0n) return null;
  if (tokensOut > left) {
    tokensOut = left;
    const targetVt = vt - left;
    if (targetVt <= 0n) return null;
    const needed = ceilDiv(vs * vt, targetVt) - vs;
    if (needed < 0n) return null;
    const g = grossUp(needed, tradeFeeBps);
    if (g === null) return null;
    const charged = g < afterTax ? g : afterTax;
    fee = feeCutCeil(charged, tradeFeeBps);
    solForCurve = charged - fee;
    let executedGross = charged;
    if (taxBps !== 0) {
      const gt = grossUp(charged, taxBps);
      if (gt === null) return null;
      executedGross = gt < solInLamports ? gt : solInLamports;
    }
    snipeFee = executedGross - charged;
  }
  return { taxBps, snipeFee, fee, solForCurve, tokensOut };
}

/** Tokens out for a buy of `solInLamports` — the `tokens_out` of
 *  quoteBuyFill (ceiled fees, floored output, clamp re-pricing). Pass
 *  `opts.elapsedSeconds` (and `opts.isCreator`) to apply the snipe fee;
 *  without them the quote is the post-window fill, as before.
 *  Only meaningful for curve modes (FairLaunch / PresaleWhitelist) —
 *  a PresaleFixed `buy` is a SOL contribution with no tokens out. */
export function quoteBuyTokensOut(
  market: Pick<
    SigmaMarketSnapshot,
    "virtualSol" | "virtualToken" | "realTokenReserves"
  >,
  solInLamports: bigint,
  tradeFeeBps: number = DEFAULT_TRADE_FEE_BPS,
  opts: BuyQuoteOptions = {}
): bigint {
  if (solInLamports <= 0n) return 0n;
  const fill = quoteBuyFill(market, solInLamports, tradeFeeBps, opts);
  if (!fill) return 0n;
  return fill.tokensOut > 0n ? fill.tokensOut : 0n;
}

/**
 * The largest `solIn` that is NOT wasted on this curve — i.e. the fee-inclusive
 * amount that exactly exhausts `realTokenReserves`.
 *
 * ── WHY CALLERS MUST CAP WITH THIS ──
 * The on-chain buy clamps tokens_out to the remaining curve supply but, in the
 * currently DEPLOYED bytecode, does NOT reduce the SOL leg: the fee is taken on
 * the full sol_in and the whole remainder goes to the Market PDA, unrefunded.
 * min_tokens_out cannot catch it because quoteBuyTokensOut above applies the
 * identical clamp — the floor the client computes is already below the clamped
 * fill, so the slippage check passes.
 *
 * That is deterministic on the graduating buy of EVERY FairLaunch, since the
 * curve exhausts exactly at the graduation threshold. Measured against the real
 * constants: a 5 SOL buy into a market at ~84.9 SOL received a fill worth
 * 0.1067 SOL and paid all 5 — a 97.9% overcharge, once per market.
 *
 * programs/sigma-launchpad now charges only for the clamped fill, but that
 * requires a REDEPLOY. Until it lands, capping here stops the app's own call
 * sites from overpaying. It cannot protect a hand-built transaction, which is
 * why the program fix is the real one.
 *
 * Returns null when the curve has room for any size (the normal case), so a
 * caller can leave the user's amount alone.
 */
export function maxUsefulSolIn(
  market: Pick<
    SigmaMarketSnapshot,
    "virtualSol" | "virtualToken" | "realTokenReserves"
  >,
  tradeFeeBps: number = DEFAULT_TRADE_FEE_BPS
): bigint | null {
  const { virtualSol: vs, virtualToken: vt, realTokenReserves: left } = market;
  if (left <= 0n || left >= vt) return null;
  // Inverse of the curve, ceiling-rounded so it can only ever buy slightly MORE
  // than the remaining supply, never less. Mirrors curve::sol_in_for_tokens.
  const targetVt = vt - left;
  const k = vs * vt;
  const needed = (k + targetVt - 1n) / targetVt - vs;
  if (needed <= 0n) return null;
  // Gross it back up: buy() is quoted fee-inclusive. Mirrors curve::gross_up.
  const denom = BPS_DENOMINATOR - BigInt(tradeFeeBps);
  if (denom <= 0n) return null;
  return (needed * BPS_DENOMINATOR + denom - 1n) / denom;
}

/** Estimated SOL out (lamports, net of fee) for a sell of `tokensIn`,
 *  mirroring lib.rs::sell (review 2026-11-01 rounding, curve.rs:133-147, :28):
 *    gross = vs - ceil(k/(vt + tokens_in))   (FLOORED payout)
 *    gross = min(gross, real_sol_reserves)  (when the snapshot carries it)
 *    fee   = ceil(gross * bps / 10000)       (fee_cut rounds UP)
 *    sol_out = gross - fee.
 *  It used to floor the new reserve and the fee, over-quoting by up to 2
 *  lamports against the program. Not modelled: the one-time rent top-up of a
 *  fresh recipient fee vault that `sell` takes from proceeds (<= the
 *  rent-exempt minimum of a 0-byte account, ~890,880 lamports), which only
 *  applies when no earlier trade funded that vault. */
export function quoteSellSolOut(
  market: Pick<SigmaMarketSnapshot, "virtualSol" | "virtualToken"> &
    Partial<Pick<SigmaMarketSnapshot, "realSolReserves">>,
  tokensIn: bigint,
  tradeFeeBps: number = DEFAULT_TRADE_FEE_BPS
): bigint {
  if (tokensIn <= 0n) return 0n;
  const vs = market.virtualSol;
  const vt = market.virtualToken;
  const newVt = vt + tokensIn;
  if (newVt <= 0n) return 0n;
  const newVs = ceilDiv(vs * vt, newVt);
  let gross = vs - newVs;
  if (typeof market.realSolReserves === "bigint" && gross > market.realSolReserves) {
    gross = market.realSolReserves;
  }
  if (gross <= 0n) return 0n;
  const fee = feeCutCeil(gross, tradeFeeBps);
  const out = gross - fee;
  return out > 0n ? out : 0n;
}

/** How many tokens must be sold to receive approximately `targetSolOut`
 *  lamports NET of fee — the exact inverse of quoteSellSolOut.
 *
 *  Quick Sell needs this because the two halves of the feature are stated in
 *  different units: the user sets ONE SOL amount for both modes, but the
 *  on-chain `sell` takes a token amount. Something has to convert, and doing
 *  it by binary-searching quoteSellSolOut would be both slower and less
 *  accurate than inverting the curve, which is closed-form:
 *
 *    net   = gross - feeCut(gross)      ⇒  gross = ceil(net * 10000 / (10000 - bps))
 *    gross = vs - (vs·vt)/(vt + t)      ⇒  t     = ceil((vs·vt)/(vs - gross)) - vt
 *
 *  Both divisions round UP so the result errs toward selling a hair MORE than
 *  needed. That direction is deliberate: rounding down would land just under
 *  the user's requested SOL, and the whole point of the feature is "give me
 *  about this much SOL".
 *
 *  Returns 0n when the target is unreachable — `gross >= vs` means the curve
 *  cannot pay out that much at any size, and a caller must treat 0n as
 *  "impossible", never as "sell nothing". */
export function quoteSellTokensForSol(
  market: Pick<SigmaMarketSnapshot, "virtualSol" | "virtualToken">,
  targetSolOutLamports: bigint,
  tradeFeeBps: number = DEFAULT_TRADE_FEE_BPS
): bigint {
  if (targetSolOutLamports <= 0n) return 0n;
  const vs = market.virtualSol;
  const vt = market.virtualToken;
  if (vs <= 0n || vt <= 0n) return 0n;

  const bps = BigInt(Math.min(9999, Math.max(0, Math.round(tradeFeeBps))));
  const denom = 10_000n - bps;
  if (denom <= 0n) return 0n;

  // gross = ceil(net * 10000 / (10000 - bps))
  const gross = (targetSolOutLamports * 10_000n + denom - 1n) / denom;

  // The curve's payout is bounded by vs; asking for more is unsatisfiable.
  if (gross >= vs) return 0n;

  // tokensIn = ceil((vs*vt)/(vs - gross)) - vt
  const rem = vs - gross;
  const newVt = (vs * vt + rem - 1n) / rem;
  const tokensIn = newVt - vt;
  return tokensIn > 0n ? tokensIn : 0n;
}

/** Scale a quoted output down by a slippage tolerance, floored —
 *  `quote * (1 - slippagePct/100)` in pure bigint. Used to derive the
 *  min_tokens_out / min_sol_out instruction args from a UI percent. */
export function applySlippage(quote: bigint, slippagePct: number): bigint {
  if (quote <= 0n) return 0n;
  // Capped at the platform ceiling, so no caller can send a floor looser than
  // MAX_SLIPPAGE_PCT of the quote (a 100% tolerance used to floor at zero).
  const pctBps = Math.min(MAX_SLIPPAGE_BPS, Math.max(0, Math.round(slippagePct * 100)));
  return (quote * (BPS_DENOMINATOR - BigInt(pctBps))) / BPS_DENOMINATOR;
}
