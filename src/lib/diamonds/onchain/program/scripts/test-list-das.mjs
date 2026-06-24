// Prove the on-chain List flow on a REAL devnet cNFT, using the exact technique
// the client will use: getAssetWithProof (DAS) → delegateV2 (umi) →
// toWeb3JsInstruction → combine with list_diamond → ONE wallet-signed tx.
//
// Seller = the treasury (owns the 9 minted diamonds). Funds it from the deploy
// wallet first. Verifies the Listing PDA is created + the leaf is delegated.
//   SOLANA_RPC_URL=<helius-devnet> node scripts/test-list-das.mjs
import { createUmi } from "@metaplex-foundation/umi-bundle-defaults";
import { keypairIdentity, publicKey, some } from "@metaplex-foundation/umi";
import { dasApi } from "@metaplex-foundation/digital-asset-standard-api";
import { delegateV2, getAssetWithProof } from "@metaplex-foundation/mpl-bubblegum";
import { toWeb3JsInstruction } from "@metaplex-foundation/umi-web3js-adapters";
import {
  Connection, Keypair, PublicKey, SystemProgram, Transaction,
  TransactionInstruction, sendAndConfirmTransaction, LAMPORTS_PER_SOL,
} from "@solana/web3.js";
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

const RPC = process.env.SOLANA_RPC_URL;
const PROGRAM_ID = new PublicKey("6Af1mEmPca8H9btArdYHhqsnaQSpbLVkLSX37h9g5xRT");
const COLL = "AAceUBrayQMx4TiVUBQNyrHfgXvMcJusJ3UYt5PZNqWd";
const LIST_DISC = Uint8Array.from([52, 1, 83, 183, 31, 146, 160, 231]);

const kp = (p) => Keypair.fromSecretKey(Uint8Array.from(JSON.parse(readFileSync(p, "utf8"))));
const treasuryKp = kp("/Users/maxgains/Documents/Claude/Projects/sigma app 1/.secrets/diamonds-treasury-devnet.json");
const deployKp = kp(join(homedir(), ".config/solana/id.json"));
const conn = new Connection(RPC, "confirmed");

const deriveListing = (assetId) =>
  PublicKey.findProgramAddressSync([Buffer.from("listing"), assetId.toBuffer()], PROGRAM_ID)[0];
const u64 = (n) => { const b = Buffer.alloc(8); b.writeBigUInt64LE(BigInt(n)); return b; };

async function main() {
  const umi = createUmi(RPC).use(dasApi());
  umi.use(keypairIdentity(umi.eddsa.createKeypairFromSecretKey(treasuryKp.secretKey)));
  const seller = treasuryKp.publicKey;
  console.log("seller (treasury):", seller.toBase58());

  // Fund the treasury for fees + the listing PDA rent (it was drained earlier).
  if ((await conn.getBalance(seller)) < 0.01 * LAMPORTS_PER_SOL) {
    await sendAndConfirmTransaction(conn, new Transaction().add(
      SystemProgram.transfer({ fromPubkey: deployKp.publicKey, toPubkey: seller, lamports: 0.03 * LAMPORTS_PER_SOL })
    ), [deployKp]);
    console.log("funded treasury 0.03 SOL");
  }

  // Pick an owned, UNDELEGATED, UNLISTED diamond.
  const list = await umi.rpc.getAssetsByGroup({ groupKey: "collection", groupValue: publicKey(COLL), page: 1, limit: 50 });
  let chosen = null;
  for (const a of list.items) {
    if (a.ownership.owner !== seller.toBase58()) continue;
    const listingPda = deriveListing(new PublicKey(a.id));
    if (await conn.getAccountInfo(listingPda)) continue; // already listed
    if (a.ownership.delegate && a.ownership.delegate !== seller.toBase58()) continue; // already delegated
    chosen = a; break;
  }
  if (!chosen) throw new Error("no unlisted/undelegated treasury diamond found");
  const assetId = new PublicKey(chosen.id);
  const listingPda = deriveListing(assetId);
  console.log("listing asset:", assetId.toBase58(), "→ listingPDA:", listingPda.toBase58());

  // getAssetWithProof → delegateV2 (umi) → web3 ix.
  const p = await getAssetWithProof(umi, publicKey(chosen.id), { truncateCanopy: true });
  const delegBuilder = delegateV2(umi, {
    leafOwner: umi.identity,
    previousLeafDelegate: p.leafDelegate,
    newLeafDelegate: publicKey(listingPda.toBase58()),
    merkleTree: p.merkleTree,
    root: p.root, dataHash: p.dataHash, creatorHash: p.creatorHash,
    collectionHash: some(p.collection_hash), assetDataHash: some(p.asset_data_hash), flags: p.flags,
    nonce: p.nonce, index: p.index, proof: p.proof,
  });
  const delegIxs = delegBuilder.getInstructions().map((wi) => toWeb3JsInstruction(wi));

  // list_diamond (web3), seller signs.
  const [config] = PublicKey.findProgramAddressSync([Buffer.from("config")], PROGRAM_ID);
  const price = 20_000_000; // 0.02 SOL
  const listIx = new TransactionInstruction({
    programId: PROGRAM_ID,
    keys: [
      { pubkey: config, isSigner: false, isWritable: true },
      { pubkey: listingPda, isSigner: false, isWritable: true },
      { pubkey: seller, isSigner: true, isWritable: true },
      { pubkey: SystemProgram.programId, isSigner: false, isWritable: false },
    ],
    data: Buffer.concat([Buffer.from(LIST_DISC), assetId.toBuffer(), u64(price)]),
  });

  // ONE tx: delegate + list, signed by the seller.
  const tx = new Transaction().add(...delegIxs, listIx);
  const sig = await sendAndConfirmTransaction(conn, tx, [treasuryKp], { commitment: "confirmed" });
  console.log("list+delegate tx:", sig);

  // Verify the Listing PDA + decode.
  const acc = await conn.getAccountInfo(listingPda);
  if (!acc) throw new Error("Listing PDA not created");
  const d = acc.data;
  const onAsset = new PublicKey(d.subarray(8, 40));
  const onSeller = new PublicKey(d.subarray(40, 72));
  const onPrice = d.readBigUInt64LE(72);
  console.log("Listing PDA:", { asset: onAsset.toBase58(), seller: onSeller.toBase58(), price: Number(onPrice) / LAMPORTS_PER_SOL });
  const ok = onAsset.equals(assetId) && onSeller.equals(seller) && Number(onPrice) === price;
  console.log(ok ? "\nPASS - leaf delegated to Listing PDA + list_diamond recorded in one tx." : "\nFAIL - listing mismatch");
  process.exit(ok ? 0 : 1);
}

main().catch((e) => {
  console.error("FAILED:", e?.message ?? e);
  if (e?.logs) console.error(e.logs.join("\n"));
  if (e?.cause?.logs) console.error(e.cause.logs.join("\n"));
  process.exit(1);
});
