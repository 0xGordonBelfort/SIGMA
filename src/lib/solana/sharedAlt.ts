// The ONE shared SIGMA address lookup table (t35u) — pump.fun's pattern.
//
// pump.fun sends create_v2 + create-ATA + buy as ONE v0 transaction that
// loads its global accounts (programs, fee recipients, token programs,
// sysvars, Jito's marker) from a single shared, long-lived lookup table
// (mainnet Hyif6eWb8x88RVrvjPfabsgRYnwkVnyByEXTVTXbUcyP, 184 addresses). The
// coin's own PDAs are never in it. SIGMA does the same: this table holds
// ONLY addresses every launch and trade shares — never a mint, a market, a
// creator or anything derived from them — so it is created ONCE per cluster
// (scripts/create-shared-alt.ts) and never per launch.
//
// A lookup table only shortens a VERSION-0 transaction: each address it
// supplies costs a 1-byte index instead of a 32-byte key. Signers (the
// creator, the mint keypair) and every instruction's PROGRAM id can never be
// loaded from a table — they stay in the static key list — and an address
// keeps its writable/readonly role through the table's writable/readonly
// index lists.
import {
  AddressLookupTableAccount,
  ComputeBudgetProgram,
  PublicKey,
  SystemProgram,
  SYSVAR_RECENT_BLOCKHASHES_PUBKEY,
  SYSVAR_RENT_PUBKEY,
  type Connection,
} from "@solana/web3.js";
import { ASSOCIATED_TOKEN_PROGRAM_ID, TOKEN_2022_PROGRAM_ID, TOKEN_PROGRAM_ID } from "@solana/spl-token";
import { pickProgramId } from "@/lib/solana/programIds";
import { goldProgramId } from "@/lib/gold/pda";
import { JITO_TIP_ACCOUNTS } from "@/lib/launchpad/sniperMode";
import { SIGMA_PROGRAM_ID, deriveSigmaConfig } from "./programs";

/** NEXT_PUBLIC_SIGMA_SHARED_ALT (devnet) / NEXT_PUBLIC_SIGMA_SHARED_ALT_MAINNET.
 *  Unset ⇒ null: the atomic launch then sends a LEGACY transaction when it
 *  fits and refuses when it does not (see useSigma.createSplitLaunch). */
export function sharedAltAddress(): PublicKey | null {
  const raw = pickProgramId(
    "NEXT_PUBLIC_SIGMA_SHARED_ALT",
    process.env.NEXT_PUBLIC_SIGMA_SHARED_ALT,
    process.env.NEXT_PUBLIC_SIGMA_SHARED_ALT_MAINNET
  );
  if (!raw) return null;
  try {
    return new PublicKey(raw);
  } catch {
    return null;
  }
}

/** Every address the table should hold, in a fixed order (the order the
 *  create script extends it in). All GLOBAL: identical for every launch on
 *  the cluster. `treasury` is Config.platform_treasury, read on chain by the
 *  caller (requireTreasury) — passed in rather than guessed. Program ids are
 *  included the way pump.fun includes its own: harmless (the compiler keeps
 *  an INVOKED program static) and useful when they appear only as accounts
 *  (Token-2022, the Gold hook program, System when no tip is sent). */
export function sharedAltAddresses(treasury: PublicKey): PublicKey[] {
  const list = [
    deriveSigmaConfig()[0],
    treasury,
    goldProgramId(),
    TOKEN_2022_PROGRAM_ID,
    TOKEN_PROGRAM_ID,
    ASSOCIATED_TOKEN_PROGRAM_ID,
    SystemProgram.programId,
    SYSVAR_RENT_PUBKEY,
    // The HELD launch (a delayed launch with a creator buy, signed ahead and
    // sent at the open) is a durable-nonce transaction: AdvanceNonceAccount
    // names this sysvar. Loaded from the table it costs 1 byte; static, 32 —
    // most of the held worst case's 41-byte cushion (verify-launch-tx-budget §4).
    SYSVAR_RECENT_BLOCKHASHES_PUBKEY,
    ComputeBudgetProgram.programId,
    SIGMA_PROGRAM_ID,
    ...JITO_TIP_ACCOUNTS.map((a) => new PublicKey(a)),
  ];
  const seen = new Set<string>();
  return list.filter((k) => {
    const s = k.toBase58();
    if (seen.has(s)) return false;
    seen.add(s);
    return true;
  });
}

