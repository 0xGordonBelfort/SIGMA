#!/usr/bin/env node
/**
 * Backfill `BigRedState` for every market that predates it — the instruction
 * the Phase C upgrade needs and the repo did not have.
 *
 * ── WHY THIS EXISTS ──
 * The Phase C merge put Big Red into `sigma-launchpad`, and `buy`/`sell` there
 * REQUIRE the `["bigred_state", mint]` PDA. That requirement is deliberate:
 * reading its absence as "Big Red disabled" would let a caller redirect the
 * creator's fee slice by omitting an account, which is not a trader's choice to
 * make. But every market created BEFORE the upgrade has no such PDA, so after
 * the upgrade every buy AND SELL on it fails `AccountNotInitialized` — and a
 * holder who cannot sell is the failure this backfill exists to close.
 *
 * `init_big_red_state` is permissionless and writes the all-zero DISABLED state,
 * identical to what `create_launch` writes. It grants nothing.
 *
 * ── WHY IT ENUMERATES THE CHAIN AND NOT THE DATABASE ──
 * The DB row set is the tempting substitute and it is UNSOUND: `create_launch`
 * is permissionless, so a market can exist on chain that no indexer ever saw,
 * and the sweep paths are DB-driven with row caps. A market this script misses
 * is a market whose holders cannot exit. The chain is the only complete answer.
 *
 * ⚠️ THIS SCRIPT NEVER READS OR WRITES THE DATABASE. Not as a precaution — as a
 * correctness requirement.
 *
 * ── THE COMPLETENESS PROOF ──
 * Two O(1) reads settle it, because the program carries a counter nothing can
 * decrement: `Config.launch_count` is set to 0 at init, incremented once per
 * `create_launch`, and written by nothing else; no instruction closes a Market.
 * So `count(Market) == launch_count` exactly, and `count(BigRedState) ==
 * launch_count` is "the backfill is complete". Once true it stays true, which
 * is what lets the follow-up upgrade be signed on evidence rather than belief.
 *
 * ── SAFE BY DEFAULT ──
 * Dry run unless --execute. Three independent things must be true to send:
 *   1. BACKFILL_BIGRED_ENABLED=1
 *   2. --execute
 *   3. a signer, from BACKFILL_SECRET_KEY or ~/.config/solana/id.json
 *
 * Usage:
 *   tsx scripts/backfill-bigred-state.ts                 # dry run: what is missing
 *   tsx scripts/backfill-bigred-state.ts --execute       # backfill (needs the two above)
 *   tsx scripts/backfill-bigred-state.ts --proof         # completeness proof only
 *
 * Env:
 *   SOLANA_RPC_URL                 default https://api.devnet.solana.com
 *   NEXT_PUBLIC_SIGMA_PROGRAM_ID   launchpad program id (default: the devnet id)
 *   BACKFILL_SECRET_KEY            JSON array, base58, or a path to a keypair file
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createHash } from "node:crypto";
import {
  Connection,
  Keypair,
  PublicKey,
  SystemProgram,
  Transaction,
  TransactionInstruction,
} from "@solana/web3.js";
import { MARKET_ACCOUNT_LEN } from "../src/lib/solana/marketDecode";

const RPC = process.env.SOLANA_RPC_URL?.trim() || "https://api.devnet.solana.com";
const PROGRAM_ID = new PublicKey(
  process.env.NEXT_PUBLIC_SIGMA_PROGRAM_ID?.trim() ||
    "FzxqunrgotJxH1dwi61Kxnv6eg89ZARyM1TYjiVa52dE"
);

const args = process.argv.slice(2);
const EXECUTE = args.includes("--execute");
const PROOF_ONLY = args.includes("--proof");

/** Anchor's 8-byte discriminators, derived rather than pasted — a hand-copied
 *  discriminator is how an enumerator silently reads the wrong account type. */
