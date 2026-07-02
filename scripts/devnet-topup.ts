/**
 * devnet-topup.ts — keep a devnet wallet topped up to a target SOL balance.
 *
 *   tsx scripts/devnet-topup.ts                 # top the dev wallet up to 10 SOL
 *   tsx scripts/devnet-topup.ts --target 10
 *   tsx scripts/devnet-topup.ts --rpc <devnet-rpc-url>      # dedicated RPC (recommended)
 *   tsx scripts/devnet-topup.ts --source ~/path/funded.json # transfer from a funded wallet
 *
 * Idempotent: checks the current balance first and only funds the DEFICIT, so
 * it's safe to run by hand or on a cron (e.g. hourly) — once the wallet is at
 * the target it exits immediately, does nothing, and returns 0.
 *
 * Two funding strategies, tried in this order:
 *   1. SOURCE TRANSFER (reliable) — if a funded source keypair is given via
 *      `--source <path>` or TOPUP_SOURCE_KEYPAIR, transfer the deficit from it.
 *   2. FAUCET (best-effort) — otherwise request airdrops in chunks with
 *      retries/backoff. The PUBLIC devnet faucet is heavily rate-limited, so
 *      for dependable funding either point `--rpc` at a dedicated devnet
 *      endpoint (Helius/QuickNode/Alchemy) or supply a `--source` wallet.
 *
 * Secrets: keypair files are read ONLY to derive the public key (destination)
 * or to sign the transfer (source). No secret key is ever printed or logged.
 *
 * Exit code: 0 if the wallet reaches the target, 1 otherwise (so a cron can alert).
 */
import fs from "fs";
import os from "os";
import path from "path";
import {
  Connection,
  Keypair,
  PublicKey,
  SystemProgram,
  Transaction,
  LAMPORTS_PER_SOL,
  sendAndConfirmTransaction,
} from "@solana/web3.js";

/* ── tiny arg/env helpers ─────────────────────────────────────────── */
const argv = process.argv.slice(2);
function flag(name: string): string | undefined {
  const i = argv.indexOf(`--${name}`);
  return i >= 0 && i + 1 < argv.length ? argv[i + 1] : undefined;
}
function expandHome(p: string): string {
  return p.startsWith("~") ? path.join(os.homedir(), p.slice(1)) : p;
}
function loadKeypair(file: string): Keypair {
  const raw = JSON.parse(fs.readFileSync(expandHome(file), "utf8"));
  return Keypair.fromSecretKey(Uint8Array.from(raw));
}
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const fmt = (lamports: number) => (lamports / LAMPORTS_PER_SOL).toFixed(4);

/* ── config ───────────────────────────────────────────────────────── */
const RPC =
  flag("rpc") ??
  process.env.SOLANA_RPC_URL ??
  process.env.NEXT_PUBLIC_SOLANA_RPC_URL ??
  "https://api.devnet.solana.com";
const TARGET_SOL = Number(flag("target") ?? process.env.TOPUP_TARGET_SOL ?? 10);
const CHUNK_SOL = Number(flag("chunk") ?? process.env.TOPUP_CHUNK_SOL ?? 2);
const WALLET_PATH =
  flag("wallet") ??
  process.env.TOPUP_WALLET ??
  path.join(os.homedir(), ".config/solana/id.json");
const ADDRESS = flag("address") ?? process.env.TOPUP_ADDRESS; // airdrop-only target
const SOURCE_PATH = flag("source") ?? process.env.TOPUP_SOURCE_KEYPAIR;

