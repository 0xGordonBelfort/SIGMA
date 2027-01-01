// What a person is paid out of a coin's pre-launch pool.
//
// ISOMORPHIC, and the ONE place the figure is worked out: the phone's board,
// the desktop's board and the claim all ask here, so none of them can state an
// amount another would not. The program is the authority
// (programs/sigma-launchpad/src/marketing/math.rs, `entitlement`): whole
// numbers, both divisions rounded down, and where it refuses, the answer here
// is null. share.check.ts holds this file to that file's own tests.

import { BPS_DENOMINATOR, SCORE_SCALE } from "@/lib/marketing/constants";

/** Six decimals, like every coin launched with us on Solana. */
const COIN_UNIT = 1_000_000n;
/** The launch supply: a billion coins (the program's TOTAL_SUPPLY). */
const TOTAL_SUPPLY = 1_000_000_000n * COIN_UNIT;

/** A coin's pool in its smallest units: so much of the launch supply, minted
 *  beside it (the program's `reserved_for`). */
export function reservedFor(allocationBps: number): bigint {
  return (TOTAL_SUPPLY * BigInt(allocationBps)) / BigInt(BPS_DENOMINATOR);
}

/** points ÷ all points × the pool, and never more than `capBps` of the pool.
 *  Null where the program pays nobody: no points at all, or more points than
 *  there are. */
export function entitlementOf(reserved: bigint, points: bigint, totalPoints: bigint, capBps: number): bigint | null {
  if (totalPoints <= 0n || points > totalPoints) return null;
  const share = (reserved * points) / totalPoints;
  const cap = (reserved * BigInt(capBps)) / BigInt(BPS_DENOMINATOR);
  return share < cap ? share : cap;
}

/** What every wallet would be paid if nobody posted again. `held` is the
 *  largest total the chain has been given: it never goes down there
 *  (poll.ts buildSnapshot), so a share is never measured by less. */
export function poolShares(
  leaves: readonly { wallet: string; points: bigint }[],
  pool: { reserved: bigint; capBps: number; held: bigint }
): { totalPoints: bigint; byWallet: Map<string, bigint> } {
  const sum = leaves.reduce((all, leaf) => all + leaf.points, 0n);
  const totalPoints = sum > pool.held ? sum : pool.held;
  const byWallet = new Map<string, bigint>();
  for (const leaf of leaves) {
    const share = entitlementOf(pool.reserved, leaf.points, totalPoints, pool.capBps);
    if (share !== null) byWallet.set(leaf.wallet, share);
  }
  return { totalPoints, byWallet };
}

/** Smallest units as whole coins, for showing. */
export function coinsOf(units: bigint): number {
  return Number(units) / Number(COIN_UNIT);
}

/** The chain's whole-number points as the boards show them. */
export function pointsOf(millipoints: bigint): number {
  return Number(millipoints) / SCORE_SCALE;
}

/** How much of the pool a share is, in percent. */
export function percentOfPool(share: bigint, reserved: bigint): number {
  return reserved <= 0n ? 0 : Number((share * 1_000_000n) / reserved) / 10_000;
}
