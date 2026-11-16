// sigma-fee-sharing's three instructions, built in the house style of
// src/lib/solana/programs.ts: explicit keys in the program's declared order,
// the discriminator verbatim from the IDL (target/idl/sigma_fee_sharing.json),
// no Anchor at runtime.
//
// ISOMORPHIC (`@solana/web3.js` only) — the hook, the localnet suite and any
// keeper build through these.
//
// Every foreign account below is seeds-bound in the fee program AND re-derived
// by the venue it belongs to, so a wrong address fails account validation
// before a lamport moves; nothing here is a caller's choice except the signer.

import { ComputeBudgetProgram, PublicKey, SystemProgram, TransactionInstruction, type AccountMeta } from "@solana/web3.js";
import { DEX_PROGRAM_ID, deriveDexPool } from "@/lib/solana/dexPrograms";
import {
  SIGMA_PROGRAM_ID,
  deriveBigRedState,
  deriveLaunchSplit,
  deriveSigmaMarket,
  deriveSigmaQuoteConfig,
} from "@/lib/solana/programs";
import {
  FEE_SHARING_CREATE_COMPUTE_UNITS,
  FEE_SHARING_DISTRIBUTE_COMPUTE_UNITS,
  FEE_SHARING_LOCK_COMPUTE_UNITS,
  MAX_SHAREHOLDERS,
} from "./constants";
import type { Shareholder } from "./decode";
import {
  FeeSharingProgramNotConfiguredError,
  SIGMA_FEE_SHARING_PROGRAM_ID,
  feeSharingAddresses,
  isFeeSharingProgramConfigured,
} from "./pda";

// sha256("global:<name>")[..8], verbatim from target/idl/sigma_fee_sharing.json
// (the fee crate's `discriminators_are_pinned` test holds the same bytes).
const IX_CREATE_FEE_SHARING_CONFIG_DISCRIMINATOR = Uint8Array.from([195, 78, 86, 76, 111, 52, 251, 213]);
const IX_UPDATE_FEE_SHARES_V2_DISCRIMINATOR = Uint8Array.from([111, 251, 49, 6, 78, 78, 106, 18]);
const IX_DISTRIBUTE_CREATOR_FEES_V2_DISCRIMINATOR = Uint8Array.from([255, 203, 19, 79, 244, 68, 8, 159]);

/** create_fee_sharing_config: fifteen named accounts, no remaining. The
 *  fifteenth is the launchpad's ["quote_vault", mint] — the SOL lock. */
export const CREATE_FEE_SHARING_CONFIG_ACCOUNT_COUNT = 15;
/** update_fee_shares_v2 and distribute_creator_fees_v2: seven named accounts,
 *  then one per shareholder. */
export const FEE_SHARES_NAMED_ACCOUNT_COUNT = 7;

const RO = (pubkey: PublicKey): AccountMeta => ({ pubkey, isSigner: false, isWritable: false });
const RW = (pubkey: PublicKey): AccountMeta => ({ pubkey, isSigner: false, isWritable: true });

function requireProgram(): void {
  if (!isFeeSharingProgramConfigured()) throw new FeeSharingProgramNotConfiguredError();
}

/** The compute-budget instruction each fee sharing transaction leads with.
 *  Summed when the create and the lock share one transaction. */
export function feeSharingComputeBudgetInstruction(
  kinds: readonly ("create" | "lock" | "distribute")[]
): TransactionInstruction {
  const units = kinds.reduce(
    (sum, k) =>
      sum +
      (k === "create"
        ? FEE_SHARING_CREATE_COMPUTE_UNITS
        : k === "lock"
          ? FEE_SHARING_LOCK_COMPUTE_UNITS
          : FEE_SHARING_DISTRIBUTE_COMPUTE_UNITS),
    0
  );
  return ComputeBudgetProgram.setComputeUnitLimit({ units });
}

/**
 * sigma_fee_sharing::create_fee_sharing_config() — no args.
 *
 * Creates the mint's config (admin = `creator`, the list = the creator alone
 * at the whole, unlocked) and, by CPI in the same instruction, has the
 * launchpad hand the market's WHOLE creator leg over to it
 * (`hand_over_creator_fees`): the handoff record is written, BigRedState gets
 * the handed-over flag, both venue fee vaults are topped up to rent so no
 * trader pays a first-credit top-up, a migrated market's pool is re-pointed
 * at the config, and the market is locked onto SOL for life. All or nothing.
 *
 * THE SOL LOCK (the last account). The config holds lamports only, so a shared
 * market must never become a pair market. `init_quote_config` is deployed and
 * its account list is frozen — it is NOT changed. The handover instead leaves
 * a `NativeQuoteLock` at ["quote_vault", mint], the very account that
 * instruction has to create, so it fails in the system program ("already in
 * use") from then on. A Zero Capital launch already has that lock from birth;
 * the handover accepts it as it stands.
 *
 * `creator` must be the market's creator (the launchpad's `has_one`) and pays
 * every lamport of rent: the config's, the record's, the lock's (when it is
 * not there yet) and the two vault top-ups.
 *
 * The launchpad refuses when Big Red is enabled (HandoffBigRedEnabled, 6117),
 * on a pair market (HandoffQuoteMarket, 6118) and on a market with no split
 * record; a second call fails at the account `init`. `dex_pool` is named
 * whether or not the market has migrated — before migration it is simply an
 * address nothing lives at.
 */
