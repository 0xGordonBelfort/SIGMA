// Client bridge for the LIST action: from an asset id → the cNFT accounts + delegate
// args that `buildListDiamondIx` needs. The settlement program now performs the Bubblegum
// `delegateV2` ITSELF inside list_diamond (the on-chain proof that the seller owns the
// leaf — closing the squat DoS, F2), so the client no longer builds a separate client-side
// delegate ix; it just supplies the live merkle proof + v2 leaf hashes from DAS
// `getAssetWithProof` (same source + shape as buyArgs.ts).
//
// ⚠️ Needs a DAS endpoint that indexes the diamonds collection
// (NEXT_PUBLIC_DIAMONDS_DAS_RPC_URL). umi/mpl-bubblegum are lazy-imported so they stay out
// of the default bundle — only the real on-chain list path pulls them in.
import { PublicKey } from "@solana/web3.js";
import { DIAMONDS_DAS_RPC_URL } from "./config";
import {
  BUBBLEGUM_PROGRAM_ID,
  type DelegateV2Args,
  type ListCnftAccounts,
} from "./settlement";

export interface OnchainListArgs {
  cnft: ListCnftAccounts;
  delegateArgs: DelegateV2Args;
}

const toBytes = (x: unknown): Uint8Array =>
  x instanceof Uint8Array ? x : new PublicKey(x as string).toBytes();

/** Resolve everything `buildListDiamondIx` needs to delegate + list `assetId`. */
export async function fetchListArgs(assetId: string): Promise<OnchainListArgs> {
  if (!DIAMONDS_DAS_RPC_URL) throw new Error("Diamonds DAS RPC not configured");

  // Lazy — keep umi/mpl-bubblegum out of the default bundle.
  const [{ createUmi }, { getAssetWithProof }, { publicKey }, { dasApi }] =
    await Promise.all([
      import("@metaplex-foundation/umi-bundle-defaults"),
      import("@metaplex-foundation/mpl-bubblegum"),
      import("@metaplex-foundation/umi"),
      import("@metaplex-foundation/digital-asset-standard-api"),
    ]);

  const umi = createUmi(DIAMONDS_DAS_RPC_URL).use(dasApi());
  // truncateCanopy: drop the canopy-cached top nodes so the proof matches the
  // program's remaining_accounts expectation.
  const p = (await getAssetWithProof(
    umi as unknown as Parameters<typeof getAssetWithProof>[0],
    publicKey(assetId),
    { truncateCanopy: true }
  )) as Record<string, unknown>;

  const merkleTree = new PublicKey(p.merkleTree as string);
  const [treeConfig] = PublicKey.findProgramAddressSync(
    [merkleTree.toBuffer()],
    BUBBLEGUM_PROGRAM_ID
  );

  const cnft: ListCnftAccounts = {
    treeConfig,
    merkleTree,
    // The leaf's current delegate (== owner for an un-delegated diamond).
    previousLeafDelegate: new PublicKey(p.leafDelegate as string),
    proof: (p.proof as unknown[]).map((n) => new PublicKey(n as string)),
  };

  const delegateArgs: DelegateV2Args = {
    root: toBytes(p.root),
    dataHash: toBytes(p.dataHash),
    creatorHash: toBytes(p.creatorHash),
    // v2 leaf components (snake_case in the AssetWithProof result).
    collectionHash: toBytes(p.collection_hash ?? p.collectionHash),
    assetDataHash: toBytes(p.asset_data_hash ?? p.assetDataHash),
    flags: Number(p.flags ?? 0),
    nonce: BigInt((p.nonce ?? p.index) as number | bigint),
    index: Number(p.index),
  };

  return { cnft, delegateArgs };
}