/** The addresses the atomic create + buy actually LOADS from the table
 *  (verify-launch-tx-budget's required-subset check): writable config +
 *  treasury (+ the Jito tip account on a Sniper launch), read-only gold
 *  program + Token-2022 + the ATA program (an account of `buy`, which creates
 *  the creator's ATA by CPI — no longer an invoked program) (+ System when no
 *  tip is sent, since it is then an account, not an invoked program). Missing
 *  any of them costs 31 bytes against the cushion, so all are required. */
export function sharedAltRequired(treasury: PublicKey): PublicKey[] {
  return [
    deriveSigmaConfig()[0],
    treasury,
    goldProgramId(),
    TOKEN_2022_PROGRAM_ID,
    ASSOCIATED_TOKEN_PROGRAM_ID,
    SystemProgram.programId,
    ...JITO_TIP_ACCOUNTS.map((a) => new PublicKey(a)),
  ];
}

/** What a HELD launch (durable nonce) additionally loads from the table: the
 *  RecentBlockhashes sysvar its AdvanceNonceAccount names. A table missing it
 *  costs the held launch 31 bytes of its 41-byte worst-case cushion. */
export function sharedAltRequiredForHeldLaunch(treasury: PublicKey): PublicKey[] {
  return [...sharedAltRequired(treasury), SYSVAR_RECENT_BLOCKHASHES_PUBKEY];
}

export type SharedAltLoad =
  | { table: AddressLookupTableAccount; reason?: undefined }
  | { table: null; reason: string };

/** Fetch and check the configured table. Never throws: a missing, closed,
 *  deactivated or incomplete table is reported, and the caller decides.
 *
 *  "Incomplete" is measured against what the transaction will LOAD. The
 *  default is the atomic launch's list (`sharedAltRequired`), which does not
 *  include the RecentBlockhashes sysvar — the atomic launch never names it.
 *  A HELD launch (durable nonce, `withDurableNonce`) does, so its caller must
 *  pass `{ heldLaunch: true }`: that checks `sharedAltRequiredForHeldLaunch`
 *  and refuses a table without the sysvar, which would otherwise pass and
 *  cost the held launch 31 of its 41 spare bytes. No caller passes it yet —
 *  held launches are not wired into the app (DELAY_WITH_FIRST_BUY, option e).
 *  The table create-shared-alt.ts builds always holds the sysvar. */
export async function loadSharedAlt(
  connection: Connection,
  treasury: PublicKey,
  opts: { heldLaunch?: boolean } = {}
): Promise<SharedAltLoad> {
  const key = sharedAltAddress();
  if (!key) return { table: null, reason: "NEXT_PUBLIC_SIGMA_SHARED_ALT is not set for this cluster" };
  let table: AddressLookupTableAccount | null;
  try {
    table = (await connection.getAddressLookupTable(key)).value;
  } catch (e) {
    return { table: null, reason: `could not read the shared lookup table: ${(e as Error).message}` };
  }
  if (!table) return { table: null, reason: `shared lookup table ${key.toBase58()} does not exist on this cluster` };
  if (!table.isActive()) return { table: null, reason: `shared lookup table ${key.toBase58()} is deactivated` };
  const have = new Set(table.state.addresses.map((a) => a.toBase58()));
  const required = opts.heldLaunch ? sharedAltRequiredForHeldLaunch(treasury) : sharedAltRequired(treasury);
  const missing = required.filter((a) => !have.has(a.toBase58()));
  if (missing.length > 0) {
    return { table: null, reason: `shared lookup table is missing ${missing.map((m) => m.toBase58()).join(", ")}` };
  }
  return { table };
}
