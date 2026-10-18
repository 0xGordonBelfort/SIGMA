// Founder-curated — the founder's own publish of its slices (founder,
// 2026-10-17: "you assign specific wallets slices of the percentage directly,
// no farming, no points, no threshold"; docs/pre-launch-marketing-2026-10-17.md
// §3.3 "Curated encoding").
//
// ISOMORPHIC. The composer (right after the create) and the dashboard's
// "Publish slices" both go through `planCuratedPublish`, so a slice set is
// refused by the same rule wherever it is signed, BEFORE the wallet prompt:
//
//   • the allocation exists, is curated, is not settled, and its window is
//     open (publish_curated_snapshot refuses from claim_end);
//   • the signer is `allocation.founder` (the program's has_one);
//   • the slices pass launchSplit's `curatedSlicesRefusal` (≥ 1, whole bps of
//     supply, no wallet twice, never the founder's own, Σ ≤ the allocation);
//   • NOTHING ALREADY CLAIMED IS UNDERCUT. A claim pays `entitlement − claimed`
//     and there is no clawback, so a slice cut below what its wallet already
//     took pays nothing more and strands the difference, and a slice given to
//     someone else after its wallet claimed can make the last claims
//     insolvent. So: no slice below its wallet's claimed bps
//     (SLICE_BELOW_CLAIMED), and Σ over every wallet that holds a slice OR has
//     claimed of max(slice, claimed) ≤ the allocation (SLICES_EXCEED) —
//     claimed amounts are sunk;
//   • at most MAX_SNAPSHOT_LEAVES slices (the claim's packet limit);
//   • THE CLAIMS AND THE ALLOCATION AGREE: Σ claimed over every claim read ==
//     the allocation's total_claimed (CLAIMS_INCONSISTENT otherwise — a claim
//     landed between the two reads, or the claims node is behind). The plan
//     then carries that total_claimed as `expectedTotalClaimed`, and the
//     publish sends it: publish_curated_snapshot refuses
//     (MarketingCuratedClaimsMoved, 6102) when a claim landed after the read,
//     so the rule above can never be planned against claims the chain has
//     moved past (review fix, 2026-10-17). The equality matters in BOTH
//     directions — a lagging claims scan under a fresh allocation read would
//     otherwise pass the CAS with a claim the plan never saw.
//
// The tree is built HERE, from the slices the founder is looking at
// (snapshotTree.ts, Web Crypto) — the root the founder signs is never a
// server's.

import { PublicKey, type Connection } from "@solana/web3.js";
import { curatedSlicesRefusal, type MarketingSlice } from "@/lib/solana/launchSplit";
import {
  MARKETING_CLAIM_ACCOUNT_SIZE,
  SIGMA_PROGRAM_ID,
  decodeMarketingClaimAccount,
  deriveMarketingAllocation,
} from "@/lib/solana/programs";
import { MAX_SNAPSHOT_LEAVES } from "@/lib/marketing/constants";
import { buildSnapshotTree } from "@/lib/marketing/snapshotTree";

/** The allocation fields the plan reads — structurally either decoder's shape. */
export interface CuratedAllocationView {
  founder: string;
  allocationBps: number;
  reserved: bigint;
  curated: boolean;
  settled: boolean;
  claimEnd: bigint;
  /** total_claimed as read in the SAME pass as `claimed` — the publish's
   *  compare-and-swap figure. */
  totalClaimed: bigint;
}

export type CuratedPublishRefusalCode =
  | "NOT_CURATED"
  | "NOT_FOUNDER"
  | "SETTLED"
  | "WINDOW_CLOSED"
  | "MARKETING_SLICES"
  | "SLICE_BELOW_CLAIMED"
  | "SLICES_EXCEED"
  | "TOO_MANY_SLICES"
  | "CLAIMS_INCONSISTENT";

