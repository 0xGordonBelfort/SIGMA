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
import { keypairIdentity, generateSigner, publicKey, some } from "@metaplex-foundation/umi";
import { createTreeV2, mintV2 } from "@metaplex-foundation/mpl-bubblegum";
import { createCollection } from "@metaplex-foundation/mpl-core";
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

// TEST tree — tiny + cheap (~0.05 SOL) so the verification mint fits a small devnet
// airdrop. The PRODUCTION mint uses the config values (depth 15 / buffer 64 / canopy 11,
// ~1–3 SOL) for the full 20k supply; a depth-5 tree (capacity 32) is plenty for ~9 test
// leaves and needs no canopy (marketplace composability isn't exercised in the test).
const TEST_TREE_MAX_DEPTH = 5;
const TEST_TREE_MAX_BUFFER_SIZE = 8; // valid (depth,buffer) pair
const TEST_TREE_CANOPY_DEPTH = 0;

const RPC = process.env.DIAMONDS_DEVNET_RPC;
const KP_PATH =
  process.env.DIAMONDS_KEYPAIR ?? join(homedir(), ".sigma-keys/diamonds-treasury-devnet.json");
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

  // 1) + 2) tree + MPL-Core collection. Reuse if DIAMONDS_MERKLE_TREE + DIAMONDS_COLLECTION
  // are set (so reruns don't re-create them), else create a fresh small TEST tree +
  // collection (production uses ../config.ts depth-15 values).
  let merkleTreePk;
  let collectionPk;
  if (process.env.DIAMONDS_MERKLE_TREE && process.env.DIAMONDS_COLLECTION) {
    merkleTreePk = publicKey(process.env.DIAMONDS_MERKLE_TREE);
    collectionPk = publicKey(process.env.DIAMONDS_COLLECTION);
    console.log("reusing tree:", merkleTreePk, "+ collection:", collectionPk);
  } else {
    const merkleTree = generateSigner(umi);
    await (
      await createTreeV2(umi, {
        merkleTree,
        maxDepth: TEST_TREE_MAX_DEPTH,
        maxBufferSize: TEST_TREE_MAX_BUFFER_SIZE,
        canopyDepth: TEST_TREE_CANOPY_DEPTH,
      })
    ).sendAndConfirm(umi);
    merkleTreePk = merkleTree.publicKey;
    console.log("tree:", merkleTreePk);

    const collection = generateSigner(umi);
    await createCollection(umi, {
      collection,
      name: "Sigma Diamonds",
      uri: `${METADATA_BASE}/collection.json`,
      // Required so Bubblegum v2 can mint compressed NFTs into this MPL-Core collection.
      plugins: [{ type: "BubblegumV2" }],
    }).sendAndConfirm(umi);
    collectionPk = collection.publicKey;
    console.log("collection:", collectionPk);
  }

  // 3) mint the test batch to the treasury (owner = treasury until a Vault win transfers it)
  for (const { tier, label, count } of TEST_BATCH) {
    for (let serial = 1; serial <= count; serial++) {
      await mintV2(umi, {
        leafOwner: treasury.publicKey,
        merkleTree: merkleTreePk,
        coreCollection: collectionPk,
        collectionAuthority: umi.identity, // the collection's update authority must sign the add
        treeCreatorOrDelegate: umi.identity, // non-public tree → the creator signs mints
        metadata: {
          name: `Sigma Diamond — ${label} #${serial}`,
          uri: `${METADATA_BASE}/${tier}.json`,
          sellerFeeBasisPoints: 0, // D3: creator royalty 0; the 10% take is the settlement program's
          collection: some(collectionPk),
          creators: [],
        },
      }).sendAndConfirm(umi);
      console.log(`minted ${label} #${serial}`);
    }
  }

  console.log("\n=== set these in .env.local, then verify with the read layer ===");
  console.log("NEXT_PUBLIC_DIAMONDS_TREASURY=" + treasury.publicKey);
  console.log("NEXT_PUBLIC_DIAMONDS_MERKLE_TREE=" + merkleTreePk);
  console.log("NEXT_PUBLIC_DIAMONDS_COLLECTION=" + collectionPk);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
