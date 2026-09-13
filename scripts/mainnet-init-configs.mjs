// mainnet-init-configs.mjs — initialize_config for the five whitelisted programs.
//
// Called by scripts/mainnet-deploy.sh step 10, or standalone:
//   DRY_RUN=1 node_modules/.bin/tsx scripts/mainnet-init-configs.mjs   # simulate only
//   CONFIRM=INIT-MAINNET node_modules/.bin/tsx scripts/mainnet-init-configs.mjs
//
// Run it through tsx, not plain node: @solana/web3.js pulls rpc-websockets,
// whose CJS entry `require()`s an ESM uuid and dies with ERR_REQUIRE_ESM under
// node 20. tsx's interop handles it. (Hit for real on devnet, twice.)
//
// ── VALUES MIRROR DEVNET, WITH ONE NECESSARY EXCEPTION ──────────────────────
// Every parameter is the value decoded off the devnet configs on 2026-09-13, so
// mainnet reproduces devnet's economics exactly:
//
//   launchpad   trade_fee_bps 130, graduation_fee_bps 0
//   dex         default_fee_bps 100
//   bounty      (authority only — Config is {authority, paused, bump})
//   prediction  400 / 100, create_fee 0.1 SOL, min_bet 0.01 SOL, min_bet_usdc 5
//   diamonds    platform_fee_bps 1000
//
// THE EXCEPTION: prediction_escrow.usdc_mint. Devnet holds
// 4zMMC9srt5Ri5X14GAgXhaHii3GnPAEERYPJgZJDncDU — Circle's DEVNET USDC, which
// does not exist on mainnet. Mirroring it literally would point the escrow's
// USDC vault at a nonexistent mint and every USDC market would fail. Mainnet
// must use EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v, matching
// src/lib/solanaConfig.ts:47. This is the ONLY field that differs.
//
// ── SAFETY ──────────────────────────────────────────────────────────────────
// Account order and discriminator are READ FROM THE IDL and asserted, never
// hardcoded — bounty_escrow and diamonds_settlement take FIVE accounts (they
// carry `program` alongside `program_data`) while launchpad, dex and prediction
// take four, and Anchor binds positionally, so a four-account list on a
// five-account context slides system_program onto the program_data slot and
// fails with a constraint error naming the wrong account. Every init also
// simulates before sending, and is skipped if the Config PDA already exists.

