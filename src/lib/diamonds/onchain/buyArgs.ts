// Assemble the on-chain `buyDiamond` arguments for a listed diamond, from the
// cNFT's DAS data. A buy needs the live merkle proof + the v2 leaf hashes, which
// come from DAS `getAssetWithProof` — so this is the client's bridge from "an
// asset id" to "everything buildBuyDiamondIx needs".
//
// ⚠️ Depends on a DAS endpoint that indexes the diamonds collection
// (NEXT_PUBLIC_DIAMONDS_DAS_RPC_URL). On devnet, Helius isn't reliably indexing
// our cNFTs yet (the deferred indexing gap), so this path is WIRED but not
// runtime-verified there; it's the correct shape for mainnet, where DAS indexes
// normally. The seller is the leaf owner (who listed + delegated the leaf).
//
// mpl-bubblegum + umi are lazy-imported so they stay out of the default bundle —
// only the real on-chain buy path pulls them in.
import { PublicKey } from "@solana/web3.js";
import { DIAMONDS_COLLECTION, DIAMONDS_DAS_RPC_URL } from "./config";
import {
  BUBBLEGUM_PROGRAM_ID,
  type BuyCnftAccounts,
  type TransferV2Args,
} from "./settlement";

export interface OnchainBuyArgs {
  seller: PublicKey;
  cnft: BuyCnftAccounts;
  transferArgs: TransferV2Args;
}

const toBytes = (x: unknown): Uint8Array =>
  x instanceof Uint8Array ? x : new PublicKey(x as string).toBytes();

export async function fetchBuyArgs(assetId: string): Promise<OnchainBuyArgs> {
  if (!DIAMONDS_DAS_RPC_URL) throw new Error("Diamonds DAS RPC not configured");

  // Lazy — keep umi/mpl-bubblegum out of the default bundle.
  const [{ createUmi }, { getAssetWithProof }, { publicKey }, { dasApi }] =
    await Promise.all([
      import("@metaplex-foundation/umi-bundle-defaults"),
      import("@metaplex-foundation/mpl-bubblegum"),
      import("@metaplex-foundation/umi"),
      import("@metaplex-foundation/digital-asset-standard-api"),
    ]);

  // getAssetWithProof reads via DAS (getAsset + getAssetProof), so the umi rpc
  // needs the DAS API interface.
  const umi = createUmi(DIAMONDS_DAS_RPC_URL).use(dasApi());
  // truncateCanopy: drop the canopy-cached top nodes so the proof matches the
  // program's remaining_accounts expectation.
  // .use(dasApi()) gives umi.rpc the DAS interface at runtime, but the Umi type
  // doesn't reflect it — assert the context shape getAssetWithProof expects.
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

  const cnft: BuyCnftAccounts = {
    treeConfig,
    merkleTree,
    coreCollection: new PublicKey(DIAMONDS_COLLECTION),
    proof: (p.proof as unknown[]).map((n) => new PublicKey(n as string)),
  };

  const transferArgs: TransferV2Args = {
    root: toBytes(p.root),
    dataHash: toBytes(p.dataHash),
    creatorHash: toBytes(p.creatorHash),
    // v2 leaf components (snake_case in the AssetWithProof result).
    assetDataHash: toBytes(p.asset_data_hash ?? p.assetDataHash),
    flags: Number(p.flags ?? 0),
    nonce: BigInt((p.nonce ?? p.index) as number | bigint),
    index: Number(p.index),
  };

  return { seller: new PublicKey(p.leafOwner as string), cnft, transferArgs };
}
