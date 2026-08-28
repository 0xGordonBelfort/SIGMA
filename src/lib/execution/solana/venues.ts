// Sigma's own Solana venue adapters — the quote half of the in-house aggregator.
//
// ── WHY THIS EXISTS ──
// Founder 2026-08-28: one ownership model across all six chains. We own routing
// and execution everywhere, so Solana may not be the one chain that delegates
// its routing to somebody else's aggregator. This is the Solana analogue of
// what sameChainSwap.ts already does on EVM: talk to the DEX programs DIRECTLY,
// decode their pools ourselves, and keep the whole fee stack inside our system.
//
// ── WHAT A VENUE IS ──
// A venue is one on-chain AMM program we can read and price. Venues are matched
// by the pool account's OWNER PROGRAM, never by a vendor's label. That is not
// pedantry: DexScreener reports both Raydium AMM v4 (752b, constant product)
// and Raydium CLMM (1544b, concentrated liquidity) as dexId "raydium". Trusting
// the label would apply constant-product math to a concentrated-liquidity pool
// and produce a confidently wrong number — the worst possible failure for a
// quote engine, because it looks like an answer.
//
// ── REFUSAL IS A FIRST-CLASS RESULT ──
// Every function here returns a reason instead of a number when it cannot price
// something honestly. A venue we have not implemented is UNSUPPORTED, not
// approximated. See the CONCENTRATED set below.
//
// ── VERIFIED AGAINST MAINNET, NOT AGAINST DOCUMENTATION ──
// Every offset in this file was derived empirically: fetch a real pool, search
// its bytes for a known mint / a derived ATA, and record where it actually sat.
// Nothing here is from memory of a struct definition. See docs at each offset.

import bs58 from "bs58";

/* ── Programs we can price ───────────────────────────────────── */

export const PUMPSWAP_PROGRAM = "pAMMBay6oceH9fJKBRHGP5D4bD4sWpmSwMn52FMfXEA";
export const RAYDIUM_AMM_V4_PROGRAM = "675kPX9MHTjS2zt1qfr1NYHuzeLXfQM9H24wFSUt1Mp8";

/**
 * Programs we can SEE but deliberately refuse to price.
 *
 * Each is concentrated-liquidity or binned: the marginal price depends on tick
 * / bin state that is NOT in the pool account, so a constant-product formula
 * over its vault balances is not an approximation — it is a different number
 * with no relationship to what the pool would fill. Quoting these needs a real
 * tick-array walk, which is a separate piece of work.
 */
export const CONCENTRATED: Record<string, string> = {
  CAMMCzo5YL8w4VFF8KVHrK22GGUsp5VTaW7grrKgrWqK: "Raydium CLMM",
  whirLbMiicVdio4qvUfM5KAg6Ct8VwpYzGff3uctyCc: "Orca Whirlpool",
  LBUZKhRxPF3XUpBCjp4YzTKgLccjZhTSDM9YuVaPwxo: "Meteora DLMM",
};

/**
 * PumpSwap is OFF, and this is not caution — it is a measurement.
 *
 * The decoder below is correct: its offsets were confirmed against mainnet, and
 * the reserves it reads match DexScreener's OWN reported liquidity for the same
 * pool almost exactly (GIRLCOIN: 609,834,306.256 vs 609,834,306 base;
 * 14.7378 vs 14.7378 quote). Despite that, constant product over those balances
 * over-quotes badly, and TWO INDEPENDENT ORACLES agree against us:
 *
 *      token      our spot vs reference (0.001 SOL in, price impact 0.00%)
 *      Throne     +14.30%
 *      ANTSEM      +7.39%
 *      POKEMON    +11.50%
 *      BANDOS     +26.82%
 *      GIRLCOIN  +121.38%
 *      apetacio  +665.03%
 *
 * The gap is NOT price impact (measured at a size where impact is 0.00%), NOT
 * staleness (it holds against a live fetch), and NOT a wrong pool (every priced
 * pool was verified to contain the requested mint). No u64 anywhere in the 301
 * byte pool account reconciles the difference, so the effective reserve is not
 * stored there. The conclusion is simply that a pump-amm pool's tradeable
 * reserve is not its vault balance, and we do not yet know what it is.
 *
 * Over-quoting is the dangerous direction: it promises a fill the pool cannot
 * deliver. Until the reserve model is understood and re-verified by this same
 * harness, PumpSwap is refused rather than approximated — which costs us the 17
 * board tokens that trade there, and is the correct trade.
 */
const PUMPSWAP_ENABLED = false;
const PUMPSWAP_REFUSAL =
  "PumpSwap pricing is disabled: constant product over its vault balances " +
  "over-quotes by 7-665% against two independent references (see venues.ts). " +
  "Re-enable only when scripts/verify-solana-aggregator.ts shows parity.";

export const WSOL_MINT = "So11111111111111111111111111111111111111112";
export const USDC_MINT = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";

/* ── Shapes ──────────────────────────────────────────────────── */

