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
    programId: "61YCj5j4wqKVjCxDxtLoDBm6odBjLxawSe12N5iATUzW",
    cluster: "devnet",
    deployed: false,
    deployTx: null,
    note:
      "NOT DEPLOYED. DEPLOY_DEVNET.md records that this id 'matches none of " +
      "the HEAD builds — it is a separate program and a separate decision', " +
      "and it was explicitly out of scope for the 2026-08-30 deploy. Two " +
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
    programId: "3oh7iNomCCoDbWnu9HxQxxKFhLduPihVKYnE2PT7C6jN",
    cluster: "devnet",
    deployed: true,
    deployTx:
      "2wGyb5GxwDQCto19qSQ7SaNu8hLK7QRovwFUDCpKG8bpjJMxpcXjuoFFVVXxqZ9YFShYZivCB9Mo3KbGFgAPqz8g",
    note:
      "Deployed on devnet 2026-08-30 at slot 490288123. Bytecode verified " +
      "independently over RPC: the ProgramData hashes to 0e1028c3f3d2c9f8, " +
      "matching the HEAD build recorded in DEPLOY_DEVNET.md. Mainnet: never " +
      "deployed.",
  },
  {
    key: "sigma-dex",
    label: "Sigma DEX",
    kind: "DEX",
    chain: "solana",
    programId: "yF5dQ4Jh6zYZJG7Nfi6tfQJ1ohvSAqMzG4nXqdfvLfb",
    cluster: "devnet",
    deployed: true,
    deployTx:
      "3tNagVk3frQLos1mqNXt9bmUg1ssR3U7gWcbR9JPJ9WrugGmefs8pQgPhqfdhsd3nGLA5yXwTB3iLgbTsAnFbKqQ",
    note:
      "Deployed on devnet 2026-08-30 at slot 490287796; bytecode verified over " +
      "RPC (6d17273eefe81921). Mainnet: never deployed.",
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
