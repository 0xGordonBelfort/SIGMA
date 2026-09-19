// dexPoolDecode — server-safe decode of the sigma-dex on-chain accounts
// (Pool / Config) + the constant-product SOL-skim quote math, mirroring
// programs/sigma-dex/src/{state.rs,math.rs,lib.rs}.
//
// Imported by BOTH the browser hook (useSigmaDex) and any Node smoke test —
// must never import React/Privy/browser-only. Layouts are the Anchor borsh
// wire format in the exact field order of state.rs.

import { PublicKey } from "@solana/web3.js";
import { accountDiscriminator } from "./programs";
import { BPS_DENOMINATOR, feeCut, applySlippage } from "./marketDecode";

export { applySlippage };

/* ── Account discriminators (sha256("account:<Name>")[..8]) ──── */
// Computed via the shared helper rather than hardcoded so they can never
// drift. The DEX `Config` and the launchpad `Config` share a name, hence the
// same discriminator — disambiguation is by which program owns the account.
const POOL_DISCRIMINATOR = accountDiscriminator("Pool");
const CONFIG_DISCRIMINATOR = accountDiscriminator("Config");

/* ── Fee tiers (mirror programs/sigma-dex/src/constants.rs) ───── */

/** STANDARD-tier total ($69K–$15M MC): 1.30%.
 *
 *  ⚠️ THIS IS NOT A DISPLAY STRING — IT PRICES REAL TRADES. dexTotalBps() below
 *  feeds quoteDexBuy/quoteDexSell/quoteDexSellTokensForSol, which compute the
 *  client's MIN-OUT. It sat at 125 after the program moved to 130, so every
 *  quote promised more output than sigma-dex would deliver: the trade either
 *  reverted on slippage or filled worse than the number the user agreed to.
 *  Nothing caught it — this file imports nothing from fees.ts and no gate in
 *  verify:all reads it. Mirror programs/sigma-dex/src/constants.rs
 *  DEFAULT_FEE_BPS, and move both in the same commit. */
export const DEX_STANDARD_TOTAL_BPS = 130;
/** LARGE-tier total ($15M+ MC): 0.30%. */
export const DEX_LARGE_TOTAL_BPS = 30;

/** Authoritative total fee bps the chain charges for a pool — driven by the
 *  pool's `largeCap` flag (NOT the display marketCapUsd). Quote with this so
 *  the client min-out matches what the program computes. */
export function dexTotalBps(largeCap: boolean): number {
  return largeCap ? DEX_LARGE_TOTAL_BPS : DEX_STANDARD_TOTAL_BPS;
}

/* ── Snapshot types ──────────────────────────────────────────── */

/** Decode of the on-chain `Pool` account (8 + 126 bytes). */
export interface DexPoolSnapshot {
  tokenMint: string;
  lpMint: string;
  /** SOL reserves (lamports). */
  solReserves: bigint;
  /** Token reserves (raw, mint decimals). */
  tokenReserves: bigint;
  lpSupply: bigint;
  /** Display mirror of the tier total — the swap derives fees from largeCap. */
  feeBps: number;
  graduated: boolean;
  /** Token creator (SOL recipient of the creator fee); all-zero for
   *  permissionless pools (creator share folds to House). */
  creator: string;
  /** Fee tier: false = STANDARD (130 bps), true = LARGE (30 bps). */
  largeCap: boolean;
}