export type CuratedPublishPlan =
  | {
      ok: true;
      root: Uint8Array;
      participantCount: number;
      depth: number;
      totalBps: number;
      /** The allocation's total_claimed the plan was checked against — send
       *  it as publish_curated_snapshot's `expected_total_claimed`. */
      expectedTotalClaimed: bigint;
    }
  | { ok: false; code: CuratedPublishRefusalCode; message: string };

/** The message for a publish refused on chain because a claim landed after
 *  the plan's read (MarketingCuratedClaimsMoved, 6102) — the same sentence
 *  describeTxError's 6102 row carries. */
export const CURATED_CLAIMS_MOVED_MESSAGE = "A claim landed while you were publishing — review the slices and publish again.";

/** Σ of the claimed amounts — what the allocation's total_claimed must equal
 *  when both were read in one pass (every claim adds the same delta to its
 *  own row and to the allocation; nothing subtracts). */
export function sumClaimed(claimed: ReadonlyMap<string, bigint>): bigint {
  let n = 0n;
  for (const v of claimed.values()) n += v;
  return n;
}

/** Base units a wallet has claimed, as whole bps of SUPPLY, rounded UP — the
 *  slice it can never go below. One bp of supply is reserved / allocation_bps
 *  base units (reserved = TOTAL_SUPPLY × bps / 10_000), so this is
 *  ceil(claimed × allocation_bps / reserved). */
export function claimedSliceBps(claimed: bigint, allocationBps: number, reserved: bigint): number {
  if (claimed <= 0n || reserved <= 0n) return 0;
  const num = claimed * BigInt(allocationBps);
  return Number((num + reserved - 1n) / reserved);
}

/** The plan, or the first refusal. `claimed` maps base58 wallet → base units
 *  already paid (every claimant of this allocation, sliced or not). */
export async function planCuratedPublish(a: {
  allocation: CuratedAllocationView;
  signer: string;
  slices: readonly MarketingSlice[];
  claimed: ReadonlyMap<string, bigint>;
  nowSec?: number;
}): Promise<CuratedPublishPlan> {
  const al = a.allocation;
  const no = (code: CuratedPublishRefusalCode, message: string): CuratedPublishPlan => ({ ok: false, code, message });
  if (!al.curated) return no("NOT_CURATED", "This allocation is not founder-curated — its snapshot comes from the leaderboard.");
  if (a.signer !== al.founder) return no("NOT_FOUNDER", "Only the launch's founder can publish its slices — connect the founder's wallet.");
  if (al.settled) return no("SETTLED", "This allocation has been settled — its remainder was burned.");
  const now = BigInt(a.nowSec ?? Math.floor(Date.now() / 1000));
  if (now >= al.claimEnd) return no("WINDOW_CLOSED", "The window has closed: slices can no longer be published.");
  const shape = curatedSlicesRefusal("solana", al.allocationBps, a.slices, al.founder);
  if (shape) return no("MARKETING_SLICES", shape);
  // The claims the rule below reads must be the claims total_claimed counts —
  // otherwise the compare-and-swap would vouch for a plan built without one.
  if (sumClaimed(a.claimed) !== al.totalClaimed) {
    return no(
      "CLAIMS_INCONSISTENT",
      "Claims are still landing on this allocation (what was read doesn't add up yet), so the slices were not published — try again in a moment."
    );
  }
  if (a.slices.length > MAX_SNAPSHOT_LEAVES) {
    return no("TOO_MANY_SLICES", `At most ${MAX_SNAPSHOT_LEAVES.toLocaleString("en-US")} wallets can hold a slice — a larger tree could not be claimed.`);
  }
  const sliceOf = new Map(a.slices.map((s) => [s.wallet.trim(), s.points]));
  let sunk = 0;
  const wallets = new Set<string>([...sliceOf.keys(), ...a.claimed.keys()]);
  for (const w of wallets) {
    const floor = claimedSliceBps(a.claimed.get(w) ?? 0n, al.allocationBps, al.reserved);
    const slice = sliceOf.get(w);
    if (slice !== undefined && slice < floor) {
      return no(
        "SLICE_BELOW_CLAIMED",
        `${w.slice(0, 4)}…${w.slice(-4)} has already claimed ${(floor / 100).toFixed(2)}% of supply — its slice cannot go below that.`
      );
    }
    sunk += Math.max(slice ?? 0, floor);
  }
  if (sunk > al.allocationBps) {
    return no(
      "SLICES_EXCEED",
      `With what is already claimed (claims are never taken back), these slices need ${(sunk / 100).toFixed(2)}% of supply — more than the ${(al.allocationBps / 100).toFixed(0)}% allocation.`
    );
  }
  const tree = await buildSnapshotTree(a.slices.map((s) => ({ wallet: s.wallet.trim(), points: BigInt(s.points) })));
  const totalBps = a.slices.reduce((n, s) => n + s.points, 0);
  return { ok: true, root: tree.root, participantCount: a.slices.length, depth: tree.depth, totalBps, expectedTotalClaimed: al.totalClaimed };
}

