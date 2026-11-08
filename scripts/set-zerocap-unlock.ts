/**
 * set-zerocap-unlock.ts — retune sigma_zerocap's ZeroCapConfig
 * (`set_unlock`): the unlock threshold in lamports of FDV, the hold window and
 * the challenge band. Affects grants recorded FROM NOW ON only — every existing
 * grant keeps the values `record_grant` stamped into it.
 *
 * The chain has no SOL/USD rate (docs/zero-capital-launch-2026-11-06.md F3), so
 * the dollar target lives in the operator's head and in UNLOCK_MCAP_USD
 * (src/lib/zerocap/constants.ts — display only). This script turns that target
 * into lamports at a rate the operator passes, prints what it will write, and
 * sends only with --execute. Signer = `ZeroCapConfig.authority` (has_one; the
 * deploy wallet on devnet).
 *
 * Usage (dry run):
 *   SOLANA_RPC_URL=<rpc> NEXT_PUBLIC_SIGMA_ZEROCAP_PROGRAM_ID=<id> \
 *   ZEROCAP_AUTHORITY_KEYPAIR=~/.sigma-keys/deploy-wallet-id.json \
 *     tsx scripts/set-zerocap-unlock.ts --usd 30000 --sol-usd 88.55
 *   … --lamports 338791643139                 # or give the lamport figure directly
 *   … --window 3600 --band 1000               # default: keep the on-chain values
 *   … --execute                               # send it
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  Connection,
  Keypair,
  PublicKey,
  Transaction,
  TransactionInstruction,
  sendAndConfirmTransaction,
} from "@solana/web3.js";
import { decodeZeroCapConfigAccount, isZerocapProgramConfigured, zerocapConfigPda, zerocapProgramId } from "../src/lib/zerocap/pda";
import { instructionDiscriminator } from "../src/lib/solana/programs";

const RPC = process.env.SOLANA_RPC_URL;
if (!RPC) {
  console.error("set-zerocap-unlock: SOLANA_RPC_URL is required (no localhost default: this is an operator action).");
  process.exit(1);
}
if (!isZerocapProgramConfigured()) {
  console.error("set-zerocap-unlock: NEXT_PUBLIC_SIGMA_ZEROCAP_PROGRAM_ID is required.");
  process.exit(1);
}

const argv = process.argv.slice(2);
const EXECUTE = argv.includes("--execute");
function flag(name: string): string | undefined {
  const i = argv.indexOf(`--${name}`);
  return i >= 0 ? argv[i + 1] : undefined;
}

function loadAuthority(): Keypair {
  const raw = process.env.ZEROCAP_AUTHORITY_KEYPAIR?.trim();
  if (!raw) {
    console.error(
      "set-zerocap-unlock: ZEROCAP_AUTHORITY_KEYPAIR must be the PATH of the keypair that is ZeroCapConfig.authority. No id.json fallback."
    );
    process.exit(1);
  }
  const file = raw.startsWith("~") ? path.join(os.homedir(), raw.slice(1)) : raw;
  return Keypair.fromSecretKey(Uint8Array.from(JSON.parse(fs.readFileSync(file, "utf8"))));
}

/** set_unlock(u64 · i64 · u16), little-endian after the 8-byte discriminator. */
function buildSetUnlockInstruction(
  authority: PublicKey,
  unlock: bigint,
  windowSeconds: bigint,
  bandBps: number
): TransactionInstruction {
  const data = Buffer.alloc(8 + 8 + 8 + 2);
  Buffer.from(instructionDiscriminator("set_unlock")).copy(data, 0);
  data.writeBigUInt64LE(unlock, 8);
  data.writeBigInt64LE(windowSeconds, 16);
  data.writeUInt16LE(bandBps, 24);
  return new TransactionInstruction({
    programId: zerocapProgramId(),
    keys: [
      { pubkey: authority, isSigner: true, isWritable: false },
      { pubkey: zerocapConfigPda(), isSigner: false, isWritable: true },
    ],
    data,
  });
}

