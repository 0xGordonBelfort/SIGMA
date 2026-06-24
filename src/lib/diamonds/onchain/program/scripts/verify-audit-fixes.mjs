// End-to-end verification of the F1/F2 settlement-audit fixes on the UPGRADED devnet
// program. Three checks against a real treasury-owned diamond:
//   1. NEGATIVE (F2): a non-owner's list_diamond must REVERT (the in-program delegateV2
//      CPI proves ownership, so a wallet that doesn't own the leaf can't list).
//   2. POSITIVE list: the owner (treasury) lists via the new single-ix flow → succeeds;
//      DAS then reflects the leaf delegate == Listing PDA.
//   3. BUY: the buyer settles it → 90/10 SOL split + cNFT transferV2 + listing closes.
//   SOLANA_RPC_URL=<helius-devnet> node scripts/verify-audit-fixes.mjs
import { createUmi } from "@metaplex-foundation/umi-bundle-defaults";
import { keypairIdentity, publicKey } from "@metaplex-foundation/umi";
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
if (!RPC) throw new Error("set SOLANA_RPC_URL (a Helius devnet DAS RPC)");
const PROGRAM_ID = new PublicKey("6Af1mEmPca8H9btArdYHhqsnaQSpbLVkLSX37h9g5xRT");
const COLL = "AAceUBrayQMx4TiVUBQNyrHfgXvMcJusJ3UYt5PZNqWd";
const FEE_TREASURY = new PublicKey("62A2G4cXpUvoTPaxSyPNnNouMGuR3T7mDVz5tu1uGPEf");
const BUBBLEGUM = new PublicKey("BGUMAp9Gq7iTEuizy4pqaxsTyUCBK68MDfK752saRPUY");
const MCMT = new PublicKey("mcmt6YrQEMKw8Mw43FmpRLmf7BqRnFMKmAcbxE3xkAW");
const MNOOP = new PublicKey("mnoopTCrg4p8ry25e4bcWA9XZjbNjMTfgYVGGEdRsf3");
const LIST_DISC = Uint8Array.from([52, 1, 83, 183, 31, 146, 160, 231]);
const BUY_DISC = Uint8Array.from([87, 210, 180, 13, 204, 103, 71, 213]);
const PRICE = 20_000_000; // 0.02 SOL

const kp = (p) => Keypair.fromSecretKey(Uint8Array.from(JSON.parse(readFileSync(p, "utf8"))));
const treasuryKp = kp("/Users/maxgains/Documents/Claude/Projects/sigma app 1/.secrets/diamonds-treasury-devnet.json");
const buyerKp = kp(join(homedir(), ".config/solana/id.json")); // deploy wallet = a non-owner of treasury diamonds
const conn = new Connection(RPC, "confirmed");

const [CONFIG] = PublicKey.findProgramAddressSync([Buffer.from("config")], PROGRAM_ID);
const deriveListing = (a) => PublicKey.findProgramAddressSync([Buffer.from("listing"), a.toBuffer()], PROGRAM_ID)[0];
const to32 = (x) => (x instanceof Uint8Array ? Buffer.from(x) : Array.isArray(x) ? Buffer.from(x) : new PublicKey(x).toBuffer());
const u8 = (n) => Buffer.from([Number(n) & 0xff]);
const u32 = (n) => { const b = Buffer.alloc(4); b.writeUInt32LE(n >>> 0); return b; };
const u64 = (n) => { const b = Buffer.alloc(8); b.writeBigUInt64LE(BigInt(n)); return b; };
const budget = () => ComputeBudgetProgram.setComputeUnitLimit({ units: 400_000 });