/** Every MarketingClaim of `mint`'s allocation → wallet → claimed base units.
 *  One getProgramAccounts (dataSize 81, the allocation at offset 8). Throws on
 *  an RPC failure — "could not read the claims" must not read as "none".
 *  For a publish, read the allocation FIRST and then this, and plan only when
 *  `sumClaimed` of the result equals that read's total_claimed (the plan
 *  refuses otherwise): the pair is then one consistent pass, and the publish's
 *  compare-and-swap covers everything after it. */
export async function readAllocationClaims(connection: Connection, mint: PublicKey): Promise<Map<string, bigint>> {
  const [allocation] = deriveMarketingAllocation(mint);
  const rows = await connection.getProgramAccounts(SIGMA_PROGRAM_ID, {
    commitment: "confirmed",
    filters: [{ dataSize: MARKETING_CLAIM_ACCOUNT_SIZE }, { memcmp: { offset: 8, bytes: allocation.toBase58() } }],
  });
  const out = new Map<string, bigint>();
  for (const r of rows) {
    const c = decodeMarketingClaimAccount(r.account.data);
    if (c && c.allocation === allocation.toBase58() && c.claimed > 0n) out.set(c.claimant, c.claimed);
  }
  return out;
}

/** Founder-curated: why the after-create publish must NOT run, or null when it
 *  may. It may only when the metadata route saved the composer's slices
 *  whole — `registered: true` and no reason (review fix, 2026-10-17). The
 *  argument is launchPipeline's MarketingRegistration (the metadata route's
 *  `marketing` verdict); verify-marketing pins every verdict. */
export function curatedPublishSkip(
  registration: { registered: boolean; reason?: string } | null
): { error: string; code: string } | null {
  if (registration && registration.registered === true && !registration.reason) return null;
  if (registration && registration.registered === true) {
    // Registered, but not every slice was saved (FOUNDER_CANNOT_PARTICIPATE,
    // or any reason the route adds later): the dashboard holds the kept set.
    return {
      code: "CURATED_SLICES_NOT_ALL_SAVED",
      error: `Sigma didn't save every slice you entered (${registration.reason}), so none were signed here — publish the slices shown on your dashboard.`,
    };
  }
  if (registration && registration.registered === false) {
    // No campaign: there are no slice rows to serve proofs from, so a publish
    // would pay wallets nobody could claim for through Sigma.
    return {
      code: "CURATED_NOT_REGISTERED",
      error: `Sigma didn't register this coin's campaign${registration.reason ? ` (${registration.reason})` : ""}, so your slices were not signed — without the campaign no recipient could get a claim proof.`,
    };
  }
  // Unknown: the metadata write never returned a verdict.
  return {
    code: "CURATED_REGISTRATION_UNKNOWN",
    error: "Sigma couldn't confirm your slices were saved, so none were signed here — publish the slices shown on your dashboard.",
  };
}