async function main() {
  const connection = new Connection(RPC!, "confirmed");
  const authority = loadAuthority();
  const config = zerocapConfigPda();
  const before = await connection.getAccountInfo(config, "confirmed");
  const cur = before ? decodeZeroCapConfigAccount(before.data) : null;
  if (!cur) {
    console.error(`ZeroCapConfig ${config.toBase58()} is absent or undecodable on this cluster — initialize_config first.`);
    process.exit(1);
  }
  console.log(`program            ${zerocapProgramId().toBase58()}`);
  console.log(`config             ${config.toBase58()}`);
  console.log(`authority (chain)  ${cur.authority.toBase58()}`);
  console.log(`signer             ${authority.publicKey.toBase58()}`);
  if (!cur.authority.equals(authority.publicKey)) {
    console.error("The keypair given is NOT ZeroCapConfig.authority; the program would refuse Unauthorized. Stopping.");
    process.exit(1);
  }

  const solUsd = flag("sol-usd") ? Number(flag("sol-usd")) : null;
  const usd = flag("usd") ? Number(flag("usd")) : null;
  let unlock: bigint;
  if (flag("lamports")) {
    unlock = BigInt(flag("lamports")!);
  } else if (usd && solUsd) {
    if (!(usd > 0) || !(solUsd > 0)) {
      console.error("--usd and --sol-usd must be positive.");
      process.exit(1);
    }
    unlock = BigInt(Math.round((usd / solUsd) * 1e9));
  } else {
    console.error("Pass --lamports <n>, or --usd <target> with --sol-usd <rate>.");
    process.exit(1);
  }
  const windowSeconds = flag("window") ? BigInt(flag("window")!) : cur.unlockWindowSeconds;
  const bandBps = flag("band") ? Number(flag("band")) : cur.challengeBandBps;
  if (unlock <= 0n) {
    console.error("The unlock must be above 0 lamports (BadUnlock).");
    process.exit(1);
  }

  const fmt = (l: bigint) =>
    `${l.toString()} lamports = ${(Number(l) / 1e9).toFixed(6)} SOL${
      solUsd ? ` ≈ $${((Number(l) / 1e9) * solUsd).toFixed(0)} at $${solUsd}` : ""
    }`;
  console.log(`\ncurrent  unlock    ${fmt(cur.unlockFdvLamports)}`);
  console.log(`         window    ${cur.unlockWindowSeconds.toString()} s · band ${cur.challengeBandBps} bps`);
  console.log(`new      unlock    ${fmt(unlock)}`);
  console.log(`         window    ${windowSeconds.toString()} s · band ${bandBps} bps`);

  if (!EXECUTE) {
    console.log("\nDry run. Re-run with --execute to send.");
    return;
  }
  const tx = new Transaction().add(buildSetUnlockInstruction(authority.publicKey, unlock, windowSeconds, bandBps));
  tx.feePayer = authority.publicKey;
  const sig = await sendAndConfirmTransaction(connection, tx, [authority], { commitment: "confirmed" });
  const status = await connection.getSignatureStatus(sig, { searchTransactionHistory: true });
  const after = await connection.getAccountInfo(config, "confirmed");
  const now = after ? decodeZeroCapConfigAccount(after.data) : null;
  console.log(`\nsignature          ${sig}`);
  console.log(`slot               ${status.value?.slot ?? "?"}`);
  console.log(`unlock now         ${now ? fmt(now.unlockFdvLamports) : "<undecodable>"}`);
  console.log(`window · band now  ${now?.unlockWindowSeconds.toString()} s · ${now?.challengeBandBps} bps`);
  if (!now || now.unlockFdvLamports !== unlock) {
    console.error("Post-send read does not show the new unlock. Investigate before relying on it.");
    process.exit(1);
  }
}

main().then(
  () => process.exit(0), // the Connection's websocket would otherwise keep the process alive
  (e) => {
    console.error(e);
    process.exit(1);
  }
);