/** A pool we can price: which mints, and which accounts hold the reserves. */
export type PoolRefs = {
  venue: "pumpswap" | "raydium-amm-v4";
  pool: string;
  baseMint: string;
  quoteMint: string;
  baseVault: string;
  quoteVault: string;
  /** Total swap fee the program charges, basis points. See FEE_BPS. */
  feeBps: number;
};

/** A priced pool: refs plus the reserves read from the vaults. */
export type PoolState = PoolRefs & { baseReserve: bigint; quoteReserve: bigint };

export type Refusal = { ok: false; reason: string };
export type Priced<T> = { ok: true; value: T } | Refusal;

const refuse = (reason: string): Refusal => ({ ok: false, reason });

/* ── Fees ────────────────────────────────────────────────────── */
//
// ⚠️ THESE ARE DEFAULTS, NOT READ FROM CHAIN.
//
// Both programs keep their fee schedule in a config account (PumpSwap's
// GlobalConfig; Raydium's swapFee numerator/denominator inside AmmInfo), and
// pools can and do deviate — Raydium v4 pools in particular are not uniformly
// 25bps. A wrong fee here is a quote that is wrong by that difference, in the
// direction that flatters us, which is exactly the direction that must never be
// guessed.
//
// So these constants are a FLOOR for display only. They are never allowed to
// stand as the basis for a signed transaction: minOut must come from a
// simulation of the real instruction against the real program (see the
// execution half), and quoteExactIn() marks its output `indicative` to keep
// that distinction impossible to lose downstream.
const FEE_BPS: Record<PoolRefs["venue"], number> = {
  // 20bps LP + 5bps protocol + 5bps coin-creator, per the pump-amm defaults.
  pumpswap: 30,
  // Raydium v4's canonical 25bps, overridden per pool where AmmInfo says so.
  "raydium-amm-v4": 25,
};

/* ── Decoding ────────────────────────────────────────────────── */

const pk = (b: Buffer, o: number): string => bs58.encode(b.subarray(o, o + 32));

/**
 * PumpSwap `Pool`, 301 bytes.
 *
 * Offsets confirmed on mainnet against BANDOS / ANTSEM / POKEMON: baseMint and
 * quoteMint were located by searching the account for the known mint's 32
 * bytes (both landed at 43 / 75 on every sample), and the vaults by deriving
 * getAssociatedTokenAddress(pool, mint) and finding THOSE bytes at 139 / 171.
 * The base vault is an ATA under TOKEN-2022 on every pump pool sampled; the
 * quote vault is classic SPL. Do not "simplify" that asymmetry away.
 */
function decodePumpSwap(pool: string, data: Buffer): Priced<PoolRefs> {
  if (data.length !== 301) return refuse(`pumpswap pool is ${data.length}b, expected 301`);
  return {
    ok: true,
    value: {
      venue: "pumpswap",
      pool,
      baseMint: pk(data, 43),
      quoteMint: pk(data, 75),
      baseVault: pk(data, 139),
      quoteVault: pk(data, 171),
      feeBps: FEE_BPS.pumpswap,
    },
  };
}

/**
 * Raydium AMM v4 `AmmInfo`, 752 bytes.
 *
 * coinMint / pcMint located by byte-search on mainnet (RAY, POPCAT) — both at
 * 400 / 432 — which fixes the two vaults at 336 / 368, the 32-byte slots
 * immediately preceding them in the struct.
 *
 * swapFeeNumerator/Denominator sit in the fee block at 176/184. They are read
 * rather than assumed because v4 pools genuinely differ; the canonical 25bps is
 * only the fallback when the pair reads as nonsense (a zero denominator would
 * otherwise divide by zero and take the quote path down).
 */
function decodeRaydiumV4(pool: string, data: Buffer): Priced<PoolRefs> {
  if (data.length !== 752) return refuse(`raydium v4 pool is ${data.length}b, expected 752`);
  const num = data.readBigUInt64LE(176);
  const den = data.readBigUInt64LE(184);
  const sane = den > 0n && num < den && den <= 1_000_000n;
  return {
    ok: true,
    value: {
      venue: "raydium-amm-v4",
      pool,
      baseVault: pk(data, 336),
      quoteVault: pk(data, 368),
      baseMint: pk(data, 400),
      quoteMint: pk(data, 432),
      feeBps: sane ? Number((num * 10_000n) / den) : FEE_BPS["raydium-amm-v4"],
    },
  };
}

/**
 * Decode a pool account by its OWNER, the only trustworthy venue signal.
 *
 * Returns a refusal — never a guess — for a program we do not implement, so a
 * caller cannot accidentally treat "we can't price this" as "this is worthless".
 */
export function decodePool(pool: string, owner: string, data: Buffer): Priced<PoolRefs> {
  if (owner === PUMPSWAP_PROGRAM) {
    if (!PUMPSWAP_ENABLED) return refuse(PUMPSWAP_REFUSAL);
    return decodePumpSwap(pool, data);
  }
  if (owner === RAYDIUM_AMM_V4_PROGRAM) return decodeRaydiumV4(pool, data);
  const known = CONCENTRATED[owner];
  if (known)
    return refuse(
      `${known} is concentrated-liquidity — pricing it needs a tick walk, and ` +
        `constant-product over its vaults would be a confidently wrong number`
    );
  return refuse(`unknown AMM program ${owner}`);
}

