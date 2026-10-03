// The marketing allocation on Robinhood Chain — DEFERRED (spec §3).
//
// SERVER-ONLY, and deliberately inert. The v1 twin (`SigmaMarketingAllocation`,
// founder-funded with vesting) was deleted rather than left as a stale copy
// of a design the founder replaced: the v2 allocation is minted by the
// launchpad at creation and taxed through a Token-2022 transfer hook, and
// neither has an EVM shape yet. Until it does, no contract address is read
// from the environment, no ABI exists here, and every surface that would have
// asked this module for a Robinhood allocation gets the same honest answer —
// "there is none" — instead of a read against an address that may hold
// anything.
//
// Why keep the module at all: the poll and the campaigns route are written
// per chain (`solana` | `robinhood`), and the proof route already knows the
// EVM leaf layout. Keeping this seam lets the deferred twin land as a
// rewrite of ONE file behind the same names, rather than a second wave of
// edits through the poll. Nothing here can succeed, and the poll reports a
// robinhood campaign as `EVM_DEFERRED`, never as "not funded".
//
// The route that used to register Robinhood campaigns
// (/api/launchpad/evm/record) refuses `marketingAllocationBps > 0` with
// MARKETING_SOLANA_ONLY, so no new row should reach this module; an old one
// would only ever be skipped.

import "server-only";

/** Always false: no contract is deployed or configured for the deferred twin. */
export function isEvmMarketingConfigured(): boolean {
  return false;
}

export function isEvmPublisherConfigured(): boolean {
  return false;
}

/** No authority exists for a contract that does not. */
export function authorityAddress(): string | null {
  return null;
}

/** The chain-neutral shape the poll would read; kept so the seam is typed. */
export interface EvmAllocationRead {
  address: string;
  allocation: {
    founder: string;
    allocationBps: number;
    launchAt: bigint;
    claimEnd: bigint;
    taxEnd: bigint;
    thresholdMet: boolean;
    participantCount: number;
    snapshotRoot: string;
    snapshotVersion: number;
    swept: boolean;
  };
}

/** No contract → no allocation, for every token. Never throws: there is no
 *  RPC to fail, and "deferred" is a fact about the product, not an outage. */
export async function readAllocation(_token: string): Promise<EvmAllocationRead | null> {
  return null;
}

/** Nothing to publish to; the poll logs the skip. */
export async function publishSnapshot(_a: {
  token: string;
  root: Uint8Array;
  totalPoints: bigint;
  participantCount: number;
}): Promise<string | null> {
  return null;
}

/** Nothing could have been published, so nothing can be reconciled. */
export async function findSnapshotPublishedTx(_token: string): Promise<string | null> {
  return null;
}
