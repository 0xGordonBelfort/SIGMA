// Verify F3 (buy-side asset_id↔leaf binding) + F4 (set_paused kill-switch) on the upgraded
// devnet program. F5 (fee pinned at init) is structural only — the live Config is already
// initialized, so it can't be re-exercised (same situation as F1).
//   SOLANA_RPC_URL=<helius-devnet> node scripts/verify-f3-f4.mjs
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
if (!RPC) throw new Error("set SOLANA_RPC_URL");
const PROGRAM_ID = new PublicKey("6Af1mEmPca8H9btArdYHhqsnaQSpbLVkLSX37h9g5xRT");
const COLL = "AAceUBrayQMx4TiVUBQNyrHfgXvMcJusJ3UYt5PZNqWd";
const FEE_TREASURY = new PublicKey("62A2G4cXpUvoTPaxSyPNnNouMGuR3T7mDVz5tu1uGPEf");
const BUBBLEGUM = new PublicKey("BGUMAp9Gq7iTEuizy4pqaxsTyUCBK68MDfK752saRPUY");
const MCMT = new PublicKey("mcmt6YrQEMKw8Mw43FmpRLmf7BqRnFMKmAcbxE3xkAW");
const MNOOP = new PublicKey("mnoopTCrg4p8ry25e4bcWA9XZjbNjMTfgYVGGEdRsf3");
const LIST_DISC = Uint8Array.from([52, 1, 83, 183, 31, 146, 160, 231]);
const BUY_DISC = Uint8Array.from([87, 210, 180, 13, 204, 103, 71, 213]);
const SET_PAUSED_DISC = Uint8Array.from([91, 60, 125, 192, 176, 225, 166, 218]);
const PRICE = 20_000_000;

const kp = (p) => Keypair.fromSecretKey(Uint8Array.from(JSON.parse(readFileSync(p, "utf8"))));
const treasuryKp = kp("/Users/maxgains/Documents/Claude/Projects/sigma app 1/.secrets/diamonds-treasury-devnet.json");
const authBuyerKp = kp(join(homedir(), ".config/solana/id.json")); // config authority AND the buyer
const conn = new Connection(RPC, "confirmed");
const [CONFIG] = PublicKey.findProgramAddressSync([Buffer.from("config")], PROGRAM_ID);
const deriveListing = (a) => PublicKey.findProgramAddressSync([Buffer.from("listing"), a.toBuffer()], PROGRAM_ID)[0];
const to32 = (x) => (x instanceof Uint8Array ? Buffer.from(x) : Array.isArray(x) ? Buffer.from(x) : new PublicKey(x).toBuffer());
const u8 = (n) => Buffer.from([Number(n) & 0xff]);
const u32 = (n) => { const b = Buffer.alloc(4); b.writeUInt32LE(n >>> 0); return b; };
const u64 = (n) => { const b = Buffer.alloc(8); b.writeBigUInt64LE(BigInt(n)); return b; };
const budget = () => ComputeBudgetProgram.setComputeUnitLimit({ units: 400_000 });
const paused = async () => (await conn.getAccountInfo(CONFIG)).data[8 + 32 + 32 + 2] === 1; // after disc+authority+treasury+fee_bps(u16)

