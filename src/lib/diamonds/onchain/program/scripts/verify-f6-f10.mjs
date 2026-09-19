// Verify F6 (authority rotation), F7 (authority-only update_config), and F10 (min price
// guard) on the upgraded devnet program. F9 (listing_count → lifetime_listings) is a rename
// (byte-compatible, no behavior change) and F10's proof-bound / core_collection items are
// structural; this script exercises the behavior changes.
//   SOLANA_RPC_URL=<helius-devnet> node scripts/verify-f6-f10.mjs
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
const PROGRAM_ID = new PublicKey("7A5wqw7CV9frYKP6C9BY3xDKjJ33qv5w49TE4yT18o9J");
const COLL = "AAceUBrayQMx4TiVUBQNyrHfgXvMcJusJ3UYt5PZNqWd";
const BUBBLEGUM = new PublicKey("BGUMAp9Gq7iTEuizy4pqaxsTyUCBK68MDfK752saRPUY");
const MCMT = new PublicKey("mcmt6YrQEMKw8Mw43FmpRLmf7BqRnFMKmAcbxE3xkAW");
const MNOOP = new PublicKey("mnoopTCrg4p8ry25e4bcWA9XZjbNjMTfgYVGGEdRsf3");
const D_UPDATE_AUTH = Uint8Array.from([32, 46, 64, 28, 149, 75, 243, 88]);
const D_UPDATE_CONFIG = Uint8Array.from([29, 158, 252, 191, 10, 83, 219, 99]);
const D_LIST = Uint8Array.from([52, 1, 83, 183, 31, 146, 160, 231]);
const D_CANCEL = Uint8Array.from([41, 183, 50, 232, 230, 233, 157, 70]);

const kp = (p) => Keypair.fromSecretKey(Uint8Array.from(JSON.parse(readFileSync(p, "utf8"))));
const authKp = kp(join(homedir(), ".config/solana/id.json")); // config authority (2hBKiR6R since the 2026-09-13 key migration)
const otherKp = kp(process.env.DIAMONDS_KEYPAIR ?? join(homedir(), ".sigma-keys/diamonds-treasury-devnet.json")); // 3ZjdGtXA — owns diamonds; used as 2nd-authority + non-authority
const conn = new Connection(RPC, "confirmed");
const [CONFIG] = PublicKey.findProgramAddressSync([Buffer.from("config")], PROGRAM_ID);
const deriveListing = (a) => PublicKey.findProgramAddressSync([Buffer.from("listing"), a.toBuffer()], PROGRAM_ID)[0];
const to32 = (x) => (x instanceof Uint8Array ? Buffer.from(x) : Array.isArray(x) ? Buffer.from(x) : new PublicKey(x).toBuffer());
const u8 = (n) => Buffer.from([Number(n) & 0xff]);
const u32 = (n) => { const b = Buffer.alloc(4); b.writeUInt32LE(n >>> 0); return b; };
const u64 = (n) => { const b = Buffer.alloc(8); b.writeBigUInt64LE(BigInt(n)); return b; };
const budget = () => ComputeBudgetProgram.setComputeUnitLimit({ units: 400_000 });
const cfgAuthority = async () => new PublicKey((await conn.getAccountInfo(CONFIG)).data.subarray(8, 40));
const cfgTreasury = async () => new PublicKey((await conn.getAccountInfo(CONFIG)).data.subarray(40, 72));

const adminIx = (disc, arg32, signerPk) => new TransactionInstruction({
  programId: PROGRAM_ID,
  keys: [{ pubkey: CONFIG, isSigner: false, isWritable: true }, { pubkey: signerPk, isSigner: true, isWritable: false }],
  data: Buffer.concat([Buffer.from(disc), arg32.toBuffer()]),
});
const send = (ix, signer) => sendAndConfirmTransaction(conn, new Transaction().add(ix), [signer], { commitment: "confirmed" });
// Reverts for the RIGHT reason: require the expected program error in the logs/message,
// so an unrelated failure (RPC hiccup, no funds) can't make a negative test pass.
const reverts = async (fn, pattern) => {
  try { await fn(); return false; }
  catch (e) { return pattern.test((e?.logs ?? []).join(" ") + (e?.message ?? "")); }
};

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
    data: Buffer.concat([Buffer.from(D_LIST), assetId.toBuffer(), u64(price),
      to32(p.root), to32(p.dataHash), to32(p.creatorHash), to32(p.collection_hash ?? p.collectionHash),
      to32(p.asset_data_hash ?? p.assetDataHash), u8(p.flags ?? 0), u64(p.nonce), u32(Number(p.index))]),
  });
}

