/**
 * create-shared-alt.ts — create (or extend) THE shared SIGMA address lookup
 * table for one cluster (t35u). ONE table per cluster, reused by every launch
 * and trade — pump.fun's model (its mainnet table
 * Hyif6eWb8x88RVrvjPfabsgRYnwkVnyByEXTVTXbUcyP holds 184 global addresses and
 * is never per-coin). It holds ONLY global addresses (src/lib/solana/
 * sharedAlt.ts → sharedAltAddresses): never a mint, market, creator or PDA
 * derived from one.
 *
 * PRE-FLIGHT, IN BOTH MODES — the script refuses to print a list, let alone
 * send anything, unless all of these hold:
 *
 *   1. NEXT_PUBLIC_SOLANA_NETWORK is set explicitly (devnet | testnet |
 *      mainnet-beta). The app defaults it to devnet; this script does not
 *      guess.
 *   2. The launchpad and Gold program ids are set for THAT network:
 *      NEXT_PUBLIC_SIGMA_PROGRAM_ID + NEXT_PUBLIC_SIGMA_GOLD_PROGRAM_ID on
 *      devnet/testnet, their _MAINNET twins on mainnet-beta (the only names
 *      the app reads there — src/lib/solana/programIds.ts). Unset, both fall
 *      back to PublicKey.default: the Gold program then collapses into the
 *      System program and is silently de-duplicated OUT of the table, and the
 *      Config entry is derived under the wrong program. Both values are
 *      printed for eyeballing.
 *      Each must also EQUAL the `declare_id!` in its program's source
 *      (programs/sigma-launchpad, programs/sigma-gold): Anchor refuses to run
 *      at any other id, so a key that differs cannot be that program. "Set and
 *      deployed" alone is not enough — a builtin or a sibling Sigma program
 *      pasted as the Gold id would pass, take the Gold slot, or (ComputeBudget,
 *      SPL Token, System…) be de-duplicated away with the real Gold program
 *      never listed.
 *   3. SOLANA_RPC_URL is set and its genesis hash is NEXT_PUBLIC_SOLANA_NETWORK's
 *      (a custom RPC URL does not name its cluster; the genesis hash does).
 *   4. Both programs exist on that cluster, are executable, and are owned by
 *      the upgradeable BPF loader (as every Sigma program is).
 *   5. --treasury equals Config.platform_treasury as read on chain (Config =
 *      the launchpad's ["config"] PDA, owned by the launchpad).
 *
 * DRY RUN BY DEFAULT — the pre-flight READS the cluster (genesis hash, two
 * program accounts, Config); after that it prints the address list and the
 * transactions it would send. It sends nothing and reads no keypair:
 *
 *   NEXT_PUBLIC_SOLANA_NETWORK=devnet SOLANA_RPC_URL=https://api.devnet.solana.com \
 *   NEXT_PUBLIC_SIGMA_PROGRAM_ID=… NEXT_PUBLIC_SIGMA_GOLD_PROGRAM_ID=… \
 *   npx tsx scripts/create-shared-alt.ts --treasury <Config.platform_treasury>
 *
 * To actually create it (authority = the payer keypair; keep that key — it is
 * the only one that can extend the table later), add:
 *
 *     --keypair ~/.config/solana/id.json --execute
 *
 * Extend an existing table with whatever it lacks: add --table <address>.
 * Then set NEXT_PUBLIC_SIGMA_SHARED_ALT (devnet) or
 * NEXT_PUBLIC_SIGMA_SHARED_ALT_MAINNET to the printed address. A table can
 * be used one slot after its last extension.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  AddressLookupTableProgram,
  Connection,
  Keypair,
  PublicKey,
  Transaction,
  sendAndConfirmTransaction,
} from "@solana/web3.js";

/** Addresses per extend instruction: 20 keeps the extend tx well under the packet. */
const EXTEND_CHUNK = 20;

/** Slots to step back from the finalized slot for createLookupTable's recentSlot. */
const RECENT_SLOT_MARGIN = 20;

const BPF_UPGRADEABLE_LOADER = new PublicKey("BPFLoaderUpgradeab1e11111111111111111111111");

/** The id a program's source pins with `declare_id!("…")`. */
function declaredId(crateDir: string): PublicKey {
  const file = path.join(__dirname, "..", "programs", crateDir, "src", "lib.rs");
  const ids = [...fs.readFileSync(file, "utf8").matchAll(/^\s*declare_id!\("([1-9A-HJ-NP-Za-km-z]{32,44})"\)/gm)].map((m) => m[1]);
  if (ids.length !== 1) refuse(`expected exactly one declare_id! in programs/${crateDir}/src/lib.rs, found ${ids.length}`);
  return new PublicKey(ids[0]);
}

/** getGenesisHash per cluster — what identifies a cluster, whatever its URL. */
const GENESIS_HASH: Record<string, string> = {
  devnet: "EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG",
  testnet: "4uhcVJyU9pJkvQyS88uRDiswHXSCkY3zQawwpjk2NsNY",
  "mainnet-beta": "5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d",
};

