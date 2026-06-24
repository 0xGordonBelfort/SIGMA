import "server-only";

// Award the on-chain half of a Vault win: transfer ONE awardable diamond of the won tier
// from the dispenser to the winner via a Bubblegum v2 transferV2 (the dispenser is the
// leaf owner, so it signs directly — no settlement program, no Listing PDA). This is the
// server port of program/scripts/vault-transfer.mjs, proven on devnet.
//
// umi/mpl-bubblegum are lazy-imported so they only load on this server path.
import type { Keypair } from "@solana/web3.js";
import { DIAMONDS_COLLECTION, DIAMONDS_DAS_RPC_URL } from "../onchain/config";
import type { DiamondTier } from "../tiers";

export interface AwardResult {
  /** The awarded cNFT asset id. */
  assetId: string;
  /** The transferV2 signature (base58). */
  signature: string;
}

// Loose shape of a DAS asset / getAssetWithProof result (umi's types aren't exported here).
type DasItem = { id: string; ownership?: { owner?: string }; content?: { metadata?: { attributes?: { trait_type?: string; value?: unknown }[] } } };

function attr(a: DasItem, t: string): string {
  const v = a.content?.metadata?.attributes?.find(
    (x) => (x.trait_type ?? "").toLowerCase() === t.toLowerCase()
  )?.value;
  return v == null ? "" : String(v);
}

/**
 * Transfer one dispenser-owned diamond of `tier` to `winner`. Skips any assetId in
 * `excludeAssetIds` (already-awarded, per the DB) so two concurrent wins can't race onto
 * the same leaf. Returns null when the dispenser holds no awardable diamond of that tier
 * (out of stock) — the caller refunds. Throws on RPC/transfer failure (caller refunds).
 */
export async function awardDiamond(
  dispenser: Keypair,
  tier: DiamondTier,
  winner: string,
  excludeAssetIds: Set<string>
): Promise<AwardResult | null> {
  if (!DIAMONDS_DAS_RPC_URL || !DIAMONDS_COLLECTION) {
    throw new Error("Diamonds DAS RPC / collection not configured");
  }

  const [
    { createUmi },
    { keypairIdentity, publicKey, some },
    { dasApi },
    { getAssetWithProof, transferV2 },
  ] = await Promise.all([
    import("@metaplex-foundation/umi-bundle-defaults"),
    import("@metaplex-foundation/umi"),
    import("@metaplex-foundation/digital-asset-standard-api"),
    import("@metaplex-foundation/mpl-bubblegum"),
  ]);

  const umi = createUmi(DIAMONDS_DAS_RPC_URL).use(dasApi());
  umi.use(keypairIdentity(umi.eddsa.createKeypairFromSecretKey(dispenser.secretKey)));
  const owner = umi.identity.publicKey.toString();

  // Pick an awardable diamond: dispenser-owned, of the won tier, not already awarded.
  // (The leaf owner can transfer regardless of any stale delegate.) .use(dasApi()) adds
  // the DAS methods to umi.rpc at runtime, but the base RpcInterface type doesn't reflect
  // them — cast to the shape we use.
  const dasRpc = umi.rpc as unknown as {
    getAssetsByGroup(input: {
      groupKey: string;
      groupValue: ReturnType<typeof publicKey>;
      page: number;
      limit: number;
    }): Promise<{ items: DasItem[] }>;
    getAsset(id: ReturnType<typeof publicKey>): Promise<DasItem>;
  };
  const list = await dasRpc.getAssetsByGroup({
    groupKey: "collection",
    groupValue: publicKey(DIAMONDS_COLLECTION),
    page: 1,
    limit: 1000,
  });
  const cand = list.items.find(
    (a) => a.ownership?.owner === owner && attr(a, "Tier").toLowerCase() === tier && !excludeAssetIds.has(a.id)
  );
  if (!cand) return null;

  const { default: bs58 } = await import("bs58");
  let lastErr: unknown;
  // Up to 4 attempts. A fresh getAssetWithProof EACH attempt is key: a transfer on this tree
  // (a prior award) changes the root, and DAS can hand back a stale proof → ConcurrentMerkleTree
  // error 0x1771 (the tx never lands). Re-fetching the proof on retry fixes that.
  for (let attempt = 1; attempt <= 4; attempt++) {
    const p = (await getAssetWithProof(
      umi as unknown as Parameters<typeof getAssetWithProof>[0],
      publicKey(cand.id),
      { truncateCanopy: true }
    )) as Record<string, unknown>;

    try {
      const { signature } = await transferV2(umi, {
        leafOwner: p.leafOwner as never,
        leafDelegate: p.leafDelegate as never,
        newLeafOwner: publicKey(winner),
        merkleTree: p.merkleTree as never,
        coreCollection: publicKey(DIAMONDS_COLLECTION),
        root: p.root as never,
        dataHash: p.dataHash as never,
        creatorHash: p.creatorHash as never,
        assetDataHash: some((p.asset_data_hash ?? p.assetDataHash) as never),
        flags: some(Number(p.flags ?? 0)),
        nonce: p.nonce as never,
        index: Number(p.index),
        proof: p.proof as never,
      }).sendAndConfirm(umi, { confirm: { commitment: "confirmed" } });
      return { assetId: cand.id, signature: bs58.encode(signature) };
    } catch (e) {
      lastErr = e;
      // sendAndConfirm can throw on a CLIENT-side timeout even when the tx CONFIRMED on-chain.
      // Before refunding, re-check ownership (DAS lags, so poll): if the leaf is now the
      // winner's, it actually landed — report success (else the caller would refund AND the
      // cNFT would already be gone, a double loss).
      for (let i = 0; i < 5; i++) {
        await new Promise((r) => setTimeout(r, 3000));
        try {
          const a = await dasRpc.getAsset(publicKey(cand.id));
          if (a?.ownership?.owner === winner) return { assetId: cand.id, signature: "confirmed-via-recheck" };
        } catch {
          // transient DAS error — keep polling
        }
      }
      // Not landed (e.g. a stale-proof 0x1771 that simulated-and-failed). Retry with a fresh proof.
      if (attempt < 4) await new Promise((r) => setTimeout(r, 5000));
    }
  }
  throw lastErr; // genuine failure after retries → caller refunds.
}