// Build the new list_diamond(asset_id, price, delegate_args) instruction. `sellerPk` is
// the signer recorded as seller; the in-program delegateV2 will only succeed if sellerPk
// actually owns the leaf.
async function buildListIx(umi, sellerPk, assetId, price) {
  const p = await getAssetWithProof(umi, publicKey(assetId.toBase58()), { truncateCanopy: true });
  const merkleTree = new PublicKey(p.merkleTree);
  const [treeConfig] = findTreeConfigPda(umi, { merkleTree: p.merkleTree });
  const listingPda = deriveListing(assetId);
  const data = Buffer.concat([
    Buffer.from(LIST_DISC), assetId.toBuffer(), u64(price),
    to32(p.root), to32(p.dataHash), to32(p.creatorHash),
    to32(p.collection_hash ?? p.collectionHash), to32(p.asset_data_hash ?? p.assetDataHash),
    u8(p.flags ?? 0), u64(p.nonce), u32(Number(p.index)),
  ]);
  const ix = new TransactionInstruction({
    programId: PROGRAM_ID,
    keys: [
      { pubkey: CONFIG, isSigner: false, isWritable: true },
      { pubkey: listingPda, isSigner: false, isWritable: true },
      { pubkey: sellerPk, isSigner: true, isWritable: true },
      { pubkey: new PublicKey(treeConfig), isSigner: false, isWritable: true },
      { pubkey: merkleTree, isSigner: false, isWritable: true },
      { pubkey: new PublicKey(p.leafDelegate), isSigner: false, isWritable: false },
      { pubkey: MNOOP, isSigner: false, isWritable: false },
      { pubkey: MCMT, isSigner: false, isWritable: false },
      { pubkey: BUBBLEGUM, isSigner: false, isWritable: false },
      { pubkey: SystemProgram.programId, isSigner: false, isWritable: false },
      ...p.proof.map((n) => ({ pubkey: new PublicKey(n), isSigner: false, isWritable: false })),
    ],
    data,
  });
  return { ix, listingPda };
}

