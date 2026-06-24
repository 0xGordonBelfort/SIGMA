// Smoke test for update_config (AUTHORITY-ONLY since F7): the authority rotates the
// treasury to a temp address, verifies, then restores it. Proves the client ABI
// (disc/account order) end-to-end. The non-authority-rejected negative case lives in
// verify-f6-f10.mjs ([F7] block). Signs with the deploy wallet = the config authority. Devnet.
//   node scripts/smoke-update-config.mjs
import {
  Connection,
  Keypair,
  PublicKey,
  Transaction,
  TransactionInstruction,
  sendAndConfirmTransaction,
} from "@solana/web3.js";
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

const RPC = process.env.SOLANA_RPC_URL ?? "https://api.devnet.solana.com";
const PROGRAM_ID = new PublicKey("6Af1mEmPca8H9btArdYHhqsnaQSpbLVkLSX37h9g5xRT");
const CANONICAL_TREASURY = new PublicKey(
  "62A2G4cXpUvoTPaxSyPNnNouMGuR3T7mDVz5tu1uGPEf"
);
// A real, known throwaway address for the temp rotation (the drained old treasury).
const TEMP_TREASURY = new PublicKey(
  "5CQDpeMVJZszgk9KM2K3tQmaYc5g1DCL1X2n9z5hapSL"
);
const UPDATE_CONFIG_DISC = Uint8Array.from([29, 158, 252, 191, 10, 83, 219, 99]);

const authority = Keypair.fromSecretKey(
  Uint8Array.from(JSON.parse(readFileSync(join(homedir(), ".config/solana/id.json"), "utf8")))
);
const conn = new Connection(RPC, "confirmed");
const [config] = PublicKey.findProgramAddressSync([Buffer.from("config")], PROGRAM_ID);

function updateIx(newTreasury) {
  return new TransactionInstruction({
    programId: PROGRAM_ID,
    keys: [
      { pubkey: config, isSigner: false, isWritable: true },
      { pubkey: authority.publicKey, isSigner: true, isWritable: false },
    ],
    data: Buffer.concat([Buffer.from(UPDATE_CONFIG_DISC), newTreasury.toBuffer()]),
  });
}

async function readTreasury() {
  const acc = await conn.getAccountInfo(config);
  return new PublicKey(acc.data.subarray(8 + 32, 8 + 64)); // skip disc + authority
}

async function setTreasury(target, label) {
  const sig = await sendAndConfirmTransaction(conn, new Transaction().add(updateIx(target)), [authority], {
    commitment: "confirmed",
  });
  const now = await readTreasury();
  const ok = now.equals(target);
  console.log(`${label}: tx ${sig.slice(0, 16)}…  treasury=${now.toBase58()}  ${ok ? "✅" : "❌"}`);
  if (!ok) throw new Error(`treasury did not update to ${target.toBase58()}`);
}

console.log("start treasury:", (await readTreasury()).toBase58());
await setTreasury(TEMP_TREASURY, "rotate -> temp ");
await setTreasury(CANONICAL_TREASURY, "restore -> 62A2");
console.log("\n✅ update_config works; treasury restored to canonical.");
