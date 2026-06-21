// Devnet test-mint (Phase 1) — Bubblegum v2 (D1) + an MPL-Core verified collection.
// Creates the tree, the collection, and a SMALL per-tier batch to the treasury so the DAS
// read layer can be verified against real on-chain data. DEVNET ONLY. Run with:
//
//   DIAMONDS_DEVNET_RPC="<helius devnet DAS rpc>" \
//   DIAMONDS_METADATA_BASE="<public base url for the per-tier JSON>" \
//   npx tsx src/lib/diamonds/onchain/scripts/mintTestCollection.ts
//
// Prereqs (see ../MINT_RUNBOOK.md): a funded treasury keypair at .secrets/…json, and the
// per-tier JSON ({METADATA_BASE}/{tier}.json + /collection.json) hosted at a PUBLIC url so
// the DAS indexer can fetch the Tier attribute. NOT yet executed — pending the Helius URL +
// funding. tsc-validated against mpl-bubblegum 5.x.
import { createUmi } from "@metaplex-foundation/umi-bundle-defaults";
import { keypairIdentity, generateSigner } from "@metaplex-foundation/umi";
import { createTreeV2, mintV2 } from "@metaplex-foundation/mpl-bubblegum";
import { createCollection } from "@metaplex-foundation/mpl-core";
import { readFileSync } from "node:fs";
import { TREE_MAX_DEPTH, TREE_MAX_BUFFER_SIZE, TREE_CANOPY_DEPTH } from "../config";

const RPC = process.env.DIAMONDS_DEVNET_RPC;
const KP_PATH = process.env.DIAMONDS_KEYPAIR ?? ".secrets/diamonds-treasury-devnet.json";
const METADATA_BASE = process.env.DIAMONDS_METADATA_BASE ?? "";

// A tiny verification batch — NOT the full 20k (that's a later step).
const TEST_BATCH: { tier: "gold" | "blue" | "green"; label: string; count: number }[] = [
  { tier: "gold", label: "Gold", count: 3 },
  { tier: "blue", label: "Blue", count: 3 },
  { tier: "green", label: "Green", count: 3 },
];

async function main() {
  if (!RPC) throw new Error("set DIAMONDS_DEVNET_RPC (a Helius devnet DAS RPC)");
  if (!METADATA_BASE) throw new Error("set DIAMONDS_METADATA_BASE (public base url for the per-tier JSON)");

  const umi = createUmi(RPC);
  const secret = Uint8Array.from(JSON.parse(readFileSync(KP_PATH, "utf8")) as number[]);
  const treasury = umi.eddsa.createKeypairFromSecretKey(secret);
  umi.use(keypairIdentity(treasury));
  console.log("treasury:", treasury.publicKey);

  // 1) merkle tree (Bubblegum v2) — params from ../config.ts
  const merkleTree = generateSigner(umi);
  const treeBuilder = await createTreeV2(umi, {
    merkleTree,
    maxDepth: TREE_MAX_DEPTH,
    maxBufferSize: TREE_MAX_BUFFER_SIZE,
    canopyDepth: TREE_CANOPY_DEPTH,
  });
  await treeBuilder.sendAndConfirm(umi);
  console.log("tree:", merkleTree.publicKey);

  // 2) MPL-Core verified collection (v2 membership = minted under this authority)
  const collection = generateSigner(umi);
  await createCollection(umi, {
    collection,
    name: "Sigma Diamonds",
    uri: `${METADATA_BASE}/collection.json`,
  }).sendAndConfirm(umi);
  console.log("collection:", collection.publicKey);

  // 3) mint the test batch to the treasury (owner = treasury until a Vault win transfers it)
  for (const { tier, label, count } of TEST_BATCH) {
    for (let serial = 1; serial <= count; serial++) {
      await mintV2(umi, {
        leafOwner: treasury.publicKey,
        merkleTree: merkleTree.publicKey,
        coreCollection: collection.publicKey,
        metadata: {
          name: `Sigma Diamond — ${label} #${serial}`,
          uri: `${METADATA_BASE}/${tier}.json`,
          sellerFeeBasisPoints: 0, // D3: creator royalty 0; the 10% take is the settlement program's
          collection: collection.publicKey,
          creators: [],
        },
      }).sendAndConfirm(umi);
      console.log(`minted ${label} #${serial}`);
    }
  }

  console.log("\n=== set these in .env.local, then verify with the read layer ===");
  console.log("NEXT_PUBLIC_DIAMONDS_TREASURY=" + treasury.publicKey);
  console.log("NEXT_PUBLIC_DIAMONDS_MERKLE_TREE=" + merkleTree.publicKey);
  console.log("NEXT_PUBLIC_DIAMONDS_COLLECTION=" + collection.publicKey);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