async function main() {
  const umi = createUmi(RPC).use(dasApi());
  umi.use(keypairIdentity(umi.eddsa.createKeypairFromSecretKey(treasuryKp.secretKey)));
  const seller = treasuryKp.publicKey;
  console.log("seller (treasury):", seller.toBase58());
  console.log("buyer/non-owner  :", buyerKp.publicKey.toBase58());

  // Pick a treasury-owned, UNLISTED, un-delegated diamond.
  const list = await umi.rpc.getAssetsByGroup({ groupKey: "collection", groupValue: publicKey(COLL), page: 1, limit: 50 });
  let assetId = null;
  for (const a of list.items) {
    if (a.ownership.owner !== seller.toBase58()) continue;
    if (a.ownership.delegate && a.ownership.delegate !== seller.toBase58()) continue; // skip already-delegated/listed
    const pda = deriveListing(new PublicKey(a.id));
    if (await conn.getAccountInfo(pda)) continue; // skip if a Listing PDA already exists
    assetId = new PublicKey(a.id);
    console.log("\ntest diamond:", a.id, `(${a.content?.metadata?.name ?? ""})`);
    break;
  }
  if (!assetId) throw new Error("no unlisted treasury-owned diamond available");
  const listingPda = deriveListing(assetId);

  let pass = true;

  // ── 1. NEGATIVE: a non-owner tries to list it → must REVERT. ────────────────
  console.log("\n[1] NEGATIVE — non-owner lists (expect revert)…");
  try {
    const { ix } = await buildListIx(umi, buyerKp.publicKey, assetId, PRICE);
    await sendAndConfirmTransaction(conn, new Transaction().add(budget(), ix), [buyerKp], { commitment: "confirmed" });
    console.log("    ✗ FAIL — non-owner list SUCCEEDED (should have reverted)");
    pass = false;
  } catch {
    const leaked = await conn.getAccountInfo(listingPda);
    if (leaked) { console.log("    ✗ FAIL — reverted but a Listing PDA was left behind"); pass = false; }
    else console.log("    ✓ PASS — non-owner list reverted, no Listing PDA created");
  }

  // ── 2. POSITIVE: the owner lists it → must succeed. ─────────────────────────
  console.log("\n[2] POSITIVE — owner lists via the new single-ix flow…");
  const { ix: listIx } = await buildListIx(umi, seller, assetId, PRICE);
  const listSig = await sendAndConfirmTransaction(conn, new Transaction().add(budget(), listIx), [treasuryKp], { commitment: "confirmed" });
  const listingAcc = await conn.getAccountInfo(listingPda);
  const okList = !!listingAcc && new PublicKey(listingAcc.data.subarray(40, 72)).equals(seller) &&
    Number(listingAcc.data.readBigUInt64LE(72)) === PRICE;
  console.log(`    ${okList ? "✓ PASS" : "✗ FAIL"} — listing created @ ${PRICE / LAMPORTS_PER_SOL} SOL (tx ${listSig.slice(0, 12)}…)`);
  pass = pass && okList;

  // ── 3. BUY: poll DAS for the delegate, then buy → split + transfer + close. ──
  console.log("\n[3] BUY — wait for DAS to index the delegate, then buy…");
  let p = null;
  for (let i = 0; i < 30; i++) {
    const asset = await umi.rpc.getAsset(publicKey(assetId.toBase58()));
    if (asset.ownership.delegate === listingPda.toBase58()) { p = await getAssetWithProof(umi, publicKey(assetId.toBase58()), { truncateCanopy: true }); break; }
    if (i === 0) console.log("    waiting for DAS to reflect the listing's delegate…");
    await new Promise((r) => setTimeout(r, 4000));
  }
  if (!p) throw new Error("DAS did not reflect the delegate in time (indexing lag)");
  const [treeConfig] = findTreeConfigPda(umi, { merkleTree: p.merkleTree });
  const sellerBefore = await conn.getBalance(seller);
  const treasuryBefore = await conn.getBalance(FEE_TREASURY);
  const buyIx = new TransactionInstruction({
    programId: PROGRAM_ID,
    keys: [
      { pubkey: CONFIG, isSigner: false, isWritable: false },
      { pubkey: listingPda, isSigner: false, isWritable: true },
      { pubkey: buyerKp.publicKey, isSigner: true, isWritable: true },
      { pubkey: seller, isSigner: false, isWritable: true },
      { pubkey: FEE_TREASURY, isSigner: false, isWritable: true },
      { pubkey: new PublicKey(treeConfig), isSigner: false, isWritable: true },
      { pubkey: new PublicKey(p.merkleTree), isSigner: false, isWritable: true },
      { pubkey: new PublicKey(COLL), isSigner: false, isWritable: false },
      { pubkey: MNOOP, isSigner: false, isWritable: false },
      { pubkey: MCMT, isSigner: false, isWritable: false },
      { pubkey: BUBBLEGUM, isSigner: false, isWritable: false },
      { pubkey: SystemProgram.programId, isSigner: false, isWritable: false },
      ...p.proof.map((n) => ({ pubkey: new PublicKey(n), isSigner: false, isWritable: false })),
    ],
    data: Buffer.concat([
      Buffer.from(BUY_DISC), assetId.toBuffer(), u64(PRICE * 2),
      to32(p.root), to32(p.dataHash), to32(p.creatorHash), to32(p.asset_data_hash ?? p.assetDataHash),
      u8(p.flags ?? 0), u64(p.nonce), u32(Number(p.index)),
    ]),
  });
  const buySig = await sendAndConfirmTransaction(conn, new Transaction().add(budget(), buyIx), [buyerKp], { commitment: "confirmed" });
  const tx = await conn.getTransaction(buySig, { maxSupportedTransactionVersion: 0, commitment: "confirmed" });
  const logs = (tx?.meta?.logMessages ?? []).filter((l) => /Instruction: (BuyDiamond|TransferV2|ReplaceLeaf)/.test(l));
  const sellerGain = (await conn.getBalance(seller)) - sellerBefore;
  const treasuryGain = (await conn.getBalance(FEE_TREASURY)) - treasuryBefore;
  const transferRan = logs.some((l) => l.includes("TransferV2")) && logs.some((l) => l.includes("ReplaceLeaf"));
  const closed = (await conn.getAccountInfo(listingPda)) === null;
  const newOwner = (await umi.rpc.getAsset(publicKey(assetId.toBase58()))).ownership.owner;
  const okBuy = treasuryGain === PRICE * 0.1 && sellerGain >= PRICE * 0.9 && transferRan && closed && newOwner === buyerKp.publicKey.toBase58();
  console.log(`    treasury +${treasuryGain / LAMPORTS_PER_SOL} SOL (expect ${PRICE * 0.1 / LAMPORTS_PER_SOL}) · seller +${sellerGain / LAMPORTS_PER_SOL} (expect ≥${PRICE * 0.9 / LAMPORTS_PER_SOL})`);
  console.log(`    transferV2+replaceLeaf=${transferRan} · listing closed=${closed} · new owner==buyer=${newOwner === buyerKp.publicKey.toBase58()}`);
  console.log(`    ${okBuy ? "✓ PASS" : "✗ FAIL"} — buy settled (tx ${buySig.slice(0, 12)}…)`);
  pass = pass && okBuy;

  console.log(`\n${pass ? "✅ ALL CHECKS PASSED" : "❌ SOME CHECKS FAILED"} — F1/F2 verified on the upgraded devnet program.`);
  process.exit(pass ? 0 : 1);
}

main().catch((e) => { console.error("FAILED:", e?.message ?? e); if (e?.logs) console.error(e.logs.join("\n")); process.exit(1); });
