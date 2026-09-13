// One-shot initialize_config runner for the bounty-escrow program.
//
//   SOLANA_RPC_URL=https://api.devnet.solana.com node scripts/init-bounty-escrow-config.mjs
//   DRY_RUN=1 ... node scripts/init-bounty-escrow-config.mjs   # simulate only, never sends
//
// WHY THIS FILE EXISTS. Every other program has an init path already:
// launchpad + dex via scripts/devnet-smoke.ts, prediction-escrow via
// scripts/escrow-e2e.ts, diamonds via its own program/scripts/init-config.mjs.
// bounty-escrow had none — src/lib/bagwork/escrow.ts exports ixCreateBounty /
// ixApproveClaim / ixRedeem / ixRefund / ixCloseBounty but no init builder.
//
// ⚠️ THIS CONTEXT TAKES FIVE ACCOUNTS, NOT FOUR. The launchpad and the DEX take
// (config, payer, program_data, system_program). bounty-escrow's InitializeConfig
// ALSO takes `program` itself, between payer and program_data, because it proves
// the programdata address the hard way:
//
//     #[account(constraint = program.programdata_address()? == Some(program_data.key()))]
//     pub program: Program<'info, crate::program::BountyEscrow>,
//     #[account(constraint = program_data.upgrade_authority_address == Some(payer.key()))]
//     pub program_data: Account<'info, ProgramData>,
//
// A hand-written keys[] array auto-resolves nothing and Anchor binds
// positionally, so a four-account list would slide system_program onto the
// program_data slot and fail with a constraint error that names the wrong
// account. Rather than trust the comment above, this script READS the order and
// the discriminator out of target/idl/bounty_escrow.json and asserts the names
// it builds match, so the IDL stays the single source of truth.
//
// Config is {authority, paused, bump} — `authority` is the only argument. The
// payer MUST be the program's upgrade authority (the constraint above); that is
// the anti-front-run guard on a fresh deploy.

import {
  Connection,
  Keypair,
  PublicKey,
  SystemProgram,
  Transaction,
  TransactionInstruction,
  sendAndConfirmTransaction,
} from "@solana/web3.js";
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";

const RPC = process.env.SOLANA_RPC_URL ?? "https://api.devnet.solana.com";
const DRY_RUN = process.env.DRY_RUN === "1";
const PROGRAM_ID = new PublicKey("4vfxMzoTuaADDZB7yzVVNWh9ZdF5EJB1QNWJS4itD4BD");
const BPF_LOADER_UPGRADEABLE = new PublicKey(
  "BPFLoaderUpgradeab1e11111111111111111111111"
);
const IDL_PATH = resolve(process.cwd(), "target/idl/bounty_escrow.json");
const KEYPAIR_PATH =
  process.env.DEPLOY_KEYPAIR ?? join(homedir(), ".config/solana/id.json");

/** The account order this script builds. Asserted against the IDL below. */
const EXPECTED_ORDER = [
  "config",
  "payer",
  "program",
  "program_data",
  "system_program",
];

function loadKeypair(path) {
  return Keypair.fromSecretKey(Uint8Array.from(JSON.parse(readFileSync(path, "utf8"))));
}

/** ProgramData: 4-byte enum tag (3), u64 slot, 1-byte Option flag, 32-byte key. */
function upgradeAuthorityOf(data) {
  if (data.length < 45) return null;
  if (data.readUInt32LE(0) !== 3) return null;
  if (data[12] !== 1) return null; // None → immutable
  return new PublicKey(data.subarray(13, 45));
}