class Refused extends Error {}
const refuse = (why: string): never => {
  throw new Refused(why);
};

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : undefined;
}

/** A program id from its env var: set, base58, and not the all-zero default. */
function requireProgramEnv(name: string): PublicKey {
  const raw = process.env[name]?.trim();
  if (!raw) refuse(`${name} is not set`);
  let key: PublicKey;
  try {
    key = new PublicKey(raw!);
  } catch {
    return refuse(`${name}="${raw}" is not a base58 public key`);
  }
  if (key.equals(PublicKey.default)) refuse(`${name} is the all-zero default key`);
  return key;
}

/** The RPC's host only: provider URLs carry API keys in the path or query. */
function rpcHost(url: string): string {
  try {
    return new URL(url).host;
  } catch {
    return refuse(`SOLANA_RPC_URL is not a URL`);
  }
}

async function main() {
  const execute = process.argv.includes("--execute");

  // ── 1. Network ────────────────────────────────────────────────────────────
  const network = process.env.NEXT_PUBLIC_SOLANA_NETWORK?.trim();
  if (!network) refuse("NEXT_PUBLIC_SOLANA_NETWORK is not set (devnet | testnet | mainnet-beta)");
  const expectedGenesis = GENESIS_HASH[network!];
  if (!expectedGenesis) refuse(`NEXT_PUBLIC_SOLANA_NETWORK="${network}" is not devnet, testnet or mainnet-beta`);

  // ── 2. Program ids, under the names the app reads on this network ────────
  const suffix = network === "mainnet-beta" ? "_MAINNET" : "";
  const sigmaVar = `NEXT_PUBLIC_SIGMA_PROGRAM_ID${suffix}`;
  const goldVar = `NEXT_PUBLIC_SIGMA_GOLD_PROGRAM_ID${suffix}`;
  const sigmaProgram = requireProgramEnv(sigmaVar);
  const goldProgram = requireProgramEnv(goldVar);
  if (sigmaProgram.equals(goldProgram)) refuse(`${sigmaVar} and ${goldVar} are the same key`);
  for (const [name, key, crate] of [
    [sigmaVar, sigmaProgram, "sigma-launchpad"],
    [goldVar, goldProgram, "sigma-gold"],
  ] as const) {
    const declared = declaredId(crate);
    if (!key.equals(declared)) {
      refuse(`${name}=${key.toBase58()} is not programs/${crate}'s declare_id! (${declared.toBase58()}) — that program cannot run at any other id`);
    }
  }

  const treasuryArg = arg("treasury");
  if (!treasuryArg) refuse("--treasury <Config.platform_treasury> is required");
  let treasury: PublicKey;
  try {
    treasury = new PublicKey(treasuryArg!);
  } catch {
    return refuse(`--treasury "${treasuryArg}" is not a base58 public key`);
  }

  // The app modules read the env at import time, so import them only now —
  // and confirm they resolved the very keys checked above.
  const { sharedAltAddresses } = await import("../src/lib/solana/sharedAlt");
  const { SIGMA_PROGRAM_ID, deriveSigmaConfig } = await import("../src/lib/solana/programs");
  const { goldProgramId } = await import("../src/lib/gold/pda");
  const { decodeConfigAccount } = await import("../src/lib/solana/marketDecode");
  if (!SIGMA_PROGRAM_ID.equals(sigmaProgram)) {
    refuse(`the app resolved the launchpad as ${SIGMA_PROGRAM_ID.toBase58()}, not ${sigmaVar}=${sigmaProgram.toBase58()}`);
  }
  if (!goldProgramId().equals(goldProgram)) {
    refuse(`the app resolved the Gold program as ${goldProgramId().toBase58()}, not ${goldVar}=${goldProgram.toBase58()}`);
  }

  // ── 3. The RPC is that network ───────────────────────────────────────────
  const rpc = process.env.SOLANA_RPC_URL?.trim();
  if (!rpc) refuse("SOLANA_RPC_URL is not set (the pre-flight reads the cluster in both modes)");
  const host = rpcHost(rpc!);
  const connection = new Connection(rpc!, "confirmed");
  let genesis: string;
  try {
    genesis = await connection.getGenesisHash();
  } catch (e) {
    return refuse(`could not read the genesis hash from ${host}: ${(e as Error).message}`);
  }
  if (genesis !== expectedGenesis) {
    const actual = Object.entries(GENESIS_HASH).find(([, h]) => h === genesis)?.[0] ?? "an unknown cluster";
    refuse(`SOLANA_RPC_URL (${host}) is ${actual} (genesis ${genesis}), but NEXT_PUBLIC_SOLANA_NETWORK is ${network}`);
  }

  // ── 4. Both programs are deployed there ──────────────────────────────────
  for (const [name, key] of [
    [sigmaVar, sigmaProgram],
    [goldVar, goldProgram],
  ] as const) {
    const acct = await connection.getAccountInfo(key);
    if (!acct) refuse(`${name}=${key.toBase58()} does not exist on ${network}`);
    if (!acct!.executable) refuse(`${name}=${key.toBase58()} exists on ${network} but is not an executable program`);
    if (!acct!.owner.equals(BPF_UPGRADEABLE_LOADER)) {
      refuse(`${name}=${key.toBase58()} is owned by ${acct!.owner.toBase58()}, not the upgradeable BPF loader`);
    }
  }

  // ── 5. --treasury is Config.platform_treasury ────────────────────────────
  const [configPda] = deriveSigmaConfig();
  const configAcct = await connection.getAccountInfo(configPda);
  if (!configAcct) refuse(`the launchpad Config ${configPda.toBase58()} does not exist on ${network} (program not initialized)`);
  if (!configAcct!.owner.equals(sigmaProgram)) {
    refuse(`Config ${configPda.toBase58()} is owned by ${configAcct!.owner.toBase58()}, not the launchpad`);
  }
  const config = decodeConfigAccount(configAcct!.data);
  if (!config) refuse(`Config ${configPda.toBase58()} does not decode as the launchpad's Config account`);
  if (config!.platformTreasury !== treasury!.toBase58()) {
    refuse(`--treasury ${treasury!.toBase58()} is not Config.platform_treasury (${config!.platformTreasury})`);
  }

  console.log("pre-flight passed — the values in use:");
  console.log(`  network                           ${network} (genesis ${genesis})`);
  console.log(`  SOLANA_RPC_URL host               ${host}`);
  console.log(`  ${sigmaVar.padEnd(33)} ${sigmaProgram.toBase58()}  (executable, = declare_id!)`);
  console.log(`  ${goldVar.padEnd(33)} ${goldProgram.toBase58()}  (executable, = declare_id!)`);
  console.log(`  Config                            ${configPda.toBase58()}  (authority ${config!.authority})`);
  console.log(`  --treasury                        ${treasury!.toBase58()}  (= Config.platform_treasury)`);

  const wanted = sharedAltAddresses(treasury!);
  const existingArg = arg("table");

  console.log(`\nshared SIGMA lookup table — ${wanted.length} global addresses:`);
  wanted.forEach((a, i) => console.log(`  [${i}] ${a.toBase58()}`));

  if (!execute) {
    const chunks = Math.ceil(wanted.length / EXTEND_CHUNK);
    console.log(
      `\nDRY RUN (reads only, nothing sent): would ${existingArg ? `extend ${existingArg}` : "create a table (authority = payer)"} ` +
        `and send ${chunks} extend transaction(s) of ≤${EXTEND_CHUNK} addresses. Re-run with --keypair <path> --execute.`
    );
    return;
  }

  const kpPath = (arg("keypair") ?? "~/.config/solana/id.json").replace(/^~/, os.homedir());
  const payer = Keypair.fromSecretKey(Uint8Array.from(JSON.parse(fs.readFileSync(kpPath, "utf8"))));

  let table: PublicKey;
  let have = new Set<string>();
  if (existingArg) {
    table = new PublicKey(existingArg);
    const acct = (await connection.getAddressLookupTable(table)).value;
    if (!acct) throw new Error(`table ${table.toBase58()} not found`);
    if (!acct.state.authority?.equals(payer.publicKey)) {
      throw new Error(`payer ${payer.publicKey.toBase58()} is not the table's authority`);
    }
    have = new Set(acct.state.addresses.map((a) => a.toBase58()));
  } else {
    // recentSlot must already be in the SlotHashes sysvar (the last 512
    // slots, never the current one). A load-balanced RPC can report a
    // "finalized" slot equal to the newest slot of the node that then
    // simulates — "N is not a recent slot" (hit on devnet, 2026-11-05).
    // Step back RECENT_SLOT_MARGIN slots: still far inside the window.
    const slot = (await connection.getSlot("finalized")) - RECENT_SLOT_MARGIN;
    const [ix, addr] = AddressLookupTableProgram.createLookupTable({
      authority: payer.publicKey,
      payer: payer.publicKey,
      recentSlot: slot,
    });
    const sig = await sendAndConfirmTransaction(connection, new Transaction().add(ix), [payer]);
    console.log(`created ${addr.toBase58()} (${sig})`);
    table = addr;
  }

  const missing = wanted.filter((a) => !have.has(a.toBase58()));
  for (let i = 0; i < missing.length; i += EXTEND_CHUNK) {
    const ix = AddressLookupTableProgram.extendLookupTable({
      lookupTable: table,
      authority: payer.publicKey,
      payer: payer.publicKey,
      addresses: missing.slice(i, i + EXTEND_CHUNK),
    });
    const sig = await sendAndConfirmTransaction(connection, new Transaction().add(ix), [payer]);
    console.log(`extended with ${Math.min(EXTEND_CHUNK, missing.length - i)} address(es) (${sig})`);
  }
  console.log(`\nNEXT_PUBLIC_SIGMA_SHARED_ALT=${table.toBase58()}   # or _MAINNET on mainnet`);
}

main().catch((e) => {
  console.error(e instanceof Refused ? `REFUSED: ${e.message}` : e instanceof Error ? e.message : e);
  process.exit(1);
});