const disc = (kind: "account" | "global", name: string) =>
  createHash("sha256").update(`${kind}:${name}`).digest().subarray(0, 8);

const MARKET_DISC = disc("account", "Market");
const IX_INIT_BIG_RED_STATE = disc("global", "init_big_red_state");

/** 8 discriminator + 206 payload = 214, IMPORTED rather than restated.
 *
 *  ⚠️ THIS WAS `198` ("8 + 190"), AND IT MADE THIS SCRIPT A SILENT NO-OP.
 *  190 is the Market payload through `protocol_fee_reserve`; `created_at` and
 *  `trading_starts_at` were appended behind it, taking the payload to 206 and
 *  the account to 214. Because the figure is passed to `getProgramAccounts` as
 *  an EXACT `{ dataSize }` filter, a stale 198 matched NOTHING — all three live
 *  markets on devnet are 214 bytes, measured — so the backfill enumerated zero
 *  markets, wrote nothing, and exited reporting success. A wrong size here does
 *  not fail; it finds nothing and congratulates you.
 *
 *  The old comment also cited verify-fork-parity's layout check as the pin.
 *  That gate was deleted with the Big Red fork crate in 5768bf17, which is
 *  precisely how the number got loose. The pin is now section 6 of
 *  verify-client-ordinals, which derives the size from the BUILT IDL rather
 *  than trusting any copy, and src/lib/solana/marketDecode.ts is the single
 *  TS source this imports. */
const MARKET_LEN = MARKET_ACCOUNT_LEN;
/** Market field offsets: discriminator, then `mint` first. */
const MARKET_MINT_OFFSET = 8;
/** …then `creator`, then `launch_mode`. `bump` sits far later; we do not need
 *  it — the instruction derives it from the Market account itself. */

const b58 = (b: Buffer) => {
  const A = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
  let n = BigInt("0x" + b.toString("hex"));
  let out = "";
  while (n > 0n) {
    out = A[Number(n % 58n)] + out;
    n /= 58n;
  }
  for (const x of b) {
    if (x === 0) out = "1" + out;
    else break;
  }
  return out;
};

function loadSigner(): Keypair {
  const raw = process.env.BACKFILL_SECRET_KEY?.trim();
  if (raw) {
    try {
      if (raw.startsWith("[")) return Keypair.fromSecretKey(Uint8Array.from(JSON.parse(raw)));
      if (fs.existsSync(raw)) {
        return Keypair.fromSecretKey(Uint8Array.from(JSON.parse(fs.readFileSync(raw, "utf8"))));
      }
    } catch {
      throw new Error("BACKFILL_SECRET_KEY is set but could not be parsed.");
    }
  }
  const fallback = path.join(os.homedir(), ".config/solana/id.json");
  if (!fs.existsSync(fallback)) {
    throw new Error(
      "No signer. Set BACKFILL_SECRET_KEY or place a keypair at ~/.config/solana/id.json."
    );
  }
  return Keypair.fromSecretKey(
    Uint8Array.from(JSON.parse(fs.readFileSync(fallback, "utf8")))
  );
}

const pda = (seeds: Buffer[]) => PublicKey.findProgramAddressSync(seeds, PROGRAM_ID)[0];

