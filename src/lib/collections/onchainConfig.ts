// Collections — on-chain feature flag and config.
//
// ⚠️ SUPERSEDED FOR SOLANA, 2026-11-09. The chain leg no longer reads this
// flag: a Solana collection is created client-side through mpl-core
// (src/lib/solana/nftCore.ts) and verified by /api/collections/[id]/confirm,
// which is what flips `Collection.onChain` — see docs/nft-mint-path-2026-11-09.md.
// Everything below describes the earlier Bubblegum-tree design; the three
// env reads stay for the readers that still import them and gate nothing.
//
// Shape mirrors src/lib/diamonds/onchain/config.ts: OFF by default, opted in
// with an explicit "1", devnet-safe defaults.
//
// ⚠️ WHAT THIS FLAG ACTUALLY GATES
//   With COLLECTIONS_ONCHAIN off (the default, and the state of every current
//   deployment), POST /api/collections writes a REAL row that the Collections
//   board lists and the create modal completes against — but nothing is minted
//   on chain. `Collection.onChain` stays false, and collectionMint / merkleTree
//   / createTxSig stay null.
//
//   That is a deliberate, load-bearing distinction, not a stub that lies:
//   every consumer that needs an actual on-chain asset (the Vault scanner, the
//   diamond listing flow, any future airdrop) MUST branch on `onChain` and
//   refuse a row where it is false. Reading `collectionMint != null` instead
//   works today only by accident and breaks the moment a mint address is
//   written before its confirmation lands.
//
//   Turning the flag ON requires a create-collection instruction to exist. The
//   sigma-launchpad program has none — `rg -in "collection" programs/` returns
//   zero hits across all six programs — so enabling this needs a program
//   deploy, not just an env var. `collectionsOnchainReady()` reports whether
//   the client-side prerequisites are met so a half-configured deployment
//   fails loudly at the boundary instead of silently writing DB-only rows
//   while the UI claims otherwise.

export const COLLECTIONS_ONCHAIN =
  process.env.NEXT_PUBLIC_COLLECTIONS_ONCHAIN === "1";

/** Bubblegum tree the collection's compressed items mint into. Empty until a
 *  tree is created for this purpose (the Diamonds tree is NOT reusable — its
 *  capacity is sized for the 20k diamond cohort). */
export const COLLECTIONS_MERKLE_TREE =
  process.env.NEXT_PUBLIC_COLLECTIONS_MERKLE_TREE ?? "";

/** The program that would own create_collection. Unset today — see the header. */
export const COLLECTIONS_PROGRAM_ID =
  process.env.NEXT_PUBLIC_COLLECTIONS_PROGRAM_ID ?? "";

const BASE58_ADDRESS = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;

/** True only when the flag is on AND the addresses it needs are actually set.
 *  Deliberately separate from the flag: a deployment that flips the env var
 *  without provisioning a tree should be detectable, not silently degraded. */
export function collectionsOnchainReady(): boolean {
  return (
    COLLECTIONS_ONCHAIN &&
    BASE58_ADDRESS.test(COLLECTIONS_PROGRAM_ID) &&
    BASE58_ADDRESS.test(COLLECTIONS_MERKLE_TREE)
  );
}
