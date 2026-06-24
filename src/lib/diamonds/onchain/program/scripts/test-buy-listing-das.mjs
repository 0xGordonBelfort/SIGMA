// Close the loop: buy a REAL on-chain listing on devnet via DAS (the exact path
// the UI buy uses — getAssetWithProof for the proof). Finds a listed treasury
// diamond, polls DAS until it reflects the delegate (Listing PDA), then the
// deploy wallet buys it. Asserts the 90/10 split + transferV2.
//   SOLANA_RPC_URL=<helius-devnet> node scripts/test-buy-listing-das.mjs
import { createUmi } from "@metaplex-foundation/umi-bundle-defaults";
import { publicKey } from "@metaplex-foundation/umi";
import { dasApi } from "@metaplex-foundation/digital-asset-standard-api";
import { getAssetWithProof, findTreeConfigPda } from "@metaplex-foundation/mpl-bubblegum";
import {
  Connection, Keypair, PublicKey, SystemProgram, Transaction,
  TransactionInstruction, ComputeBudgetProgram, sendAndConfirmTransaction, LAMPORTS_PER_SOL,
} from "@solana/web3.js";
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

const RPC = process.env.SOLANA_RPC_URL;
const PROGRAM_ID = new PublicKey("6Af1mEmPca8H9btArdYHhqsnaQSpbLVkLSX37h9g5xRT");
const COLL = "AAceUBrayQMx4TiVUBQNyrHfgXvMcJusJ3UYt5PZNqWd";
const TREASURY = new PublicKey("62A2G4cXpUvoTPaxSyPNnNouMGuR3T7mDVz5tu1uGPEf");
const BUBBLEGUM = new PublicKey("BGUMAp9Gq7iTEuizy4pqaxsTyUCBK68MDfK752saRPUY");
const MCMT = new PublicKey("mcmt6YrQEMKw8Mw43FmpRLmf7BqRnFMKmAcbxE3xkAW");
const MNOOP = new PublicKey("mnoopTCrg4p8ry25e4bcWA9XZjbNjMTfgYVGGEdRsf3");
const BUY_DISC = Uint8Array.from([87, 210, 180, 13, 204, 103, 71, 213]);

const buyerKp = Keypair.fromSecretKey(Uint8Array.from(JSON.parse(readFileSync(join(homedir(), ".config/solana/id.json"), "utf8"))));
const conn = new Connection(RPC, "confirmed");
const deriveListing = (assetId) => PublicKey.findProgramAddressSync([Buffer.from("listing"), assetId.toBuffer()], PROGRAM_ID)[0];
const to32 = (x) => (x instanceof Uint8Array ? x : new PublicKey(x).toBytes());
const u8 = (n) => Uint8Array.of(Number(n) & 0xff);
const u32 = (n) => { const b = new Uint8Array(4); new DataView(b.buffer).setUint32(0, n >>> 0, true); return b; };
const u64 = (n) => { const b = new Uint8Array(8); new DataView(b.buffer).setBigUint64(0, BigInt(n), true); return b; };
const cat = (a) => { const o = new Uint8Array(a.reduce((s, x) => s + x.length, 0)); let p = 0; for (const x of a) { o.set(x, p); p += x.length; } return o; };