/** Decode of the DEX `Config` account (8 + 76 bytes). */
export interface DexConfigSnapshot {
  authority: string;
  /** House (Sigma) fee recipient — the swap's `treasury` account. */
  treasury: string;
  defaultFeeBps: number;
  paused: boolean;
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

// Pool layout (state.rs field order):
//   disc[8] token_mint[32] lp_mint[32] sol_reserves[8] token_reserves[8]
//   lp_supply[8] fee_bps[2] graduated[1] creator[32] large_cap[1]
//   auth_bump[1] bump[1] = 8 + 126 bytes.
const POOL_ACCOUNT_LEN = 8 + 126;

export function decodePoolAccount(
  data: Buffer | Uint8Array
): DexPoolSnapshot | null {
  const bytes = toBuffer(data);
  // Exact length (Anchor allocates exactly 8 + INIT_SPACE) so a layout drift or
  // a wrong-account buffer fails loudly instead of decoding stale trailing bytes.
  if (bytes.length !== POOL_ACCOUNT_LEN) return null;
  if (!hasDiscriminator(bytes, POOL_DISCRIMINATOR)) return null;
  return {
    tokenMint: new PublicKey(bytes.subarray(8, 40)).toBase58(),
    lpMint: new PublicKey(bytes.subarray(40, 72)).toBase58(),
    solReserves: bytes.readBigUInt64LE(72),
    tokenReserves: bytes.readBigUInt64LE(80),
    lpSupply: bytes.readBigUInt64LE(88),
    feeBps: bytes.readUInt16LE(96),
    graduated: bytes[98] === 1,
    creator: new PublicKey(bytes.subarray(99, 131)).toBase58(),
    largeCap: bytes[131] === 1,
  };
}

// Config layout (state.rs field order):
//   disc[8] authority[32] treasury[32] default_fee_bps[2] paused[1]
//   pool_count[8] bump[1] = 8 + 76 bytes.
const CONFIG_ACCOUNT_LEN = 8 + 76;

export function decodeDexConfigAccount(
  data: Buffer | Uint8Array
): DexConfigSnapshot | null {
  const bytes = toBuffer(data);
  // Exact length — same rationale as decodePoolAccount. NOTE: the launchpad
  // Config shares this discriminator, so callers MUST also verify the account is
  // owned by the DEX program (see the owner check in useSigmaDex fetch sites).
  if (bytes.length !== CONFIG_ACCOUNT_LEN) return null;
  if (!hasDiscriminator(bytes, CONFIG_DISCRIMINATOR)) return null;
  return {
    authority: new PublicKey(bytes.subarray(8, 40)).toBase58(),
    treasury: new PublicKey(bytes.subarray(40, 72)).toBase58(),
    defaultFeeBps: bytes.readUInt16LE(72),
    paused: bytes[74] === 1,
  };
}

/* ── Quote math (mirror of programs/sigma-dex/src/lib.rs::swap) ── */
//
// The on-chain swap runs the constant-product curve FEE-FREE and skims the
// whole fee in SOL: input on buys, output on sells. All math is bigint with
// floor division — identical to the program's checked u128 math for in-range
// inputs.

type Reserves = Pick<DexPoolSnapshot, "solReserves" | "tokenReserves" | "largeCap">;

/** Tokens out for a BUY of `solIn` lamports (gross, before slippage).
 *  Mirrors lib.rs BUY: fee_total = feeCut(sol_in); principal = sol_in -
 *  fee_total; out = token_res * principal / (sol_res + principal). */
export function quoteDexBuy(pool: Reserves, solIn: bigint): bigint {
  if (solIn <= 0n) return 0n;
  const feeTotal = feeCut(solIn, dexTotalBps(pool.largeCap));
  const principal = solIn - feeTotal;
  if (principal <= 0n) return 0n;
  const denom = pool.solReserves + principal;
  if (denom <= 0n) return 0n;
  const out = (pool.tokenReserves * principal) / denom;
  return out > 0n ? out : 0n;
}

/** SOL out for a SELL of `tokenIn` raw tokens, NET of fee (what the trader
 *  receives). Mirrors lib.rs SELL: out_gross = sol_res * token_in /
 *  (token_res + token_in); fee_total = feeCut(out_gross); net = out_gross -
 *  fee_total. */
export function quoteDexSell(pool: Reserves, tokenIn: bigint): bigint {
  if (tokenIn <= 0n) return 0n;
  const denom = pool.tokenReserves + tokenIn;
  if (denom <= 0n) return 0n;
  const outGross = (pool.solReserves * tokenIn) / denom;
  if (outGross <= 0n) return 0n;
  const feeTotal = feeCut(outGross, dexTotalBps(pool.largeCap));
  const net = outGross - feeTotal;
  return net > 0n ? net : 0n;
}

/** Raw tokens that must be sold to NET approximately `targetSolOut` lamports —
 *  the exact inverse of quoteDexSell, and the AMM twin of
 *  quoteSellTokensForSol in marketDecode.ts.
 *
 *  Quick Sell states its size in SOL while the chain takes tokens, so one of
 *  the two has to be converted. Inverting is closed-form here because the pool
 *  is constant-product and the fee is skimmed from the OUTPUT:
 *
 *    net   = gross - feeCut(gross)                ⇒ gross = ceil(net·10000/(10000-bps))
 *    gross = sol_res·t / (token_res + t)          ⇒ t     = ceil(token_res·gross / (sol_res - gross))
 *
 *  Both divisions round UP, so the sale errs toward returning slightly MORE
 *  than asked rather than landing under it.
 *
 *  Returns 0n when unsatisfiable — `gross >= solReserves` means the pool
 *  cannot pay that much at any size. Callers must read 0n as "impossible",
 *  never as "sell nothing". */
export function quoteDexSellTokensForSol(
  pool: Reserves,
  targetSolOut: bigint
): bigint {
  if (targetSolOut <= 0n) return 0n;
  if (pool.solReserves <= 0n || pool.tokenReserves <= 0n) return 0n;

  const bps = BigInt(dexTotalBps(pool.largeCap));
  const denomFee = BPS_DENOMINATOR - bps;
  if (denomFee <= 0n) return 0n;

  const gross = (targetSolOut * BPS_DENOMINATOR + denomFee - 1n) / denomFee;
  if (gross >= pool.solReserves) return 0n;

  const rem = pool.solReserves - gross;
  const tokensIn = (pool.tokenReserves * gross + rem - 1n) / rem;
  return tokensIn > 0n ? tokensIn : 0n;
}

export { BPS_DENOMINATOR };