async function main() {
  if (!Number.isFinite(TARGET_SOL) || TARGET_SOL <= 0) {
    throw new Error(`Invalid --target: ${TARGET_SOL}`);
  }
  const conn = new Connection(RPC, "confirmed");
  const targetLamports = Math.round(TARGET_SOL * LAMPORTS_PER_SOL);

  // Destination pubkey: an explicit --address, else derived from the wallet
  // keypair file (read only to get its public key).
  const dest = ADDRESS
    ? new PublicKey(ADDRESS)
    : loadKeypair(WALLET_PATH).publicKey;

  console.log(`RPC:     ${RPC}`);
  console.log(`Wallet:  ${dest.toBase58()}`);
  console.log(`Target:  ${TARGET_SOL} SOL`);

  let balance = await conn.getBalance(dest);
  console.log(`Current: ${fmt(balance)} SOL`);

  if (balance >= targetLamports) {
    console.log("✓ Already at or above target — nothing to do.");
    return;
  }
  const deficitLamports = targetLamports - balance;
  console.log(`Deficit: ${fmt(deficitLamports)} SOL`);

  if (SOURCE_PATH) {
    await fundFromSource(conn, dest, deficitLamports);
  } else {
    await fundFromFaucet(conn, dest, targetLamports);
  }

  balance = await conn.getBalance(dest);
  console.log(`\nFinal:   ${fmt(balance)} SOL`);
  if (balance >= targetLamports) {
    console.log("✓ Wallet funded to target.");
  } else {
    console.log(
      `✗ Did not reach target (${fmt(balance)}/${TARGET_SOL} SOL). See guidance above.`
    );
    process.exitCode = 1;
  }
}

/* ── strategy 1: transfer from a funded source wallet (reliable) ──── */
async function fundFromSource(
  conn: Connection,
  dest: PublicKey,
  deficitLamports: number
) {
  const source = loadKeypair(SOURCE_PATH!);
  console.log(`\nFunding from source: ${source.publicKey.toBase58()}`);
  const srcBal = await conn.getBalance(source.publicKey);
  const feeBuffer = 5000; // leave a little for the tx fee
  if (srcBal < deficitLamports + feeBuffer) {
    throw new Error(
      `Source wallet has ${fmt(srcBal)} SOL — needs ≥ ${fmt(
        deficitLamports + feeBuffer
      )} to cover the deficit + fee.`
    );
  }
  const tx = new Transaction().add(
    SystemProgram.transfer({
      fromPubkey: source.publicKey,
      toPubkey: dest,
      lamports: deficitLamports,
    })
  );
  const sig = await sendAndConfirmTransaction(conn, tx, [source], {
    commitment: "confirmed",
  });
  console.log(`✓ Transferred ${fmt(deficitLamports)} SOL — sig ${sig}`);
}

/* ── strategy 2: faucet airdrops in chunks, with retries/backoff ──── */
async function fundFromFaucet(
  conn: Connection,
  dest: PublicKey,
  targetLamports: number
) {
  console.log(`\nFunding via faucet (chunks of ${CHUNK_SOL} SOL)…`);
  const MAX_ROUNDS = 12;
  let stalled = 0;
  for (let round = 1; round <= MAX_ROUNDS; round++) {
    const bal = await conn.getBalance(dest);
    if (bal >= targetLamports) break;
    const remaining = targetLamports - bal;
    const reqLamports = Math.min(
      Math.round(CHUNK_SOL * LAMPORTS_PER_SOL),
      remaining
    );
    try {
      const sig = await conn.requestAirdrop(dest, reqLamports);
      const bh = await conn.getLatestBlockhash();
      await conn.confirmTransaction(
        {
          signature: sig,
          blockhash: bh.blockhash,
          lastValidBlockHeight: bh.lastValidBlockHeight,
        },
        "confirmed"
      );
      console.log(`  round ${round}: +${fmt(reqLamports)} SOL ✓`);
      stalled = 0;
    } catch (e: unknown) {
      const msg = (e instanceof Error ? e.message : String(e)).replace(
        /\s+/g,
        " "
      );
      console.log(`  round ${round}: failed — ${msg.slice(0, 140)}`);
      stalled++;
      if (stalled >= 3) {
        console.log(
          "\n⚠ Faucet is rate-limited / dry. For dependable funding, re-run with:\n" +
            "    --rpc <dedicated devnet RPC url>   (Helius/QuickNode/Alchemy)\n" +
            "  or transfer from a funded wallet:\n" +
            "    --source <path/to/funded-keypair.json>"
        );
        break;
      }
      await sleep(2000 * stalled); // linear backoff between failed rounds
    }
  }
}

main().catch((e) => {
  console.error("Error:", e instanceof Error ? e.message : e);
  process.exitCode = 1;
});
