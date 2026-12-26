// How much of a launch's trades is one wallet's own. Pure: no React, no fetch,
// no database. rewards.check.ts runs every rule here.
//
// The rates are fees.ts's, divided by the launch's own split with the rule the
// programs apply (splitCutsForTier). None is typed here.

import { bondingTierFor, legacySplitFor, splitCutsForTier, type FeeChain } from "../launchpad/fees";

/** What the split needs to know of a launch. */
export interface ShareLaunch {
  chain: FeeChain;
  /** Null on a launch from before the split: the whole leg is the creator's,
   *  less the partner's slice where one was named. */
  teamBps: number | null;
  devBps: number | null;
  holdersBps: number | null;
  hasTeamWallet: boolean;
  /** Big Red is on: the creator's share goes to its pot, not to them. */
  bigRed: boolean;
}

/** The two shares a person can be paid, in bps of a trade. */
export function sharesOf(l: ShareLaunch): { dev: number; team: number } {
  const tier = bondingTierFor(l.chain);
  const locked = l.teamBps !== null && l.devBps !== null && l.holdersBps !== null;
  const cuts = splitCutsForTier(
    tier,
    locked ? { teamBps: l.teamBps as number, devBps: l.devBps as number, holdersBps: l.holdersBps as number } : legacySplitFor(l.chain)
  );
  const slice = !locked && l.hasTeamWallet ? tier.split.referral : 0;
  return { dev: l.bigRed ? 0 : cuts.dev - slice, team: cuts.team + slice };
}

/** What a share of `bps` made from a day's trades on a Solana launch's curve.
 *  A buy is saved with its fee in it; a sell is saved as what the seller got,
 *  so its fee is worked back out. */
export function curveShare(bps: number, side: "BUY" | "SELL", lamports: number): number {
  const fee = bondingTierFor("solana").totalBps;
  return (lamports * bps) / (side === "BUY" ? 10_000 : 10_000 - fee);
}

/** The same from the fees a Robinhood launch's trades paid. */
export function feeShare(bps: number, chain: FeeChain, feePaid: number): number {
  return (feePaid * bps) / bondingTierFor(chain).totalBps;
}