import {
  Connection, Keypair, PublicKey, SystemProgram,
  Transaction, TransactionInstruction, sendAndConfirmTransaction,
} from "@solana/web3.js";
import { readFileSync, existsSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";

const RPC = process.env.RPC ?? "https://api.mainnet-beta.solana.com";
const KEYS_DIR = process.env.KEYS_DIR ?? join(homedir(), ".sigma-keys/mainnet");
const PAYER_PATH = process.env.PAYER ?? join(homedir(), ".config/solana/id.json");
const REPO = resolve(process.cwd());
const LIVE = process.env.CONFIRM === "INIT-MAINNET" && process.env.DRY_RUN !== "1";

const TREASURY = new PublicKey("3ZjdGtXAhygDtqgkK21bbbScjV7QRGsEGJifM298ukDa");
const MAINNET_USDC = new PublicKey("EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v");
const BPF_LOADER = new PublicKey("BPFLoaderUpgradeab1e11111111111111111111111");

const pk = (v) => ({ kind: "pubkey", v });
const u16 = (v) => ({ kind: "u16", v });
const u64 = (v) => ({ kind: "u64", v });

/** payer is substituted at build time for `SELF`. */
const SELF = Symbol("payer");

const PROGRAMS = [
  {
    name: "sigma_launchpad",
    idl: "target/idl/sigma_launchpad.json",
    accounts: ["config", "payer", "program_data", "system_program"],
    args: () => [pk(SELF), pk(TREASURY), u16(130), u16(0)],
  },
  {
    name: "sigma_dex",
    idl: "target/idl/sigma_dex.json",
    accounts: ["config", "payer", "program_data", "system_program"],
    args: () => [pk(SELF), pk(TREASURY), u16(100)],
  },
  {
    name: "bounty_escrow",
    idl: "target/idl/bounty_escrow.json",
    accounts: ["config", "payer", "program", "program_data", "system_program"],
    args: () => [pk(SELF)],
  },
  {
    name: "prediction_escrow",
    idl: "target/idl/prediction_escrow.json",
    accounts: ["config", "payer", "program_data", "system_program"],
    // usdc_mint is the one field that does NOT mirror devnet — see header.
    args: () => [pk(SELF), pk(SELF), pk(MAINNET_USDC), u16(400), u16(100),
                 u64(100_000_000n), u64(10_000_000n), u64(5_000_000n)],
  },
  {
    name: "diamonds_settlement",
    idl: "src/lib/diamonds/onchain/program/target/idl/diamonds_settlement.json",
    accounts: ["config", "authority", "program", "program_data", "system_program"],
    args: () => [pk(TREASURY), u16(1000)],
  },
];

function loadKeypair(p) {
  if (!existsSync(p)) throw new Error(`keypair not found: ${p}`);
  return Keypair.fromSecretKey(Uint8Array.from(JSON.parse(readFileSync(p, "utf8"))));
}

function encode(disc, args, payer) {
  const parts = [Buffer.from(disc)];
  for (const a of args) {
    if (a.kind === "pubkey") {
      parts.push((a.v === SELF ? payer : a.v).toBuffer());
    } else if (a.kind === "u16") {
      const b = Buffer.alloc(2); b.writeUInt16LE(a.v); parts.push(b);
    } else {
      const b = Buffer.alloc(8); b.writeBigUInt64LE(BigInt(a.v)); parts.push(b);
    }
  }
  return Buffer.concat(parts);
}

/** ProgramData: u32 tag(3) | u64 slot | 1-byte Option | 32-byte authority. */
function upgradeAuthorityOf(data) {
  if (data.length < 45 || data.readUInt32LE(0) !== 3 || data[12] !== 1) return null;
  return new PublicKey(data.subarray(13, 45));
}

async function main() {
  const conn = new Connection(RPC, "confirmed");
  const payer = loadKeypair(PAYER_PATH);
  console.log("mainnet-init-configs");
  console.log("  RPC   :", RPC);
  console.log("  payer :", payer.publicKey.toBase58());
  console.log("  mode  :", LIVE ? "LIVE — will sign" : "DRY RUN — simulate only");
  if (!/mainnet/.test(RPC)) throw new Error(`RPC is not mainnet: ${RPC}`);

  let done = 0, skipped = 0;
  for (const p of PROGRAMS) {
    console.log(`\n── ${p.name}`);
    const kpPath = join(KEYS_DIR, `${p.name}-mainnet.json`);
    const programId = loadKeypair(kpPath).publicKey;
    console.log("   program :", programId.toBase58());

    const idlPath = resolve(REPO, p.idl);
    if (!existsSync(idlPath)) {
      throw new Error(`IDL missing: ${p.idl}\n  Run 'anchor build' in its workspace. Refusing to guess the account order.`);
    }
    const idl = JSON.parse(readFileSync(idlPath, "utf8"));
    const ix = idl.instructions.find((i) => i.name === "initialize_config");
    if (!ix) throw new Error(`${p.name}: initialize_config missing from its IDL`);

    // Guard 1 — the IDL's account order is what we assume.
    const order = ix.accounts.map((a) => a.name);
    if (JSON.stringify(order) !== JSON.stringify(p.accounts)) {
      throw new Error(`${p.name}: account order changed.\n  IDL:      ${order.join(", ")}\n  expected: ${p.accounts.join(", ")}`);
    }
    // Guard 2 — the arg count matches.
    const args = p.args();
    if (ix.args.length !== args.length) {
      throw new Error(`${p.name}: expected ${args.length} args, IDL declares ${ix.args.length} (${ix.args.map(a=>a.name).join(", ")})`);
    }
    console.log("   accounts:", order.join(", "));

    const [config] = PublicKey.findProgramAddressSync([Buffer.from("config")], programId);
    const [programData] = PublicKey.findProgramAddressSync([programId.toBuffer()], BPF_LOADER);

    // Guard 3 — idempotent.
    if (await conn.getAccountInfo(config)) {
      console.log("   · already initialized, skipping");
      skipped++; continue;
    }
    // Guard 4 — payer really is the upgrade authority (every one of these
    // contexts constrains program_data.upgrade_authority_address == payer).
    const pd = await conn.getAccountInfo(programData);
    if (!pd) throw new Error(`${p.name}: ProgramData ${programData.toBase58()} not found — is it deployed?`);
    const auth = upgradeAuthorityOf(pd.data);
    if (!auth || !auth.equals(payer.publicKey)) {
      throw new Error(`${p.name}: payer is not the upgrade authority (on-chain ${auth?.toBase58() ?? "immutable"})`);
    }

    const metas = order.map((n) => {
      switch (n) {
        case "config":         return { pubkey: config, isSigner: false, isWritable: true };
        case "payer":
        case "authority":      return { pubkey: payer.publicKey, isSigner: true, isWritable: true };
        case "program":        return { pubkey: programId, isSigner: false, isWritable: false };
        case "program_data":   return { pubkey: programData, isSigner: false, isWritable: false };
        case "system_program": return { pubkey: SystemProgram.programId, isSigner: false, isWritable: false };
        default: throw new Error(`${p.name}: unmapped account "${n}"`);
      }
    });

    const instruction = new TransactionInstruction({
      programId, keys: metas,
      data: encode(ix.discriminator, args, payer.publicKey),
    });

    // Guard 5 — simulate before sending; abort the whole run on any error.
    const tx = new Transaction().add(instruction);
    tx.feePayer = payer.publicKey;
    tx.recentBlockhash = (await conn.getLatestBlockhash("confirmed")).blockhash;
    const sim = await conn.simulateTransaction(tx);
    if (sim.value.err) {
      for (const l of sim.value.logs ?? []) console.log("     ", l);
      throw new Error(`${p.name}: simulation FAILED ${JSON.stringify(sim.value.err)} — nothing sent`);
    }
    console.log("   simulation clean ✓");

    if (!LIVE) { console.log("   [dry-run] not sending"); continue; }

    const sig = await sendAndConfirmTransaction(conn, new Transaction().add(instruction), [payer], { commitment: "confirmed" });
    console.log("   ✓ tx:", sig);
    const acc = await conn.getAccountInfo(config);
    if (!acc) throw new Error(`${p.name}: Config missing after init`);
    console.log(`   ✓ config ${config.toBase58()} (${acc.data.length} bytes)`);
    done++;
  }

  console.log(`\n${LIVE ? "✅" : "DRY RUN"} — ${done} initialized, ${skipped} already present.`);
  if (!LIVE) console.log("Re-run with CONFIRM=INIT-MAINNET to sign.");
}

main().catch((e) => { console.error("\n❌", e.message ?? e); process.exit(1); });
