import "server-only";

// THE mint interface. One shape, three chains behind it.
//
// ── THE CONTRACT THE FRONTEND RELIES ON ──
//   A surface calls `adapterFor(chain)` and then deployCollection / mint /
//   getMintedCount / getMetadata. It NEVER branches on chain, and it never
//   sees a native unit: every amount crossing this boundary is micro-USD, and
//   every adapter converts at its own edge. A `if (chain === "SOLANA")` in a
//   component is the bug this interface exists to prevent.
//
// ── WHAT IS REAL TODAY, STATED PLAINLY ──
//   The adapters below are wired to real infrastructure but NONE of them can
//   deploy or mint on a live network from this codebase yet, because that
//   needs two things this repo does not have:
//
//     1. A deployed collection contract per chain. There is no ERC-721 in
//        `programs/` or anywhere else — `rg -in "collection" programs/` is
//        still zero hits across all six Anchor programs — and no EVM contract
//        source at all. Deploy scripts are stubs pending that source.
//     2. A funded deployer/fee-payer key per chain, plus paymaster coverage
//        for 4663 which src/lib/gas/policy.ts records as unconfirmed.
//
//   So each adapter reports `ready: false` with the reason, and the mint route
//   refuses rather than pretending. That is deliberate: an adapter that
//   silently no-ops would let the UI report a successful mint that never
//   happened, which is precisely the class of defect the last audit of this
//   repo spent its time removing.

import type { MintChain } from "@/lib/mint/chains";
import { isEvmMintChain, mintChainLabel } from "@/lib/mint/chains";

export type AdapterReadiness =
  | { ready: true }
  | { ready: false; reason: string };

export type DeployParams = {
  name: string;
  symbol: string;
  /** Total items. */
  supply: number;
  /** Metadata base — IPFS/Arweave URI for EVM, or the off-chain JSON root. */
  metadataUri: string;
  /** Who holds mint authority after deploy. */
  authority: string;
};

export type DeployResult =
  | { ok: true; contractAddress: string; deployTx: string }
  | { ok: false; reason: string };

export type MintParams = {
  /** Recipient wallet. */
  to: string;
  quantity: number;
  /** The collection's on-chain address, from Collection.contractAddress. */
  contractAddress: string;
};

export type MintResult =
  | {
      ok: true;
      txHash: string;
      /** EVM token ids (decimal strings) or Solana mint addresses. One per
       *  item, in the order minted — the catalog writes one Mint row each. */
      assetRefs: string[];
    }
  | { ok: false; reason: string };

export type TokenMetadata = {
  name: string;
  imageUrl: string | null;
  attributes: Record<string, string>;
};

export interface MintAdapter {
  readonly chain: MintChain;
  /** Can this adapter actually act right now? Callers MUST check. */
  readiness(): AdapterReadiness;
  deployCollection(params: DeployParams): Promise<DeployResult>;
  mint(params: MintParams): Promise<MintResult>;
  getMintedCount(contractAddress: string): Promise<number | null>;
  getMetadata(
    contractAddress: string,
    tokenRef: string
  ): Promise<TokenMetadata | null>;
}

/** Shared "not wired yet" body so three adapters cannot drift in how they
 *  refuse. Each supplies its own reason; none of them pretends. */
function notReady(reason: string) {
  return {
    deployCollection: async (): Promise<DeployResult> => ({ ok: false, reason }),
    mint: async (): Promise<MintResult> => ({ ok: false, reason }),
    getMintedCount: async (): Promise<number | null> => null,
    getMetadata: async (): Promise<TokenMetadata | null> => null,
  };
}

// ── Solana ───────────────────────────────────────────────────────────────
// The compressed-NFT infrastructure from the diamond vault is the right
// substrate here and is genuinely built: src/lib/diamonds/onchain/ has a DAS
// client, a Bubblegum settlement program and a working mint script. What it
// does NOT have is a collection provisioned for creator drops — the diamond
// tree is sized for the 20k diamond cohort and reusing it would put unrelated
// creator NFTs inside the collection the Vault scans.
//
// So: real substrate, no provisioned target. NEXT_PUBLIC_DIAMONDS_* is unset
// in every environment (verified), which is the same blocker the diamond
// listing flow has.
const SOLANA_REASON =
  "Solana minting needs a creator-drop Bubblegum tree and collection. The " +
  "cNFT substrate exists (src/lib/diamonds/onchain) but no tree is " +
  "provisioned for creator drops, and NEXT_PUBLIC_DIAMONDS_* is unset. See " +
  "src/lib/diamonds/onchain/MINT_RUNBOOK.md.";

// ── EVM (Ethereum + Robinhood) ───────────────────────────────────────────
// ONE adapter for both, which is a finding rather than a shortcut: Robinhood
// Chain is an Arbitrum Orbit L2 (chain id 4663, ETH as gas, no native token,
// mainnet since 2026-07-01, listed on OpenSea), so it is EVM-equivalent and
// ERC-721 applies unchanged. Verified 2026-08-30 rather than assumed — the
// brief explicitly warned not to assume ERC-721 here, and the answer happens
// to be that it does apply.
const EVM_REASON =
  "EVM minting needs an ERC-721 contract. There is no contract source in this " +
  "repo for either chain, and no funded deployer key. Robinhood Chain (4663) " +
  "additionally has unconfirmed paymaster coverage — see src/lib/gas/policy.ts.";

export function adapterFor(chain: MintChain): MintAdapter {
  if (chain === "SOLANA") {
    return {
      chain,
      readiness: () => ({ ready: false, reason: SOLANA_REASON }),
      ...notReady(SOLANA_REASON),
    };
  }
  if (isEvmMintChain(chain)) {
    return {
      chain,
      readiness: () => ({ ready: false, reason: EVM_REASON }),
      ...notReady(EVM_REASON),
    };
  }
  const reason = `No mint adapter for ${mintChainLabel(chain)}.`;
  return { chain, readiness: () => ({ ready: false, reason }), ...notReady(reason) };
}

/** Readiness across every mint chain — for an operator surface and for the
 *  create flow, which should not offer a chain it cannot act on. */
export function adapterReadiness(): {
  chain: MintChain;
  ready: boolean;
  reason?: string;
}[] {
  return (["ETHEREUM", "ROBINHOOD", "SOLANA"] as MintChain[]).map((c) => {
    const r = adapterFor(c).readiness();
    return r.ready ? { chain: c, ready: true } : { chain: c, ready: false, reason: r.reason };
  });
}
