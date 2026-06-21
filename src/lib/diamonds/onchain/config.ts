// On-chain config for the Diamond NFT layer. Mimics the SHAPE of the Fable 5
// solanaConfig (devnet default for safety, env-overridable) but is fully standalone —
// it imports nothing from the launchpad/DEX. Used by the DAS read layer (and, later, the
// settlement client). See ./DESIGN.md and ./MINT_RUNBOOK.md.

export type SolanaCluster = "devnet" | "mainnet-beta" | "testnet";

// Devnet by default — a deliberate safety default so nothing accidentally hits mainnet.
export const DIAMONDS_NETWORK: SolanaCluster =
  (process.env.NEXT_PUBLIC_SOLANA_NETWORK as SolanaCluster) || "devnet";

export const IS_MAINNET = DIAMONDS_NETWORK === "mainnet-beta";

// Feature flag: read the marketplace from on-chain (DAS) instead of demo data. OFF by
// default — the app keeps using the demo/mock market until this is explicitly enabled.
export const DIAMONDS_ONCHAIN = process.env.NEXT_PUBLIC_DIAMONDS_ONCHAIN === "1";

// DAS-enabled RPC (Helius, per design D4). cNFT reads REQUIRE a DAS endpoint — a plain RPC
// won't return compressed assets. Falls back to the app's Solana RPC (the existing Helius
// devnet endpoint is DAS-enabled), so no new env var is needed to turn the flag on.
export const DIAMONDS_DAS_RPC_URL =
  process.env.NEXT_PUBLIC_DIAMONDS_DAS_RPC_URL ?? process.env.NEXT_PUBLIC_SOLANA_RPC_URL ?? "";

// The MPL-Core collection, the Bubblegum merkle tree, and the treasury wallet — all set
// once the one-time devnet mint has run (see MINT_RUNBOOK.md). Empty until then.
export const DIAMONDS_COLLECTION = process.env.NEXT_PUBLIC_DIAMONDS_COLLECTION ?? "";
export const DIAMONDS_MERKLE_TREE = process.env.NEXT_PUBLIC_DIAMONDS_MERKLE_TREE ?? "";
export const DIAMONDS_TREASURY = process.env.NEXT_PUBLIC_DIAMONDS_TREASURY ?? "";

// Bubblegum tree params (design §2.1): depth 15 (capacity 32,768 > 20k supply), buffer 64,
// canopy 11 (depth − canopy = 4 ≤ 10 → proofs fit our settlement tx + Tensor/ME composable).
export const TREE_MAX_DEPTH = 15;
export const TREE_MAX_BUFFER_SIZE = 64;
export const TREE_CANOPY_DEPTH = 11;

// Lightweight "looks like a base58 pubkey" check — enough to tell configured from unset
// without pulling in @solana/web3.js. The RPC rejects anything actually invalid.
const BASE58_ADDRESS = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
export function isValidAddress(value: string): boolean {
  return BASE58_ADDRESS.test(value);
}

const HTTP_URL = /^https?:\/\//;

// Reads can replace the demo data once we have a DAS endpoint + a collection to scope to.
export function isDiamondsReadConfigured(): boolean {
  return HTTP_URL.test(DIAMONDS_DAS_RPC_URL) && isValidAddress(DIAMONDS_COLLECTION);
}

// True only when the flag is on AND reads are configured — otherwise the app falls back to
// the demo market. Gating here means flipping the flag without config never breaks the grid.
export function isDiamondsOnchain(): boolean {
  return DIAMONDS_ONCHAIN && isDiamondsReadConfigured();
}

// Env keys still needed before on-chain reads can go live (for a helpful "set these" UI).
export function missingReadEnvKeys(): string[] {
  const missing: string[] = [];
  if (!HTTP_URL.test(DIAMONDS_DAS_RPC_URL)) missing.push("NEXT_PUBLIC_DIAMONDS_DAS_RPC_URL");
  if (!isValidAddress(DIAMONDS_COLLECTION)) missing.push("NEXT_PUBLIC_DIAMONDS_COLLECTION");
  return missing;
}
