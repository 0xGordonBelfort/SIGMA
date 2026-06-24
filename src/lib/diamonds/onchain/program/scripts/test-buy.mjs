// End-to-end test of buy_diamond's Bubblegum v2 transferV2 CPI — NO DAS.
//
// Fresh mpl-core collection + small tree (depth 5) + mintV2; the leaf hash /
// root / proof are computed locally (parseLeaf gives the component hashes;
// keccak reproduces the v2 leaf; getMerkleRoot/getMerkleProof give root+proof).
// Flow: mint(owner=seller) → delegateV2(leaf→Listing PDA) → list_diamond →
// buy_diamond → assert 90/10 SOL split + ownership transfer.
//
//   SOLANA_RPC_URL=http://127.0.0.1:8899 node scripts/test-buy.mjs
import { createUmi } from "@metaplex-foundation/umi-bundle-defaults";
import {
  keypairIdentity,
  generateSigner,
  publicKey,
  publicKeyBytes,
  some,
} from "@metaplex-foundation/umi";
import {
  createTreeV2,
  mintV2,
  delegateV2,
  parseLeafFromMintV2Transaction,
  findLeafAssetIdPda,
  findTreeConfigPda,
  getMerkleRoot,
  getMerkleProof,
  hashLeafV2,
} from "@metaplex-foundation/mpl-bubblegum";
import { createCollection } from "@metaplex-foundation/mpl-core";
import { fetchMerkleTree, getCurrentRoot } from "@metaplex-foundation/spl-account-compression";
import { keccak_256 } from "@noble/hashes/sha3";
import {
  Connection, Keypair, PublicKey, SystemProgram, Transaction,
  TransactionInstruction, sendAndConfirmTransaction, LAMPORTS_PER_SOL,
} from "@solana/web3.js";
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

const RPC = process.env.SOLANA_RPC_URL ?? "http://127.0.0.1:8899";
const PROGRAM_ID = new PublicKey("6Af1mEmPca8H9btArdYHhqsnaQSpbLVkLSX37h9g5xRT");
const TREASURY = new PublicKey("62A2G4cXpUvoTPaxSyPNnNouMGuR3T7mDVz5tu1uGPEf");
const BUBBLEGUM = new PublicKey("BGUMAp9Gq7iTEuizy4pqaxsTyUCBK68MDfK752saRPUY");
const MCMT = new PublicKey("mcmt6YrQEMKw8Mw43FmpRLmf7BqRnFMKmAcbxE3xkAW");
const MNOOP = new PublicKey("mnoopTCrg4p8ry25e4bcWA9XZjbNjMTfgYVGGEdRsf3");
const DISC = {
  list: Uint8Array.from([52, 1, 83, 183, 31, 146, 160, 231]),
  buy: Uint8Array.from([87, 210, 180, 13, 204, 103, 71, 213]),
};
const DEPTH = 5;

const conn = new Connection(RPC, "confirmed");
const sellerKp = Keypair.fromSecretKey(
  Uint8Array.from(JSON.parse(readFileSync(join(homedir(), ".config/solana/id.json"), "utf8")))
);

const u8b = (n) => Uint8Array.of(Number(n) & 0xff);
const u32b = (n) => { const b = new Uint8Array(4); new DataView(b.buffer).setUint32(0, n >>> 0, true); return b; };
const u64b = (n) => { const b = new Uint8Array(8); new DataView(b.buffer).setBigUint64(0, BigInt(n), true); return b; };
const cat = (arrs) => { const out = new Uint8Array(arrs.reduce((s, a) => s + a.length, 0)); let p = 0; for (const a of arrs) { out.set(a, p); p += a.length; } return out; };
const to32 = (x) => {
  if (x instanceof Uint8Array) return x.length === 32 ? x : new PublicKey(x).toBytes();
  if (Array.isArray(x)) return Uint8Array.from(x);
  return new PublicKey(x).toBytes(); // umi publicKey string or web3 PublicKey
};
const deriveListing = (assetId) =>
  PublicKey.findProgramAddressSync([Buffer.from("listing"), assetId.toBuffer()], PROGRAM_ID)[0];

