// dexPoolDecode — server-safe decode of the sigma-dex on-chain accounts
// (Pool / Config) + the constant-product SOL-skim quote math, mirroring
// programs/sigma-dex/src/{state.rs,math.rs,lib.rs}.
//
// Imported by BOTH the browser hook (useSigmaDex) and any Node smoke test —
// must never import React/Privy/browser-only. Layouts are the Anchor borsh
// wire format in the exact field order of state.rs.

import { PublicKey } from "@solana/web3.js";
import { accountDiscriminator } from "./programs";
import { BPS_DENOMINATOR, feeCutCeil, applySlippage } from "./marketDecode";

export { applySlippage };

/* ── Account discriminators (sha256("account:<Name>")[..8]) ──── */
// Computed via the shared helper rather than hardcoded so they can never
// drift. The DEX `Config` and the launchpad `Config` share a name, hence the
// same discriminator — disambiguation is by which program owns the account.
const POOL_DISCRIMINATOR = accountDiscriminator("Pool");
const CONFIG_DISCRIMINATOR = accountDiscriminator("Config");

/* ── Fee tiers (mirror programs/sigma-dex/src/constants.rs) ───── */

/** STANDARD-tier total (graduation up to the large-tier line): 1.30%.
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
/** LARGE-tier total (at or above LARGE_TIER_MARKET_CAP_LAMPORTS): 0.30%. */
export const DEX_LARGE_TOTAL_BPS = 30;

/** Total fee bps for a tier. `largeCap` is the COMPUTED tier (poolIsLargeCap
 *  below, from the pool's pre-trade reserves and the mint's live supply) —
 *  never the stored `Pool.large_cap` byte, which prices nothing any more, and
 *  never a USD market cap. */
export function dexTotalBps(largeCap: boolean): number {
  return largeCap ? DEX_LARGE_TOTAL_BPS : DEX_STANDARD_TOTAL_BPS;
}

/* ── The tier rule (mirror of sigma-dex `is_large_cap` + its use in swap) ── */

/** Market cap, in LAMPORTS, at or above which a Sigma-launched SOL pool is
 *  charged the LARGE split. 170,455 SOL.
 *
 *  It corresponds to roughly $15M at about $88/SOL at the time of writing
 *  (November 2026 — the same rate the Zero Capital unlock was tuned at) and is
 *  to be revisited when the Pyth integration lands. There is no dollar figure
 *  on chain: the program compares lamports, so this mirror does too. Mirror of
 *  programs/sigma-dex LARGE_TIER_MARKET_CAP_LAMPORTS; move both together. */
export const LARGE_TIER_MARKET_CAP_LAMPORTS = 170_455_000_000_000n;
/** That line in dollars at a SOL price, down to a whole million. Big Red's
 *  automatic fire never goes through on a large pool, so this is the highest
 *  market cap it can be set to. */
export const largeTierLineUsd = (solUsd: number) =>
  Math.floor(((Number(LARGE_TIER_MARKET_CAP_LAMPORTS) / 1e9) * solUsd) / 1e6) * 1e6;

/** Is a pool at or above the large-tier line?
 *
 *  market cap in SOL = supply × sol_reserves ÷ token_reserves, compared by
 *  CROSS-MULTIPLICATION so there is no division and no rounding rule to get
 *  wrong: `supply × sol_reserves >= threshold × token_reserves`. Equality is
 *  LARGE. An empty side is never large (the program refuses the swap anyway).
 *
 *  The inputs are the PRE-TRADE stored reserves and the mint's LIVE supply, so
 *  a burn lowers the cap. On chain both products fit u128 (each factor is a
 *  u64, and the threshold is < 2^48); a bigint cannot overflow at all, so for
 *  every u64 input this returns exactly what the program does.
 *
 *  This is the raw comparison only. Whether a pool may be large AT ALL is
 *  poolIsLargeCap's scope guard — call that, not this, with a pool in hand. */
