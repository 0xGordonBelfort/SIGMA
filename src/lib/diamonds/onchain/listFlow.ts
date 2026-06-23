// Client builder for the LIST action's Bubblegum half: delegate the diamond's
// leaf to its Listing PDA so the settlement program can transfer it on a buy.
// Returns web3 instructions to combine with `list_diamond` in one wallet-signed
// tx (verified end-to-end on devnet by program/scripts/test-list-das.mjs).
//
// Like buyArgs.ts: needs a DAS endpoint that indexes the collection (for the
// merkle proof + v2 leaf hashes via getAssetWithProof), and umi/mpl-bubblegum
// are lazy-imported to stay out of the default bundle. The seller is a noop
// signer here — the real signature comes from the wallet bridge signing the
// combined tx.
import { PublicKey, type TransactionInstruction } from "@solana/web3.js";
import { DIAMONDS_DAS_RPC_URL } from "./config";

/** Build the delegateV2 instruction(s) that set `listingPda` as the leaf's
 *  delegate, for a diamond owned by `seller`. */
export async function buildDelegateToListingIxs(
  assetId: string,
  seller: PublicKey,
  listingPda: PublicKey
): Promise<TransactionInstruction[]> {
  if (!DIAMONDS_DAS_RPC_URL) throw new Error("Diamonds DAS RPC not configured");

  const [
    { createUmi },
    { getAssetWithProof, delegateV2 },
    { publicKey, some, createNoopSigner, signerIdentity },
    { dasApi },
    { toWeb3JsInstruction },
  ] = await Promise.all([
    import("@metaplex-foundation/umi-bundle-defaults"),
    import("@metaplex-foundation/mpl-bubblegum"),
    import("@metaplex-foundation/umi"),
    import("@metaplex-foundation/digital-asset-standard-api"),
    import("@metaplex-foundation/umi-web3js-adapters"),
  ]);

  const umi = createUmi(DIAMONDS_DAS_RPC_URL).use(dasApi());
  // Noop identity: the seller is the leaf owner + payer in the built ix, but the
  // real signature is supplied later by the wallet bridge on the combined tx.
  umi.use(signerIdentity(createNoopSigner(publicKey(seller.toBase58()))));

  const p = (await getAssetWithProof(
    umi as unknown as Parameters<typeof getAssetWithProof>[0],
    publicKey(assetId),
    { truncateCanopy: true }
  )) as Record<string, unknown>;

  const builder = delegateV2(umi, {
    leafOwner: umi.identity,
    previousLeafDelegate: p.leafDelegate as never,
    newLeafDelegate: publicKey(listingPda.toBase58()),
    merkleTree: p.merkleTree as never,
    root: p.root as never,
    dataHash: p.dataHash as never,
    creatorHash: p.creatorHash as never,
    collectionHash: some(p.collection_hash as never),
    assetDataHash: some((p.asset_data_hash ?? p.assetDataHash) as never),
    flags: Number(p.flags ?? 0),
    nonce: p.nonce as never,
    index: Number(p.index),
    proof: p.proof as never,
  });

  return builder.getInstructions().map((wi) => toWeb3JsInstruction(wi));
}