export function buildCreateFeeSharingConfigInstruction(args: {
  mint: PublicKey;
  creator: PublicKey;
}): TransactionInstruction {
  requireProgram();
  const a = feeSharingAddresses(args.mint);
  return new TransactionInstruction({
    programId: SIGMA_FEE_SHARING_PROGRAM_ID,
    keys: [
      { pubkey: args.creator, isSigner: true, isWritable: true },
      RO(args.mint),
      RW(a.config),
      RO(deriveSigmaMarket(args.mint)[0]),
      RO(deriveLaunchSplit(args.mint)[0]),
      RW(deriveBigRedState(args.mint)[0]),
      RO(deriveSigmaQuoteConfig(args.mint)[0]),
      RW(a.creatorHandoff),
      RW(a.launchpadFeeVault),
      RW(a.dexFeeVault),
      RW(deriveDexPool(args.mint)[0]),
      RO(SIGMA_PROGRAM_ID),
      RO(DEX_PROGRAM_ID),
      RO(SystemProgram.programId),
      RW(a.quoteLock),
    ],
    data: Buffer.from(IX_CREATE_FEE_SHARING_CONFIG_DISCRIMINATOR),
  });
}

/** The seven named accounts the lock and a distribution share after their
 *  signer: the config, its two venue vaults (both REQUIRED and address-pinned,
 *  so a sweep can never skip a venue) and the three programs. */
function sweepKeys(mint: PublicKey): AccountMeta[] {
  const a = feeSharingAddresses(mint);
  return [
    RW(a.config),
    RW(a.launchpadFeeVault),
    RW(a.dexFeeVault),
    RO(SIGMA_PROGRAM_ID),
    RO(DEX_PROGRAM_ID),
    RO(SystemProgram.programId),
  ];
}

/** Borsh `Vec<Shareholder>`: a 4-byte count, then address + share per entry. */
function encodeShareholders(list: readonly Shareholder[]): Buffer {
  const out = Buffer.alloc(4 + list.length * 34);
  out.writeUInt32LE(list.length, 0);
  list.forEach((s, i) => {
    s.address.toBuffer().copy(out, 4 + i * 34);
    out.writeUInt16LE(s.shareBps, 4 + i * 34 + 32);
  });
  return out;
}

/**
 * sigma_fee_sharing::update_fee_shares_v2(shareholders) — THE LOCK.
 *
 * `admin` (the config's creator) writes the share list. It can be written
 * exactly once: this instruction sets `admin_revoked`, and nothing can change
 * the list, the admin or that flag afterwards. Before the write the program
 * sweeps both venues and pays everything the config holds to the admin, so
 * fees earned before the lock are the creator's.
 *
 * Remaining accounts: one per shareholder, IN THE LIST'S ORDER, each
 * WRITABLE. Each must already be a funded, System-owned wallet
 * (ShareholderNotFundedWallet, 6009). The admin may be one of them.
 *
 * Throws on a list the wire cannot carry (count, a share that is not a
 * positive u16); the list's RULE is validateShareList's job, before this.
 * The count checked here is the PROGRAM's ten (MAX_SHAREHOLDERS) — this is
 * the wire builder, shared with the localnet suite. A list written through
 * Sigma is capped at seven by that rule (MAX_CONFIGURABLE_SHAREHOLDERS) so
 * that the create and this lock always fit one transaction; the measured
 * sizes are beside useSigma's `shareListExecutionPlan`.
 */
export function buildUpdateFeeSharesV2Instruction(args: {
  mint: PublicKey;
  admin: PublicKey;
  shareholders: readonly Shareholder[];
}): TransactionInstruction {
  requireProgram();
  if (args.shareholders.length < 1 || args.shareholders.length > MAX_SHAREHOLDERS) {
    throw new Error(`a share list holds 1..${MAX_SHAREHOLDERS} shareholders, got ${args.shareholders.length}`);
  }
  for (const s of args.shareholders) {
    if (!Number.isInteger(s.shareBps) || s.shareBps <= 0 || s.shareBps > 0xffff) {
      throw new Error(`shareBps must be a positive whole number, got ${s.shareBps}`);
    }
  }
  return new TransactionInstruction({
    programId: SIGMA_FEE_SHARING_PROGRAM_ID,
    keys: [
      { pubkey: args.admin, isSigner: true, isWritable: true },
      ...sweepKeys(args.mint),
      ...args.shareholders.map((s) => RW(s.address)),
    ],
    data: Buffer.concat([Buffer.from(IX_UPDATE_FEE_SHARES_V2_DISCRIMINATOR), encodeShareholders(args.shareholders)]),
  });
}

/**
 * sigma_fee_sharing::distribute_creator_fees_v2() — no args, PERMISSIONLESS.
 *
 * Sweeps both venues into the config, then pays every shareholder their part
 * of what the config holds above its rent floor and its earmarks. A
 * shareholder that cannot be paid right now (an empty or program-owned
 * wallet) has their cut earmarked in the config instead — nobody else's cut
 * shrinks and the call does not fail.
 *
 * `payer` signs and pays the network fee only; it carries no authority and
 * need not be a shareholder.
 *
 * Remaining accounts: EVERY shareholder of the config, in the config's own
 * order, each WRITABLE — pass `config.shareholders` as decoded. A wrong count
 * or address is ShareholderAccountsMismatch (6007); a read-only one is
 * ShareholderNotWritable (6008). Neither is ever treated as a deferral.
 */
export function buildDistributeCreatorFeesV2Instruction(args: {
  mint: PublicKey;
  payer: PublicKey;
  shareholders: readonly PublicKey[];
}): TransactionInstruction {
  requireProgram();
  return new TransactionInstruction({
    programId: SIGMA_FEE_SHARING_PROGRAM_ID,
    keys: [
      { pubkey: args.payer, isSigner: true, isWritable: false },
      ...sweepKeys(args.mint),
      ...args.shareholders.map(RW),
    ],
    data: Buffer.from(IX_DISTRIBUTE_CREATOR_FEES_V2_DISCRIMINATOR),
  });
}