export function isLargeCap(supply: bigint, solReserves: bigint, tokenReserves: bigint): boolean {
  if (solReserves <= 0n || tokenReserves <= 0n) return false;
  return supply * solReserves >= LARGE_TIER_MARKET_CAP_LAMPORTS * tokenReserves;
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
  /** INERT LEFTOVER. Written at pool creation and by the retired tier setter;
   *  the swap never read it and nothing may price with it. */
  feeBps: number;
  graduated: boolean;
  /** Token creator (SOL recipient of the creator fee); all-zero for
   *  permissionless pools (creator share folds to House). */
  creator: string;
  /** INERT LEFTOVER — the stored `Pool.large_cap` byte. It USED to pick the
   *  fee tier; the swap now computes the tier from its own pre-trade reserves
   *  and the mint's supply, and reads this byte for nothing. Decoded only so
   *  the layout stays checked. NEVER price, quote or label with it — use
   *  poolIsLargeCap / fetchDexPoolState's `largeTier`. */
  largeCap: boolean;
}

/** Scope guard + rule: the tier the chain charges this pool's NEXT swap.
 *
 *  Only a pool the launchpad seeded (`graduated`) whose reserves are SOL can
 *  be large. A quote/pair pool keeps its reserves in an SPL quote token, so no
 *  SOL cap exists for it and it is pinned to STANDARD; a pool Sigma did not
 *  launch never reaches the tier maths. `supply` null (the mint could not be
 *  read) is STANDARD — the higher fee, so a quote built on it under-promises
 *  rather than over-promises. */
export function poolIsLargeCap(
  pool: Pick<DexPoolSnapshot, "graduated" | "solReserves" | "tokenReserves">,
  supply: bigint | null,
  isQuotePool: boolean
): boolean {
  if (!pool.graduated || isQuotePool || supply === null) return false;
  return isLargeCap(supply, pool.solReserves, pool.tokenReserves);
}

/** A pool read together with the two facts its tier needs. `largeTier` is the
 *  computed tier — the only tier any caller should use. */
export interface DexPoolState {
  pool: DexPoolSnapshot;
  /** The token mint's live supply (raw units), or null when unreadable. */
  supply: bigint | null;
  /** True when ["pool_quote", mint] holds data — reserves are quote-token base
   *  units, not lamports. */
  isQuotePool: boolean;
  /** poolIsLargeCap(pool, supply, isQuotePool). */
  largeTier: boolean;
}

/** Assemble a DexPoolState from the three raw reads. */
export function dexPoolState(
  pool: DexPoolSnapshot,
  supply: bigint | null,
  isQuotePool: boolean
): DexPoolState {
  return { pool, supply, isQuotePool, largeTier: poolIsLargeCap(pool, supply, isQuotePool) };
}

/** `supply` from an SPL mint account: mint_authority COption[36] then a u64 at
 *  offset 36. The base layout is 82 bytes under both the legacy token program
 *  and Token-2022 (extensions follow it). Null on anything shorter. */