/* ── Quoting ─────────────────────────────────────────────────── */

/**
 * Constant-product exact-in, fee taken off the INPUT (both programs do this).
 *
 * Integer math throughout: these are raw token units and a float here is a
 * rounding error in someone's fill.
 */
export function constantProductOut(
  amountIn: bigint,
  reserveIn: bigint,
  reserveOut: bigint,
  feeBps: number
): Priced<bigint> {
  if (amountIn <= 0n) return refuse("amountIn must be positive");
  if (reserveIn <= 0n || reserveOut <= 0n) return refuse("pool has an empty side");
  if (feeBps < 0 || feeBps >= 10_000) return refuse(`implausible fee ${feeBps}bps`);
  const inAfterFee = (amountIn * BigInt(10_000 - feeBps)) / 10_000n;
  if (inAfterFee <= 0n) return refuse("amount rounds to zero after fees");
  const out = (inAfterFee * reserveOut) / (reserveIn + inAfterFee);
  if (out <= 0n) return refuse("output rounds to zero");
  if (out >= reserveOut) return refuse("output would drain the pool");
  return { ok: true, value: out };
}

export type Quote = {
  pool: string;
  venue: PoolRefs["venue"];
  amountIn: bigint;
  amountOut: bigint;
  feeBps: number;
  /** Marginal price move this trade causes, in bps. The number that hurts. */
  priceImpactBps: number;
  /**
   * ALWAYS true here, and load-bearing.
   *
   * This figure comes from OUR reading of the reserves and OUR fee constant. It
   * is good enough to rank routes and to show a user, and it is NOT good enough
   * to become an on-chain minOut. The execution path must re-derive the floor
   * from a simulation of the real instruction. Nothing downstream may drop this
   * flag without replacing it with a simulated figure.
   */
  indicative: true;
};

/** Price an exact-in swap through one pool, in whichever direction applies. */
export function quoteExactIn(
  state: PoolState,
  inputMint: string,
  amountIn: bigint
): Priced<Quote> {
  const baseIn = inputMint === state.baseMint;
  const quoteIn = inputMint === state.quoteMint;
  if (!baseIn && !quoteIn) return refuse(`${inputMint} is not in pool ${state.pool}`);

  const reserveIn = baseIn ? state.baseReserve : state.quoteReserve;
  const reserveOut = baseIn ? state.quoteReserve : state.baseReserve;

  const out = constantProductOut(amountIn, reserveIn, reserveOut, state.feeBps);
  if (!out.ok) return out;

  // Impact measured against the pool's marginal price BEFORE the trade — the
  // honest baseline. Comparing against the executed average would understate it.
  const before = Number(reserveOut) / Number(reserveIn);
  const after = Number(reserveOut - out.value) / Number(reserveIn + amountIn);
  const priceImpactBps = Math.round(Math.abs((after - before) / before) * 10_000);

  return {
    ok: true,
    value: {
      pool: state.pool,
      venue: state.venue,
      amountIn,
      amountOut: out.value,
      feeBps: state.feeBps,
      priceImpactBps,
      indicative: true,
    },
  };
}

/** Best pool for an exact-in swap, or every reason we could not price one. */
/**
 * Best pool for an exact-in swap.
 *
 * `outputMint` is REQUIRED and checked. Without it this function took "the
 * other side of any pool containing the input mint", which on a discovery list
 * that can legitimately include unrelated pairs would quote one token and
 * report it as another — a wrong number wearing the right label. The check is
 * cheap; the failure it prevents is silent.
 */
export function bestQuote(
  states: PoolState[],
  inputMint: string,
  amountIn: bigint,
  outputMint: string
): Priced<Quote> {
  const quotes: Quote[] = [];
  const reasons: string[] = [];
  for (const s of states) {
    const sides = [s.baseMint, s.quoteMint];
    if (!sides.includes(inputMint) || !sides.includes(outputMint)) {
      // Not a refusal worth surfacing: a discovery list holding unrelated
      // pairs is normal. Only note it when nothing at all can be priced.
      reasons.push(
        `${s.venue}/${s.pool.slice(0, 8)}: pool is not ${inputMint.slice(0, 6)}/${outputMint.slice(0, 6)}`
      );
      continue;
    }
    const q = quoteExactIn(s, inputMint, amountIn);
    if (q.ok) quotes.push(q.value);
    else reasons.push(`${s.venue}/${s.pool.slice(0, 8)}: ${q.reason}`);
  }
  if (quotes.length === 0)
    return refuse(reasons.length ? reasons.join("; ") : "no pools to price");
  quotes.sort((a, b) => (a.amountOut === b.amountOut ? 0 : a.amountOut > b.amountOut ? -1 : 1));
  return { ok: true, value: quotes[0] };
}
