// Token-contract registry — what token-lane contracts exist, where, and
// whether they are actually deployed.
//
// ⚠️ THE POINT OF THIS FILE IS THE `deployed` FLAG.
//   A registry that lists an address implies the address is live. Several
//   things in this repo have a `declare_id!` and no deployment, and the gap
//   between those two is exactly where a surface starts advertising something
//   that cannot happen. Every entry therefore carries its deploy state
//   explicitly, and a consumer that renders an entry MUST branch on it.
//
// ── WHY THE NFT WORK DOES NOT LIVE HERE ──
//   Big Red is a TOKEN buyback contract with a market-cap trigger. It is not
//   an NFT and shares nothing with the mint adapters in src/lib/mint/ — no
//   collection, no tokenId, no catalog row. Keeping them in separate lanes is
//   deliberate: conflating them is how a buyback ends up in an NFT catalog.

import type { SigmaChain } from "@/lib/wallets/chains";

export type TokenContractKind = "BUYBACK" | "LAUNCHPAD" | "DEX";

export type TokenContract = {
  key: string;
  label: string;
  kind: TokenContractKind;
  chain: SigmaChain;
  /** From `declare_id!` / the deploy keypair. Present even when undeployed —
   *  the id is known before the bytecode is. */
  programId: string;
  /** Cluster the deployment (if any) targets. */
  cluster: "devnet" | "mainnet-beta";
  deployed: boolean;
  /** Deploy signature. Null while `deployed` is false — NEVER a placeholder. */
  deployTx: string | null;
  /** Why it is not deployed, or what shipped. Always populated. */
  note: string;
};

export const TOKEN_CONTRACTS: readonly TokenContract[] = [
  {
    key: "big-red-v2",
    label: "Big Red V2 (buyback)",
    kind: "BUYBACK",
    chain: "solana",
    // programs/sigma-launchpad-bigred/src/lib.rs:52 — its own keypair, NOT the
    // main launchpad's id.
    programId: "Ax1eYH4pVkvv27wVWJd3UWvHZ1Bazd35QoGmrd7UDxYC",
    cluster: "devnet",
    deployed: true,
    deployTx:
      "3xhR8N2FKQKzJK4h64nqdqikRB3tPiSsxeqMP4nByCnrnMYt7B1btF225nW5csvbvF49FxfZm6ggLQC76C3aKuLE",
    note:
      "DEPLOYED on devnet 2026-09-13 at slot 497860224 by the key migration " +
      "(docs/KEY-MIGRATION.md), which regenerated this id after the " +
      "upgrade-authority keypair was lost. Upgrade authority is now " +
      "2hBKiR6RxwH7vXhMpWS6Ln1NT4HTVGUdqjCY35n7G8Jp. ⚠️ programdata was sized to " +
      "the exact 644376-byte payload, so the first upgrade that grows the binary " +
      "needs `solana program extend`. Of its predecessor id, DEPLOY_DEVNET.md " +
      "records that it 'matches none of the HEAD builds — it is a separate " +
      "program and a separate decision', and it was out of scope for the " +
      "2026-08-30 deploy. DEPLOYED IS NOT CALLABLE: two " +
      "further blockers sit above the deploy itself: bigRedSeams.executeBuyback " +
      "(src/lib/launchpad/bigRed.ts:42) is a non-executing stub with no caller " +
      "in any route, cron or indexer, and it is blocked on a prerequisite that " +
      "does not exist — there is no instruction in this repo to redirect a " +
      "launch's accumulated creator fees into a buy. Until that lands, Big Red " +
      "captures the creator's configured intent and fires nothing.",
  },
  {
    key: "sigma-launchpad",
    label: "Sigma Launchpad (bonding curve)",
    kind: "LAUNCHPAD",
    chain: "solana",
    programId: "FzxqunrgotJxH1dwi61Kxnv6eg89ZARyM1TYjiVa52dE",
    cluster: "devnet",
    deployed: true,
    deployTx:
      "2JwtQWybN3RRi3tdxt6NcNq88gQf4TJdG2ChmUnvo136V8ZSw9bvyEDwPtr6Xsm2UMj366iKAXhpM8dcmfDh3Kxy",
    note:
      "DEPLOYED on devnet 2026-09-13 at slot 497858572. The key migration " +
      "regenerated this id after the upgrade-authority keypair was lost " +
      "(docs/KEY-MIGRATION.md); upgrade authority is now " +
      "2hBKiR6RxwH7vXhMpWS6Ln1NT4HTVGUdqjCY35n7G8Jp. ⚠️ programdata was sized to " +
      "the exact 472096-byte payload, so the first upgrade that grows the binary " +
      "needs `solana program extend`. The prior devnet deploy " +
      "(2026-08-30, slot 490288123, ProgramData 0e1028c3f3d2c9f8) belongs to the " +
      "OLD id, which is now stranded. Mainnet: never deployed.",
  },
  {
    key: "sigma-dex",
    label: "Sigma DEX",
    kind: "DEX",
    chain: "solana",
    programId: "3bEepHPctbuJzytTwpj9HMdzNKcLrxTLneQ9BWfH2aMg",
    cluster: "devnet",
    deployed: true,
    deployTx:
      "4DUZkkfNUhCGCWiEiA82SGi2XcPExB76qHbCmRZuE2etzYrA8m7t4oJZ18pq2Tk6Z6uo1e6bQmS32YUZwdjU8NJv",
    note:
      "DEPLOYED on devnet 2026-09-13 at slot 497855189. The key migration " +
      "regenerated this id after the upgrade-authority keypair was lost " +
      "(docs/KEY-MIGRATION.md); upgrade authority is now " +
      "2hBKiR6RxwH7vXhMpWS6Ln1NT4HTVGUdqjCY35n7G8Jp. ⚠️ programdata was sized to " +
      "the exact 417024-byte payload, so the first upgrade that grows the binary " +
      "needs `solana program extend`. The prior devnet deploy " +
      "(2026-08-30, slot 490287796, ProgramData 6d17273eefe81921) belongs to the " +
      "OLD id, which is now stranded. Mainnet: never deployed.",
  },
];

export function tokenContract(key: string): TokenContract | null {
  return TOKEN_CONTRACTS.find((c) => c.key === key) ?? null;
}

/** Contracts a marketplace or dashboard may present as live. Anything with
 *  deployed:false is deliberately excluded — listing it would advertise a
 *  contract that cannot be called. */
export function liveTokenContracts(): TokenContract[] {
  return TOKEN_CONTRACTS.filter((c) => c.deployed);
}