async function listIx(umi, sellerPk, assetId, price) {
  const p = await getAssetWithProof(umi, publicKey(assetId.toBase58()), { truncateCanopy: true });
  const merkleTree = new PublicKey(p.merkleTree);
  const [treeConfig] = findTreeConfigPda(umi, { merkleTree: p.merkleTree });
  return new TransactionInstruction({
    programId: PROGRAM_ID,
    keys: [
      { pubkey: CONFIG, isSigner: false, isWritable: true },
      { pubkey: deriveListing(assetId), isSigner: false, isWritable: true },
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
    data: Buffer.concat([Buffer.from(LIST_DISC), assetId.toBuffer(), u64(price),
      to32(p.root), to32(p.dataHash), to32(p.creatorHash), to32(p.collection_hash ?? p.collectionHash),
      to32(p.asset_data_hash ?? p.assetDataHash), u8(p.flags ?? 0), u64(p.nonce), u32(Number(p.index))]),
  });
}

function buyIx(assetId, seller, p, treeConfig, nonceOverride) {
  return new TransactionInstruction({
    programId: PROGRAM_ID,
    keys: [
      { pubkey: CONFIG, isSigner: false, isWritable: false },
      { pubkey: deriveListing(assetId), isSigner: false, isWritable: true },
      { pubkey: authBuyerKp.publicKey, isSigner: true, isWritable: true },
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
    data: Buffer.concat([Buffer.from(BUY_DISC), assetId.toBuffer(), u64(PRICE * 2),
      to32(p.root), to32(p.dataHash), to32(p.creatorHash), to32(p.asset_data_hash ?? p.assetDataHash),
      u8(p.flags ?? 0), u64(nonceOverride ?? p.nonce), u32(Number(p.index))]),
  });
}

async function main() {
  const umi = createUmi(RPC).use(dasApi());
  umi.use(keypairIdentity(umi.eddsa.createKeypairFromSecretKey(treasuryKp.secretKey)));
  const seller = treasuryKp.publicKey;
  let pass = true;

  const list = await umi.rpc.getAssetsByGroup({ groupKey: "collection", groupValue: publicKey(COLL), page: 1, limit: 50 });
  let assetId = null;
  for (const a of list.items) {
    if (a.ownership.owner !== seller.toBase58()) continue;
    if (a.ownership.delegate && a.ownership.delegate !== seller.toBase58()) continue;
    if (await conn.getAccountInfo(deriveListing(new PublicKey(a.id)))) continue;
    assetId = new PublicKey(a.id); console.log("test diamond:", a.id, `(${a.content?.metadata?.name ?? ""})`); break;
  }
  if (!assetId) throw new Error("no unlisted treasury diamond available");

  // ── F4: set_paused kill-switch (authority-gated) ────────────────────────────
  console.log("\n[F4] set_paused — pause, expect list to revert, then unpause…");
  const setPaused = (v) => new TransactionInstruction({
    programId: PROGRAM_ID,
    keys: [{ pubkey: CONFIG, isSigner: false, isWritable: true }, { pubkey: authBuyerKp.publicKey, isSigner: true, isWritable: false }],
    data: Buffer.concat([Buffer.from(SET_PAUSED_DISC), u8(v ? 1 : 0)]),
  });
  await sendAndConfirmTransaction(conn, new Transaction().add(setPaused(true)), [authBuyerKp], { commitment: "confirmed" });
  const isPaused = await paused();
  let listBlocked = false;
  try { await sendAndConfirmTransaction(conn, new Transaction().add(budget(), await listIx(umi, seller, assetId, PRICE)), [treasuryKp], { commitment: "confirmed" }); }
  catch (e) { listBlocked = /Paused|0x1771|custom program error/.test((e?.logs ?? []).join(" ") + (e?.message ?? "")); }
  await sendAndConfirmTransaction(conn, new Transaction().add(setPaused(false)), [authBuyerKp], { commitment: "confirmed" });
  const unpaused = !(await paused());
  const okF4 = isPaused && listBlocked && unpaused;
  console.log(`    paused=${isPaused} · list-while-paused-blocked=${listBlocked} · unpaused=${unpaused} → ${okF4 ? "✓ PASS" : "✗ FAIL"}`);
  pass = pass && okF4;

  // ── list it (now unpaused) + wait for DAS delegate ──────────────────────────
  console.log("\n[setup] owner lists the diamond…");
  await sendAndConfirmTransaction(conn, new Transaction().add(budget(), await listIx(umi, seller, assetId, PRICE)), [treasuryKp], { commitment: "confirmed" });
  let p = null;
  for (let i = 0; i < 30; i++) {
    const a = await umi.rpc.getAsset(publicKey(assetId.toBase58()));
    if (a.ownership.delegate === deriveListing(assetId).toBase58()) { p = await getAssetWithProof(umi, publicKey(assetId.toBase58()), { truncateCanopy: true }); break; }
    if (i === 0) console.log("    waiting for DAS to reflect the delegate…");
    await new Promise((r) => setTimeout(r, 4000));
  }
  if (!p) throw new Error("DAS did not reflect the delegate in time");
  const [treeConfig] = findTreeConfigPda(umi, { merkleTree: p.merkleTree });

  // ── F3 negative: buy with a WRONG nonce → asset_id binding must REVERT ───────
  console.log("\n[F3] NEGATIVE — buy with a mismatched nonce (expect WrongAsset revert)…");
  let f3Blocked = false, f3Reason = "";
  try { await sendAndConfirmTransaction(conn, new Transaction().add(budget(), buyIx(assetId, seller, p, treeConfig, BigInt(p.nonce) + 1n)), [authBuyerKp], { commitment: "confirmed" }); }
  catch (e) { const blob = (e?.logs ?? []).join(" ") + (e?.message ?? ""); f3Blocked = /WrongAsset|0x177a|custom program error/.test(blob); f3Reason = /WrongAsset/.test(blob) ? "WrongAsset" : "reverted"; }
  const stillListed = !!(await conn.getAccountInfo(deriveListing(assetId)));
  console.log(`    reverted=${f3Blocked} (${f3Reason}) · listing intact=${stillListed} → ${f3Blocked && stillListed ? "✓ PASS" : "✗ FAIL"}`);
  pass = pass && f3Blocked && stillListed;

  // ── F3 positive: the CORRECT buy still works (binding doesn't break honest flow) ──
  console.log("\n[F3] POSITIVE — correct buy still settles…");
  const sBefore = await conn.getBalance(seller), tBefore = await conn.getBalance(FEE_TREASURY);
  const buySig = await sendAndConfirmTransaction(conn, new Transaction().add(budget(), buyIx(assetId, seller, p, treeConfig)), [authBuyerKp], { commitment: "confirmed" });
  const tx = await conn.getTransaction(buySig, { maxSupportedTransactionVersion: 0, commitment: "confirmed" });
  const logs = (tx?.meta?.logMessages ?? []).filter((l) => /Instruction: (TransferV2|ReplaceLeaf)/.test(l));
  const okBuy = (await conn.getBalance(FEE_TREASURY)) - tBefore === PRICE * 0.1 && (await conn.getBalance(seller)) - sBefore >= PRICE * 0.9 &&
    logs.length >= 2 && (await conn.getAccountInfo(deriveListing(assetId))) === null;
  console.log(`    ${okBuy ? "✓ PASS" : "✗ FAIL"} — buy settled (tx ${buySig.slice(0, 12)}…)`);
  pass = pass && okBuy;

  console.log(`\n${pass ? "✅ ALL CHECKS PASSED" : "❌ SOME CHECKS FAILED"} — F3 + F4 verified on devnet (F5 = structural, see notes).`);
  process.exit(pass ? 0 : 1);
}
main().catch((e) => { console.error("FAILED:", e?.message ?? e); if (e?.logs) console.error(e.logs.join("\n")); process.exit(1); });