async function main() {
  const idl = JSON.parse(readFileSync(IDL_PATH, "utf8"));
  const ix = idl.instructions.find((i) => i.name === "initialize_config");
  if (!ix) throw new Error("initialize_config missing from the IDL");

  // ── Guard 1: the IDL's account order is what we think it is ──
  const idlOrder = ix.accounts.map((a) => a.name);
  if (JSON.stringify(idlOrder) !== JSON.stringify(EXPECTED_ORDER)) {
    throw new Error(
      `account order changed.\n  IDL:      ${idlOrder.join(", ")}\n  expected: ${EXPECTED_ORDER.join(", ")}`
    );
  }
  const args = ix.args.map((a) => a.name);
  if (JSON.stringify(args) !== JSON.stringify(["authority"])) {
    throw new Error(`args changed: expected [authority], IDL says [${args.join(", ")}]`);
  }

  const connection = new Connection(RPC, "confirmed");
  const payer = loadKeypair(KEYPAIR_PATH);
  const [config] = PublicKey.findProgramAddressSync([Buffer.from("config")], PROGRAM_ID);
  const [programData] = PublicKey.findProgramAddressSync(
    [PROGRAM_ID.toBuffer()],
    BPF_LOADER_UPGRADEABLE
  );

  console.log("init-bounty-escrow-config");
  console.log("  RPC         :", RPC);
  console.log("  program     :", PROGRAM_ID.toBase58());
  console.log("  payer       :", payer.publicKey.toBase58());
  console.log("  config PDA  :", config.toBase58());
  console.log("  programData :", programData.toBase58());
  console.log("  authority arg:", payer.publicKey.toBase58());
  console.log("  account order verified against", IDL_PATH.replace(process.cwd() + "/", ""));

  // ── Guard 2: idempotent — never re-init ──
  const existing = await connection.getAccountInfo(config);
  if (existing) {
    console.log("\nConfig already initialized — nothing to do. Reading back.");
    return readBack(connection, config);
  }

  // ── Guard 3: payer really is the upgrade authority ──
  const pdAcc = await connection.getAccountInfo(programData);
  if (!pdAcc) throw new Error(`ProgramData ${programData.toBase58()} not found`);
  const auth = upgradeAuthorityOf(pdAcc.data);
  if (!auth) throw new Error("program is immutable or ProgramData is malformed");
  if (!auth.equals(payer.publicKey)) {
    throw new Error(
      `payer is NOT the upgrade authority.\n  on-chain: ${auth.toBase58()}\n  payer:    ${payer.publicKey.toBase58()}`
    );
  }
  console.log("  upgrade authority matches payer ✓");

  const data = Buffer.concat([
    Buffer.from(ix.discriminator),
    payer.publicKey.toBuffer(),
  ]);
  const instruction = new TransactionInstruction({
    programId: PROGRAM_ID,
    keys: [
      { pubkey: config, isSigner: false, isWritable: true },
      { pubkey: payer.publicKey, isSigner: true, isWritable: true },
      { pubkey: PROGRAM_ID, isSigner: false, isWritable: false },
      { pubkey: programData, isSigner: false, isWritable: false },
      { pubkey: SystemProgram.programId, isSigner: false, isWritable: false },
    ],
    data,
  });

  // ── Guard 4: simulate before sending; abort on any error ──
  const tx = new Transaction().add(instruction);
  tx.feePayer = payer.publicKey;
  tx.recentBlockhash = (await connection.getLatestBlockhash("confirmed")).blockhash;
  const sim = await connection.simulateTransaction(tx);
  console.log("\n[simulate]");
  for (const line of sim.value.logs ?? []) console.log("   ", line);
  if (sim.value.err) {
    throw new Error(`simulation FAILED: ${JSON.stringify(sim.value.err)} — not sending`);
  }
  console.log("   simulation clean ✓");

  if (DRY_RUN) {
    console.log("\nDRY_RUN=1 — stopping before send.");
    return;
  }

  const sig = await sendAndConfirmTransaction(connection, new Transaction().add(instruction), [payer], {
    commitment: "confirmed",
  });
  console.log("\ninitialize_config tx:", sig);
  console.log("https://solscan.io/tx/" + sig + "?cluster=devnet");
  return readBack(connection, config);
}

async function readBack(connection, config) {
  const acc = await connection.getAccountInfo(config);
  if (!acc) throw new Error("Config missing after init");
  const d = acc.data;
  const authority = new PublicKey(d.subarray(8, 40));
  const paused = d[40] === 1;
  const bump = d[41];
  console.log("\n=== on-chain Config ===");
  console.log("  len      :", d.length, "(expected 42)");
  console.log("  authority:", authority.toBase58());
  console.log("  paused   :", paused);
  console.log("  bump     :", bump);
  const ok = d.length === 42 && !paused;
  console.log(ok ? "\n✅ Config matches intent." : "\n❌ Config mismatch!");
  if (!ok) process.exitCode = 1;
}

main().catch((e) => {
  console.error("\n❌ init failed:", e.message ?? e);
  process.exit(1);
});
