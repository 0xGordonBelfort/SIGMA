/**
 * create-shared-alt.ts — create (or extend) THE shared SIGMA address lookup
 * table for one cluster (t35u). ONE table per cluster, reused by every launch
 * and trade — pump.fun's model (its mainnet table
 * Hyif6eWb8x88RVrvjPfabsgRYnwkVnyByEXTVTXbUcyP holds 184 global addresses and
 * is never per-coin). It holds ONLY global addresses (src/lib/solana/
 * sharedAlt.ts → sharedAltAddresses): never a mint, market, creator or PDA
 * derived from one.
 *
 * DRY RUN BY DEFAULT — prints the address list and the transactions it would
 * send, touches no network:
 *
 *   NEXT_PUBLIC_SIGMA_PROGRAM_ID=… NEXT_PUBLIC_SIGMA_GOLD_PROGRAM_ID=… \
 *   npx tsx scripts/create-shared-alt.ts --treasury <Config.platform_treasury>
 *
 * To actually create it (authority = the payer keypair; keep that key — it is
 * the only one that can extend the table later):
 *
 *   SOLANA_RPC_URL=… npx tsx scripts/create-shared-alt.ts --treasury <pk> \
 *     --keypair ~/.config/solana/id.json --execute
 *
 * Extend an existing table with whatever it lacks: add --table <address>.
 * Then set NEXT_PUBLIC_SIGMA_SHARED_ALT (devnet) or
 * NEXT_PUBLIC_SIGMA_SHARED_ALT_MAINNET to the printed address. A table can
 * be used one slot after its last extension.
 */
import fs from "node:fs";
import os from "node:os";
import {
  AddressLookupTableProgram,
  Connection,
  Keypair,
  PublicKey,
  Transaction,
  sendAndConfirmTransaction,
} from "@solana/web3.js";
import { sharedAltAddresses } from "../src/lib/solana/sharedAlt";

/** Addresses per extend instruction: 20 keeps the extend tx well under the packet. */
const EXTEND_CHUNK = 20;

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : undefined;
}

async function main() {
  const execute = process.argv.includes("--execute");
  const treasuryArg = arg("treasury");
  if (!treasuryArg) throw new Error("--treasury <Config.platform_treasury> is required");
  const treasury = new PublicKey(treasuryArg);
  const wanted = sharedAltAddresses(treasury);
  const existingArg = arg("table");

  console.log(`shared SIGMA lookup table — ${wanted.length} global addresses:`);
  wanted.forEach((a, i) => console.log(`  [${i}] ${a.toBase58()}`));

  if (!execute) {
    const chunks = Math.ceil(wanted.length / EXTEND_CHUNK);
    console.log(
      `\nDRY RUN (no network): would ${existingArg ? `extend ${existingArg}` : "create a table (authority = payer)"} ` +
        `and send ${chunks} extend transaction(s) of ≤${EXTEND_CHUNK} addresses. Re-run with --keypair <path> --execute.`
    );
    return;
  }

  const rpc = process.env.SOLANA_RPC_URL;
  if (!rpc) throw new Error("SOLANA_RPC_URL is required with --execute");
  const kpPath = (arg("keypair") ?? "~/.config/solana/id.json").replace(/^~/, os.homedir());
  const payer = Keypair.fromSecretKey(Uint8Array.from(JSON.parse(fs.readFileSync(kpPath, "utf8"))));
  const connection = new Connection(rpc, "confirmed");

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
    const slot = await connection.getSlot("finalized");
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
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