async function main() {
  const umi = createUmi(RPC).use(dasApi());

  // Find a listed diamond: a collection asset whose Listing PDA exists on-chain.
  const list = await umi.rpc.getAssetsByGroup({ groupKey: "collection", groupValue: publicKey(COLL), page: 1, limit: 50 });
  let assetId = null, listing = null, listingPda = null;
  for (const a of list.items) {
    const pda = deriveListing(new PublicKey(a.id));
    const acc = await conn.getAccountInfo(pda);
    if (acc) { assetId = new PublicKey(a.id); listingPda = pda; listing = acc; break; }
  }
  if (!assetId) throw new Error("no listed diamond found — run test-list-das.mjs first");
  const seller = new PublicKey(listing.data.subarray(40, 72));
  const price = Number(listing.data.readBigUInt64LE(72));
  console.log("buying:", assetId.toBase58(), "from seller", seller.toBase58(), "@", price / LAMPORTS_PER_SOL, "SOL");
  console.log("buyer :", buyerKp.publicKey.toBase58());

  // Poll DAS until it reflects the delegate (= Listing PDA), i.e. has re-indexed
  // the listing's delegateV2 — otherwise getAssetWithProof returns a stale proof.
  let p = null;
  for (let i = 0; i < 30; i++) {
    const asset = await umi.rpc.getAsset(publicKey(assetId.toBase58()));
    if (asset.ownership.delegate === listingPda.toBase58()) {
      p = await getAssetWithProof(umi, publicKey(assetId.toBase58()), { truncateCanopy: true });
      break;
    }
    if (i === 0) console.log("waiting for DAS to index the listing's delegate…");
    await new Promise((r) => setTimeout(r, 4000));
  }
  if (!p) throw new Error("DAS did not reflect the delegate in time (indexing lag)");
  console.log("DAS reflects delegate → building buy");

  const [treeConfig] = findTreeConfigPda(umi, { merkleTree: p.merkleTree });
  const [config] = PublicKey.findProgramAddressSync([Buffer.from("config")], PROGRAM_ID);
  const sellerBefore = await conn.getBalance(seller);
  const treasuryBefore = await conn.getBalance(TREASURY);

  const buyIx = new TransactionInstruction({
    programId: PROGRAM_ID,
    keys: [
      { pubkey: config, isSigner: false, isWritable: false },
      { pubkey: listingPda, isSigner: false, isWritable: true },
      { pubkey: buyerKp.publicKey, isSigner: true, isWritable: true },
      { pubkey: seller, isSigner: false, isWritable: true },
      { pubkey: TREASURY, isSigner: false, isWritable: true },
      { pubkey: new PublicKey(treeConfig), isSigner: false, isWritable: true },
      { pubkey: new PublicKey(p.merkleTree), isSigner: false, isWritable: true },
      { pubkey: new PublicKey(COLL), isSigner: false, isWritable: false },
      { pubkey: MNOOP, isSigner: false, isWritable: false },
      { pubkey: MCMT, isSigner: false, isWritable: false },
      { pubkey: BUBBLEGUM, isSigner: false, isWritable: false },
      { pubkey: SystemProgram.programId, isSigner: false, isWritable: false },
      ...p.proof.map((n) => ({ pubkey: new PublicKey(n), isSigner: false, isWritable: false })),
    ],
    data: Buffer.from(cat([
      BUY_DISC, assetId.toBytes(), u64(price * 2),
      to32(p.root), to32(p.dataHash), to32(p.creatorHash), to32(p.asset_data_hash),
      u8(p.flags ?? 0), u64(p.nonce), u32(p.index),
    ])),
  });
  const sig = await sendAndConfirmTransaction(
    conn,
    new Transaction().add(ComputeBudgetProgram.setComputeUnitLimit({ units: 400_000 }), buyIx),
    [buyerKp], { commitment: "confirmed" }
  );
  console.log("buy tx:", sig);
  const tx = await conn.getTransaction(sig, { maxSupportedTransactionVersion: 0, commitment: "confirmed" });
  const logs = (tx?.meta?.logMessages ?? []).filter((l) => /Instruction: (BuyDiamond|TransferV2|ReplaceLeaf)/.test(l));
  console.log("  " + logs.join("\n  "));

  const sellerGain = (await conn.getBalance(seller)) - sellerBefore;
  const treasuryGain = (await conn.getBalance(TREASURY)) - treasuryBefore;
  const transferRan = logs.some((l) => l.includes("TransferV2")) && logs.some((l) => l.includes("ReplaceLeaf"));
  console.log("seller   +", sellerGain / LAMPORTS_PER_SOL, "SOL (expect +", (price * 0.9) / LAMPORTS_PER_SOL, ")");
  console.log("treasury +", treasuryGain / LAMPORTS_PER_SOL, "SOL (expect +", (price * 0.1) / LAMPORTS_PER_SOL, ")");
  const ok = treasuryGain === price * 0.1 && sellerGain >= price * 0.9 && transferRan && (await conn.getAccountInfo(listingPda)) === null;
  console.log(ok ? "\nPASS - real listing bought via DAS: 90/10 split + cNFT transferV2 + listing closed." : "\nFAIL - see above");
  process.exit(ok ? 0 : 1);
}

main().catch((e) => {
  console.error("FAILED:", e?.message ?? e);
  if (e?.logs) console.error(e.logs.join("\n"));
  process.exit(1);
});
