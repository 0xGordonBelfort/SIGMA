/**
 * The DEX's RESERVE-DERIVED fee tier, as the localnet suites reach it
 * (founder, 2026-11-15).
 *
 * `sigma_dex::swap` no longer prices a trade off the stored `Pool.large_cap`
 * flag. On every swap of a pool the launchpad seeded (`Pool.graduated`) that is
 * not a pair pool, it computes
 *
 *     market cap in lamports = mint supply × sol_reserves ÷ token_reserves
 *
 * from the PRE-TRADE stored reserves and the mint's live supply, by
 * cross-multiplication (`constants::is_large_cap`), and charges the LARGE
 * split (0.30%: creator 5 / Sigma 5 / LP 20) at or above
 * `LARGE_TIER_MARKET_CAP_LAMPORTS` and the STANDARD split (1.30%) below it.
 * The total is rounded UP (`constants::trade_fee_total`); the recipient legs
 * are floored and the LP leg is the remainder.
 *
 * So a suite that needs the LARGE tier can no longer call `set_pool_tier`
 * (it refuses: `TierIsReserveDerived`, 6034). It BUYS until the cap crosses.
 * On a pool seeded at graduation (≈85 SOL against 206.9M tokens, supply 1e9)
 * the line sits at ≈1,731 SOL of reserves, so the crossing costs ≈1,665 SOL
 * of buys — nothing on a local validator, whose faucet is unlimited.
 *
 * The one mirrored constant below is pinned to the program's by
 * scripts/verify-test-constants.ts (resolved by exact name). This file
 * declares no spec.
 */
import { Connection, PublicKey } from "@solana/web3.js";

const LARGE_TIER_MARKET_CAP_LAMPORTS = 170_455_000_000_000;
/** 170,455 SOL in lamports — `sigma_dex::constants::LARGE_TIER_MARKET_CAP_LAMPORTS`. */
export const LARGE_TIER_CAP = BigInt(LARGE_TIER_MARKET_CAP_LAMPORTS);

/** `constants::is_large_cap`, to the bit: cross-multiplied, `>=`, false on an empty side. */
export function isLargeCap(supply: bigint, solReserves: bigint, tokenReserves: bigint): boolean {
  if (solReserves === 0n || tokenReserves === 0n) return false;
  return supply * solReserves >= LARGE_TIER_CAP * tokenReserves;
}

/** `constants::trade_fee_total` on a Sigma-launched pool: ceil(leg × bps / 10_000). */
export const ceilBps = (leg: bigint, bps: bigint | number): bigint => (leg * BigInt(bps) + 9_999n) / 10_000n;
/** `bps_of`: floor(leg × bps / 10_000) — every recipient leg. */
export const floorBps = (leg: bigint, bps: bigint | number): bigint => (leg * BigInt(bps)) / 10_000n;

/** floor(sqrt(n)) for a bigint (Newton). */
export function isqrt(n: bigint): bigint {
  if (n < 2n) return n;
  let x = n;
  let y = (x + 1n) / 2n;
  while (y < x) {
    x = y;
    y = (x + n / x) / 2n;
  }
  return x;
}

/** The SOL reserves at which a pool with this `k = sol × token` sits on the
 *  line: the cap is `supply × sol² ÷ k`, so the line is at `sqrt(T × k ÷
 *  supply)`. A position estimate (k drifts up by the LP fee on every trade),
 *  used to SIZE a buy or a sell — every spec then reads the reserves back and
 *  asserts the side of the line with `isLargeCap`, which is exact. */
export function lineSolReserves(supply: bigint, solReserves: bigint, tokenReserves: bigint): bigint {
  return isqrt((LARGE_TIER_CAP * solReserves * tokenReserves) / supply) + 1n;
}

/** The `amount_in` of a STANDARD-tier buy that leaves the pool's SOL reserves
 *  at about `target`: the pool keeps `amount_in` less the 110 bps that leave
 *  it (creator leg 50 + Sigma 60; the LP's 20 stays). */
export function buyToReach(solReserves: bigint, target: bigint): bigint {
  if (target <= solReserves) return 0n;
  return ((target - solReserves) * 10_000n) / 9_890n;
}

/** The tokens to SELL so the pool's SOL reserves fall to about `target`
 *  (constant product; the fee's LP leg stays in the pool, so it lands a hair
 *  above `target` — size with margin). */
export function sellToReach(solReserves: bigint, tokenReserves: bigint, target: bigint): bigint {
  if (target >= solReserves) return 0n;
  return (solReserves * tokenReserves) / target - tokenReserves + 1n;
}

/** The mint's LIVE supply — bytes 36..44 of every SPL / Token-2022 mint. */
export async function mintSupply(connection: Connection, mint: PublicKey): Promise<bigint> {
  const info = await connection.getAccountInfo(mint, "confirmed");
  if (!info) throw new Error(`mint ${mint.toBase58()} not found`);
  return info.data.readBigUInt64LE(36);
}