async function main() {
  const conn = new Connection(RPC, "confirmed");
  console.log(`\nRPC       ${RPC}`);
  console.log(`launchpad ${PROGRAM_ID.toBase58()}`);

  // ── 1. Every Market on chain ────────────────────────────────────────────
  // Filtered on BOTH size and discriminator. Size alone is not identity: a
  // future account type of the same length would be enumerated as a Market and
  // the script would derive a PDA against a field that is not a mint.
  const marketAccounts = await conn.getProgramAccounts(PROGRAM_ID, {
    filters: [
      { dataSize: MARKET_LEN },
      { memcmp: { offset: 0, bytes: b58(MARKET_DISC) } },
    ],
  });
  const markets = marketAccounts.map((a) => ({
    address: a.pubkey,
    mint: new PublicKey(a.account.data.subarray(MARKET_MINT_OFFSET, MARKET_MINT_OFFSET + 32)),
  }));
  console.log(`\nmarkets on chain          ${markets.length}`);

  // ── 2. The completeness proof — two O(1) reads ──────────────────────────
  const configPda = pda([Buffer.from("config")]);
  const configInfo = await conn.getAccountInfo(configPda);
  let launchCount: bigint | null = null;
  if (configInfo) {
    // 8 disc + authority(32) + treasury(32) + 2 + 2 + 6*u64 + paused(1)
    const off = 8 + 32 + 32 + 2 + 2 + 8 * 6 + 1;
    launchCount = configInfo.data.readBigUInt64LE(off);
  }
  console.log(`Config.launch_count       ${launchCount ?? "(config not found)"}`);

  if (launchCount !== null && BigInt(markets.length) !== launchCount) {
    // Not fatal — it is INFORMATION. The counter cannot decrement and nothing
    // closes a Market, so a mismatch means the enumeration is incomplete (an
    // RPC that truncated) rather than that a market vanished.
    console.log(
      `\n⚠️  MISMATCH: enumerated ${markets.length} market(s) but launch_count is ${launchCount}.\n` +
        "    The counter cannot decrement and no instruction closes a Market, so this\n" +
        "    means the ENUMERATION is short — most likely a truncating RPC. Do NOT\n" +
        "    treat a backfill as complete against a short enumeration."
    );
  }

  // ── 3. Which markets already have their PDA ─────────────────────────────
  const statePdas = markets.map((m) => pda([Buffer.from("bigred_state"), m.mint.toBuffer()]));
  const existing: (unknown | null)[] = [];
  for (let i = 0; i < statePdas.length; i += 100) {
    existing.push(...(await conn.getMultipleAccountsInfo(statePdas.slice(i, i + 100))));
  }
  const missing = markets
    .map((m, i) => ({ ...m, statePda: statePdas[i], present: existing[i] !== null }))
    .filter((m) => !m.present);

  console.log(`BigRedState present       ${markets.length - missing.length}`);
  console.log(`BigRedState MISSING       ${missing.length}`);

  const complete =
    launchCount !== null &&
    BigInt(markets.length) === launchCount &&
    missing.length === 0;
  console.log(
    `\nBACKFILL COMPLETE?        ${complete ? "YES — count(BigRedState) == launch_count" : "NO"}`
  );
  if (complete) {
    console.log(
      "    This is the evidence the follow-up upgrade needs. It stays true:\n" +
        "    launch_count cannot decrement and no instruction closes a Market."
    );
  }

  if (PROOF_ONLY) return;
  if (missing.length === 0) {
    console.log("\nNothing to backfill.\n");
    return;
  }

  console.log("\nmarkets needing the PDA:");
  for (const m of missing) {
    console.log(`  mint ${m.mint.toBase58()}  ->  ${m.statePda.toBase58()}`);
  }

  // ── 4. Send, if and only if all three gates are open ────────────────────
  if (!EXECUTE) {
    console.log("\nDRY RUN — pass --execute to send. Nothing was signed.\n");
    return;
  }
  if (process.env.BACKFILL_BIGRED_ENABLED !== "1") {
    console.log(
      "\nREFUSED: --execute was passed but BACKFILL_BIGRED_ENABLED is not 1.\n" +
        "This script signs and spends. Two gates, not one.\n"
    );
    process.exit(1);
  }

  const payer = loadSigner();
  console.log(`\npayer     ${payer.publicKey.toBase58()}`);
  // ⚠️ THIS INSTRUCTION IS PERMISSIONLESS — ANYONE MAY SEND IT, AND THE PAYER
  // RECEIVES NOTHING. So there is no reason to sign it with a privileged key,
  // and one strong reason not to: on this deployment `Config.authority` and the
  // BPF upgrade authority are the SAME keypair (docs/custom-pairs.md §5.7e), so
  // the default ~/.config/solana/id.json fallback reaches for the one key that
  // can replace the program. Using a throwaway keypair costs nothing here and
  // keeps that key out of a routine, repeatable operation.
  const UPGRADE_AUTHORITY = "2hBKiR6RxwH7vXhMpWS6Ln1NT4HTVGUdqjCY35n7G8Jp";
  if (payer.publicKey.toBase58() === UPGRADE_AUTHORITY) {
    const mainnet = /mainnet/i.test(RPC);
    console.log(
      "⚠️  WARNING: this payer is ALSO the BPF upgrade authority for every program.\n" +
        "    `init_big_red_state` grants nothing and anyone can send it — fund a\n" +
        "    throwaway keypair and set BACKFILL_SECRET_KEY instead."
    );
    // ⚠️ A NOTE ON DEVNET, A STOP ON MAINNET (founder, 2026-09-21). The key that
    // can REPLACE THE PROGRAM has no business signing a routine, repeatable,
    // permissionless instruction. On devnet that is ceremony; on mainnet it is
    // the whole point of having a throwaway path at all — and "we will use it
    // next time" is how it never gets used.
    if (mainnet) {
      console.log(
        "\n    REFUSED: this is MAINNET. Set BACKFILL_SECRET_KEY to a throwaway\n" +
          "    keypair. The upgrade authority does not sign backfills here.\n"
      );
      process.exit(1);
    }
    console.log("    Continuing — this is not mainnet.");
  }
  const bal = await conn.getBalance(payer.publicKey);
  console.log(`balance   ${(bal / 1e9).toFixed(6)} SOL`);

  let ok = 0;
  let failed = 0;
  for (const m of missing) {
    const marketPda = pda([Buffer.from("market"), m.mint.toBuffer()]);
    const ix = new TransactionInstruction({
      programId: PROGRAM_ID,
      // ORDER IS THE ABI. Matches InitBigRedState in the program: market,
      // big_red_state, payer, system_program.
      keys: [
        { pubkey: marketPda, isSigner: false, isWritable: false },
        { pubkey: m.statePda, isSigner: false, isWritable: true },
        { pubkey: payer.publicKey, isSigner: true, isWritable: true },
        { pubkey: SystemProgram.programId, isSigner: false, isWritable: false },
      ],
      data: Buffer.from(IX_INIT_BIG_RED_STATE),
    });
    try {
      const sig = await conn.sendTransaction(new Transaction().add(ix), [payer]);
      await conn.confirmTransaction(sig, "confirmed");
      console.log(`  ok    ${m.mint.toBase58()}  ${sig}`);
      ok += 1;
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      // The single most likely failure, and it deserves its own sentence: the
      // upgrade has not happened, so the instruction is not in the deployed
      // bytecode yet. That is a SEQUENCING error, not a bug in this script.
      if (/InstructionFallbackNotFound|0x65|invalid instruction/i.test(msg)) {
        console.log(
          `  FAIL  ${m.mint.toBase58()}\n` +
            "        The program does not know this instruction. `init_big_red_state`\n" +
            "        ships with the Phase C upgrade — run this AFTER the upgrade, not before."
        );
      } else {
        console.log(`  FAIL  ${m.mint.toBase58()}  ${msg.split("\n")[0]}`);
      }
      failed += 1;
    }
  }
  console.log(`\nbackfilled ${ok}, failed ${failed}`);
  if (failed > 0) {
    console.log(
      "⚠️  Re-run until failed is 0, then re-run with --proof. The upgrade that\n" +
        "    makes the account REQUIRED must not be signed until the proof says YES.\n"
    );
    process.exit(1);
  }
  console.log("Re-run with --proof to record the completeness evidence.\n");
}

main().catch((e) => {
  console.error(`\n${e instanceof Error ? e.message : String(e)}\n`);
  process.exit(1);
});