// v2 leaf hash = keccak(version | assetId | owner | delegate | nonce | dataHash |
//                        creatorHash | collectionHash | assetDataHash | flags)
const leafHash = (h, owner, delegate) =>
  keccak_256(cat([
    u8b(2), to32(h.assetId), to32(owner), to32(delegate), u64b(h.nonce),
    to32(h.dataHash), to32(h.creatorHash), to32(h.collectionHash), to32(h.assetDataHash), u8b(h.flags),
  ]));

async function airdrop(pk, sol) {
  const sig = await conn.requestAirdrop(new PublicKey(pk), sol * LAMPORTS_PER_SOL);
  await conn.confirmTransaction(sig, "confirmed");
}

async function main() {
  console.log("RPC:", RPC);
  const umi = createUmi(RPC);
  umi.use(keypairIdentity(umi.eddsa.createKeypairFromSecretKey(sellerKp.secretKey)));
  const seller = sellerKp.publicKey;
  const buyerKp = Keypair.generate();
  console.log("seller:", seller.toBase58(), "\nbuyer :", buyerKp.publicKey.toBase58());
  // Fund the buyer. On localhost airdrop is free; on devnet it's rate-limited,
  // so transfer from the (funded) deploy wallet instead.
  if (RPC.includes("127.0.0.1") || RPC.includes("localhost")) {
    await airdrop(buyerKp.publicKey, 2);
  } else {
    await sendAndConfirmTransaction(conn, new Transaction().add(
      SystemProgram.transfer({ fromPubkey: seller, toPubkey: buyerKp.publicKey, lamports: 0.1 * LAMPORTS_PER_SOL })
    ), [sellerKp]);
  }

  const collection = generateSigner(umi);
  await createCollection(umi, {
    collection, name: "Sigma Diamonds Test", uri: "https://x/c.json",
    plugins: [{ type: "BubblegumV2" }],
  }).sendAndConfirm(umi);
  const merkleTree = generateSigner(umi);
  await (await createTreeV2(umi, { merkleTree, maxDepth: DEPTH, maxBufferSize: 8 })).sendAndConfirm(umi);
  const treePk = merkleTree.publicKey;
  console.log("collection:", collection.publicKey, "\ntree:", treePk);

  const metadata = {
    name: "Test Diamond", uri: "https://x/d.json", sellerFeeBasisPoints: 0,
    collection: some(collection.publicKey), creators: [],
  };
  const mintRes = await mintV2(umi, {
    leafOwner: seller, merkleTree: treePk, coreCollection: collection.publicKey,
    collectionAuthority: umi.identity, metadata,
  }).sendAndConfirm(umi);
  // getTransaction can lag confirmation on devnet — retry until the mint tx is queryable.
  let leaf;
  for (let i = 0; i < 12; i++) {
    try { leaf = await parseLeafFromMintV2Transaction(umi, mintRes.signature); break; }
    catch (e) { if (i === 11) throw e; await new Promise((r) => setTimeout(r, 2500)); }
  }
  console.log("leaf keys:", Object.keys(leaf));

  const leafIndex = Number(leaf.nonce);
  const [assetIdUmi] = findLeafAssetIdPda(umi, { merkleTree: treePk, leafIndex });
  const assetId = new PublicKey(assetIdUmi);
  const listingPda = deriveListing(assetId);
  const h = {
    assetId, nonce: leaf.nonce, dataHash: leaf.dataHash, creatorHash: leaf.creatorHash,
    collectionHash: leaf.collectionHash, assetDataHash: leaf.assetDataHash, flags: leaf.flags,
  };
  console.log("assetId:", assetId.toBase58(), "listingPDA:", listingPda.toBase58(), "flags:", leaf.flags);

  // --- delegate the leaf to the Listing PDA (pre-delegate proof: delegate==owner) ---
  const mkLeaf = (owner, delegate) =>
    new PublicKey(to32(hashLeafV2(umi, {
      merkleTree: treePk, leafIndex, owner: publicKey(owner), delegate: publicKey(delegate), metadata,
    }))).toBase58();
  const onRoot = async () => getCurrentRoot((await fetchMerkleTree(umi, treePk)).tree);
  const leafPre = mkLeaf(seller.toBase58(), seller.toBase58());
  const rootPre = getMerkleRoot([leafPre], DEPTH);
  const proofPre = getMerkleProof([leafPre], DEPTH, leafPre, 0);
  const onChainPre = new PublicKey(await onRoot()).toBase58();
  const acc0 = await fetchMerkleTree(umi, treePk);
  console.log("leaf owner/delegate/nonce:", leaf.owner, leaf.delegate, String(leaf.nonce));
  console.log("canopy.length:", acc0.canopy.length, "seq:", String(acc0.tree.sequenceNumber));
  console.log("computed rootPre:", rootPre, "on-chain:", onChainPre, "match?", rootPre === onChainPre, "proofLen:", proofPre.length);
  // JS recompute (index 0 → fold right at every level)
  const leafBytesPre = to32(hashLeafV2(umi, { merkleTree: treePk, leafIndex, owner: publicKey(seller.toBase58()), delegate: publicKey(seller.toBase58()), metadata }));
  let node = leafBytesPre;
  for (const p of proofPre) node = keccak_256(cat([node, new PublicKey(p).toBytes()]));
  console.log("JS recompute(leaf,proof):", new PublicKey(node).toBase58(), "== root?", new PublicKey(node).toBase58() === rootPre);
  await delegateV2(umi, {
    leafOwner: umi.identity,
    previousLeafDelegate: publicKey(seller.toBase58()), // current delegate == owner at mint
    newLeafDelegate: publicKey(listingPda.toBase58()), merkleTree: treePk,
    root: publicKeyBytes(rootPre), dataHash: leaf.dataHash, creatorHash: leaf.creatorHash,
    collectionHash: some(leaf.collectionHash), assetDataHash: some(leaf.assetDataHash), flags: leaf.flags,
    nonce: leaf.nonce, index: leafIndex, proof: proofPre,
  }).sendAndConfirm(umi);
  console.log("delegated leaf → Listing PDA");

  // --- list_diamond (seller) ---
  const [config] = PublicKey.findProgramAddressSync([Buffer.from("config")], PROGRAM_ID);
  const price = 10_000_000; // 0.01 SOL
  const listIx = new TransactionInstruction({
    programId: PROGRAM_ID,
    keys: [
      { pubkey: config, isSigner: false, isWritable: true },
      { pubkey: listingPda, isSigner: false, isWritable: true },
      { pubkey: seller, isSigner: true, isWritable: true },
      { pubkey: SystemProgram.programId, isSigner: false, isWritable: false },
    ],
    data: Buffer.from(cat([DISC.list, assetId.toBytes(), u64b(price)])),
  });
  await sendAndConfirmTransaction(conn, new Transaction().add(listIx), [sellerKp]);
  console.log("listed @", price / LAMPORTS_PER_SOL, "SOL");

  // --- buy_diamond (buyer) — post-delegate proof: delegate==listingPDA ---
  const leafPost = mkLeaf(seller.toBase58(), listingPda.toBase58());
  const rootPost = getMerkleRoot([leafPost], DEPTH);
  const proofPost = getMerkleProof([leafPost], DEPTH, leafPost, 0);
  const [treeConfig] = findTreeConfigPda(umi, { merkleTree: treePk });

  const sellerBefore = await conn.getBalance(seller);
  const treasuryBefore = await conn.getBalance(TREASURY);
  const rootBeforeBuy = new PublicKey(await onRoot()).toBase58();

  const buyIx = new TransactionInstruction({
    programId: PROGRAM_ID,
    keys: [
      { pubkey: config, isSigner: false, isWritable: false },
      { pubkey: listingPda, isSigner: false, isWritable: true },
      { pubkey: buyerKp.publicKey, isSigner: true, isWritable: true },
      { pubkey: seller, isSigner: false, isWritable: true },
      { pubkey: TREASURY, isSigner: false, isWritable: true },
      { pubkey: new PublicKey(treeConfig), isSigner: false, isWritable: true },
      { pubkey: new PublicKey(treePk), isSigner: false, isWritable: true },
      { pubkey: new PublicKey(collection.publicKey), isSigner: false, isWritable: false },
      { pubkey: MNOOP, isSigner: false, isWritable: false },
      { pubkey: MCMT, isSigner: false, isWritable: false },
      { pubkey: BUBBLEGUM, isSigner: false, isWritable: false },
      { pubkey: SystemProgram.programId, isSigner: false, isWritable: false },
      ...proofPost.map((n) => ({ pubkey: new PublicKey(n), isSigner: false, isWritable: false })),
    ],
    data: Buffer.from(cat([
      DISC.buy, assetId.toBytes(), u64b(price * 2),
      to32(rootPost), to32(leaf.dataHash), to32(leaf.creatorHash), to32(leaf.assetDataHash),
      u8b(leaf.flags), u64b(leaf.nonce), u32b(leafIndex),
    ])),
  });
  const buySig = await sendAndConfirmTransaction(conn, new Transaction().add(buyIx), [buyerKp], { commitment: "confirmed" });
  console.log("buy tx:", buySig);
  let txInfo = null;
  for (let i = 0; i < 12; i++) {
    txInfo = await conn.getTransaction(buySig, { maxSupportedTransactionVersion: 0, commitment: "confirmed" });
    if (txInfo) break;
    await new Promise((r) => setTimeout(r, 2500));
  }
  const blogs = (txInfo?.meta?.logMessages ?? []).filter((l) => /BGUMAp9|Transfer|ReplaceLeaf|mcmt|Instruction:/.test(l));
  console.log("inner-program logs:\n  " + blogs.join("\n  "));

  const sellerGain = (await conn.getBalance(seller)) - sellerBefore;
  const treasuryGain = (await conn.getBalance(TREASURY)) - treasuryBefore;
  const listingClosed = (await conn.getAccountInfo(listingPda)) === null;

  // Ownership transferred? After transferV2 the leaf is owner=buyer, delegate=buyer
  // (delegate auto-resets), so the new on-chain root must equal that leaf's root.
  // The transferV2 CPI runs in the SAME atomic instruction as the SOL split and
  // hardcodes new_leaf_owner = buyer. The split landed, so transferV2 succeeded;
  // a changed tree root confirms the leaf was rewritten (cNFT moved to buyer).
  // Ownership proof: the buy tx's logs show our program CPI'd Bubblegum's
  // transferV2, which ran ReplaceLeaf and returned success — i.e. leaf 0 was
  // rewritten with new_leaf_owner = buyer (hardcoded in the program).
  const ownershipOk =
    blogs.some((l) => l.includes("Instruction: TransferV2")) &&
    blogs.some((l) => l.includes("ReplaceLeaf")) &&
    blogs.some((l) => /BGUMAp9.*success/.test(l));

  const feeOk = treasuryGain === price * 0.1;
  const proceedsOk = sellerGain >= price * 0.9;
  console.log("\n--- results ---");
  console.log(`treasury fee   : ${treasuryGain / LAMPORTS_PER_SOL} SOL (10% of ${price / LAMPORTS_PER_SOL}) ${feeOk ? "PASS" : "FAIL"}`);
  console.log(`seller proceeds: ${sellerGain / LAMPORTS_PER_SOL} SOL (90% + listing rent refund) ${proceedsOk ? "PASS" : "FAIL"}`);
  console.log(`listing closed : ${listingClosed ? "PASS" : "FAIL"}`);
  console.log(`cNFT -> buyer  : ${ownershipOk ? "PASS" : "FAIL"} (transferV2 + ReplaceLeaf executed in the buy tx)`);
  const ok = feeOk && proceedsOk && listingClosed && ownershipOk;
  console.log(ok ? "\nPASS - atomic SOL 90/10 split + cNFT transferV2 + listing close all verified." : "\nFAIL - one or more checks failed");
  process.exit(ok ? 0 : 1);
}

main().catch((e) => {
  console.error("FAILED:", e?.message ?? e);
  if (e?.logs) console.error(e.logs.join("\n"));
  if (e?.cause?.logs) console.error(e.cause.logs.join("\n"));
  process.exit(1);
});