export function decodeMintSupply(data: Buffer | Uint8Array | null | undefined): bigint | null {
  if (!data || data.length < 82) return null;
  return toBuffer(data).readBigUInt64LE(36);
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
// whole fee in SOL: input on buys, output on sells. All math is bigint —
// identical to the program's checked u128 math for in-range inputs.
//
// ROUNDING. The TOTAL fee is rounded UP: ceil(amount × total_bps / 10_000),
// the direction the EVM pool already takes (evmTradeCore: "fee is ceil(gross ×
// SWAP_FEE_BPS / BPS)"). The legs under it are unchanged — creator, referral
// and Sigma floored, split cuts floored with dust to the dev — and the LP leg
// is `total − the rest`, so the extra lamport stays in the pool. A trader's
// output depends on the TOTAL only, which is why the quoters need nothing but
// dexFeeTotal. The curve output itself is floored.

/** What the quoters price: reserves plus the COMPUTED tier.
 *
 *  `largeCap` here is poolIsLargeCap's answer, not the pool account's stored
 *  byte. `graduated?: never` exists so a raw DexPoolSnapshot (which carries
 *  the inert byte under the same name) does not type-check as one of these —
 *  go through dexQuotePool. */
export interface DexQuotePool {
  solReserves: bigint;
  tokenReserves: bigint;
  largeCap: boolean;
  graduated?: never;
}

/** The quote input for a pool at the tier the chain will charge it. */
export function dexQuotePool(state: DexPoolState): DexQuotePool {
  return {
    solReserves: state.pool.solReserves,
    tokenReserves: state.pool.tokenReserves,
    largeCap: state.largeTier,
  };
}

/** The same reserves priced at STANDARD, whatever the tier is now. This is
 *  what a MIN-OUT is derived from: the tier is re-decided on chain from the
 *  reserves at execution, so a pool quoted LARGE can execute STANDARD if a
 *  trade lands first and takes it under the line. STANDARD is the higher fee,
 *  so its quote is the lower of the two and a floor built on it holds in
 *  both directions. */
export function dexFloorQuotePool(state: DexPoolState): DexQuotePool {
  return {
    solReserves: state.pool.solReserves,
    tokenReserves: state.pool.tokenReserves,
    largeCap: false,
  };
}

/** The total fee the DEX skims from `amount`: ceil(amount × bps / 10_000). */
export function dexFeeTotal(amount: bigint, bps: number): bigint {
  if (amount <= 0n) return 0n;
  return feeCutCeil(amount, bps);
}

/** Tokens out for a BUY of `solIn` lamports (gross, before slippage).
 *  Mirrors lib.rs BUY: fee_total = ceil(sol_in × bps); principal = sol_in -
 *  fee_total; out = token_res * principal / (sol_res + principal). */
export function quoteDexBuy(pool: DexQuotePool, solIn: bigint): bigint {
  if (solIn <= 0n) return 0n;
  const feeTotal = dexFeeTotal(solIn, dexTotalBps(pool.largeCap));
  const principal = solIn - feeTotal;
  if (principal <= 0n) return 0n;
  const denom = pool.solReserves + principal;
  if (denom <= 0n) return 0n;
  const out = (pool.tokenReserves * principal) / denom;
  return out > 0n ? out : 0n;
}

/** SOL out for a SELL of `tokenIn` raw tokens, NET of fee (what the trader
 *  receives). Mirrors lib.rs SELL: out_gross = sol_res * token_in /
 *  (token_res + token_in); fee_total = ceil(out_gross × bps); net = out_gross
 *  - fee_total. */
export function quoteDexSell(pool: DexQuotePool, tokenIn: bigint): bigint {
  if (tokenIn <= 0n) return 0n;
  const denom = pool.tokenReserves + tokenIn;
  if (denom <= 0n) return 0n;
  const outGross = (pool.solReserves * tokenIn) / denom;
  if (outGross <= 0n) return 0n;
  const feeTotal = dexFeeTotal(outGross, dexTotalBps(pool.largeCap));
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
 *    net   = gross - ceil(gross·bps/10000)        ⇒ gross = ceil(net·10000/(10000-bps))
 *            (= floor(gross·(10000-bps)/10000), so the same inverse holds
 *             with the fee rounded up as it did with the fee floored)
 *    gross = sol_res·t / (token_res + t)          ⇒ t     = ceil(token_res·gross / (sol_res - gross))
 *
 *  Both divisions round UP, so the sale errs toward returning slightly MORE
 *  than asked rather than landing under it.
 *
 *  Returns 0n when unsatisfiable — `gross >= solReserves` means the pool
 *  cannot pay that much at any size. Callers must read 0n as "impossible",
 *  never as "sell nothing". */
export function quoteDexSellTokensForSol(
  pool: DexQuotePool,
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