async function main() {
  const umi = createUmi(RPC).use(dasApi());
  umi.use(keypairIdentity(umi.eddsa.createKeypairFromSecretKey(otherKp.secretKey)));
  let pass = true;
  const A = authKp.publicKey, O = otherKp.publicKey;
  console.log("authority (Hmvhvx):", A.toBase58(), "\n2nd/non-auth (5CQDpe):", O.toBase58());
  if (!(await cfgAuthority()).equals(A)) throw new Error("precondition: config.authority must start as the deploy wallet");

  // ── F6: rotate A → O, back O → A, and a non-authority can't rotate ──────────
  console.log("\n[F6] authority rotation…");
  await send(adminIx(D_UPDATE_AUTH, O, A), authKp);
  const rotated = (await cfgAuthority()).equals(O);
  await send(adminIx(D_UPDATE_AUTH, A, O), otherKp); // rotate back, signed by the NEW authority O
  const restored = (await cfgAuthority()).equals(A);
  const rotBlocked = await reverts(() => send(adminIx(D_UPDATE_AUTH, O, O), otherKp), /Unauthorized/); // O is no longer authority
  const okF6 = rotated && restored && rotBlocked;
  console.log(`    A→O=${rotated} · O→A restored=${restored} · non-authority blocked=${rotBlocked} → ${okF6 ? "✓ PASS" : "✗ FAIL"}`);
  pass = pass && okF6;
  if (!restored) throw new Error("ABORT: authority not restored to A — fix before continuing");

  // ── F7: authority can update_config; a non-authority cannot (treasury included) ──
  console.log("\n[F7] update_config is authority-only…");
  const treasury = await cfgTreasury();
  await send(adminIx(D_UPDATE_CONFIG, treasury, A), authKp); // authority sets treasury → same (no-op, proves access)
  const authCanUpdate = (await cfgTreasury()).equals(treasury);
  const nonAuthBlocked = await reverts(() => send(adminIx(D_UPDATE_CONFIG, treasury, O), otherKp), /Unauthorized/); // O (a non-authority) blocked
  const okF7 = authCanUpdate && nonAuthBlocked;
  console.log(`    authority can update=${authCanUpdate} · non-authority blocked=${nonAuthBlocked} → ${okF7 ? "✓ PASS" : "✗ FAIL"}`);
  pass = pass && okF7;

  // ── F10: min-price guard rejects sub-MIN_PRICE; a normal list still works ────
  console.log("\n[F10] min-price guard + no-regression list…");
  const list = await umi.rpc.getAssetsByGroup({ groupKey: "collection", groupValue: publicKey(COLL), page: 1, limit: 50 });
  let assetId = null;
  for (const a of list.items) {
    if (a.ownership.owner !== O.toBase58()) continue;
    if (a.ownership.delegate && a.ownership.delegate !== O.toBase58()) continue;
    if (await conn.getAccountInfo(deriveListing(new PublicKey(a.id)))) continue;
    assetId = new PublicKey(a.id); console.log("    test diamond:", a.id, `(${a.content?.metadata?.name ?? ""})`); break;
  }
  if (!assetId) throw new Error("no unlisted treasury diamond available for the list test");
  const lowBlocked = await reverts(async () => {
    const ix = await listIx(umi, O, assetId, 500); // below MIN_PRICE_LAMPORTS (1000)
    await sendAndConfirmTransaction(conn, new Transaction().add(budget(), ix), [otherKp], { commitment: "confirmed" });
  }, /PriceBelowMinimum/);
  // normal list @ 0.02 then cancel (restore state)
  await sendAndConfirmTransaction(conn, new Transaction().add(budget(), await listIx(umi, O, assetId, 20_000_000)), [otherKp], { commitment: "confirmed" });
  const listed = !!(await conn.getAccountInfo(deriveListing(assetId)));
  const cancelIx = new TransactionInstruction({
    programId: PROGRAM_ID,
    keys: [
      { pubkey: deriveListing(assetId), isSigner: false, isWritable: true },
      { pubkey: O, isSigner: true, isWritable: true },
      { pubkey: SystemProgram.programId, isSigner: false, isWritable: false },
    ],
    data: Buffer.concat([Buffer.from(D_CANCEL), assetId.toBuffer()]),
  });
  await send(cancelIx, otherKp);
  const cancelled = (await conn.getAccountInfo(deriveListing(assetId))) === null;
  const okF10 = lowBlocked && listed && cancelled;
  console.log(`    sub-min list blocked=${lowBlocked} · normal list works=${listed} · cancel works=${cancelled} → ${okF10 ? "✓ PASS" : "✗ FAIL"}`);
  pass = pass && okF10;

  console.log(`\n${pass ? "✅ ALL CHECKS PASSED" : "❌ SOME CHECKS FAILED"} — F6/F7/F10 verified on devnet (F9 rename + F10 proof-bound = structural).`);
  process.exit(pass ? 0 : 1);
}
main().catch((e) => { console.error("FAILED:", e?.message ?? e); if (e?.logs) console.error(e.logs.join("\n")); process.exit(1); });
