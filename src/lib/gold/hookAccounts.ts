// The gold transfer hook's accounts, for every client transfer of a Gold
// launch mint (docs/TOKEN_CONTRACTS_SPEC.md §3).
//
// ISOMORPHIC (`@solana/web3.js` + `@solana/spl-token` only).
//
// ── WHY THIS IS DERIVED LOCALLY, UNLIKE THE PAPER-HANDS RESOLVER ──
// src/lib/marketing/client/hookAccounts.ts reads the validation account over
// RPC and lets spl-token resolve the extras, because the paper-hands list has
// a literal key (the Allocation) a client should not keep a copy of. The gold
// list is FOUR PDAs OF THE GOLD PROGRAM and nothing else — config, vault, the
// source owner's row, the destination owner's row — every one derivable from
// the mint and the two owners the caller already knows. Deriving them here
// has one consequence that matters: the destination row is seeded on the
// destination token account's OWNER bytes, and spl-token's resolver reads
// those bytes off the chain, so it fails when the buyer's ATA is created in
// the same transaction as the buy (the common first-buy shape). A local
// derivation needs no account to exist yet. The order is the one spl-token
// appends in (extras, then the hook program, then the validation account), so
// a transaction looks the same whichever path built it; the on-chain resolver
// finds every account by key.
//
// The venues read the config and vault out of the SAME remaining accounts
// (launchpad `find_gold_route`, DEX `find_gold_route`), so appending these is
// also what routes the creator leg to the holders' vault — a Gold trade sent
// without them is refused GoldAccountsMissing before any lamport moves.

import { Connection, PublicKey, TransactionInstruction, type AccountMeta } from "@solana/web3.js";
import { MintNotFoundError, readMintTransferInfo } from "@/lib/marketing/client/hookAccounts";
import {
  GoldProgramNotConfiguredError,
  extraAccountMetasPda,
  goldConfigPda,
  goldProgramId,
  goldVaultPda,
  holderStatePda,
  isGoldProgramConfigured,
} from "@/lib/gold/pda";

/** True when `hookProgram` (as read off a mint by readMintTransferInfo) is
 *  the configured Gold program. */
export function isGoldHookProgram(hookProgram: PublicKey | null): boolean {
  return hookProgram !== null && isGoldProgramConfigured() && hookProgram.equals(goldProgramId());
}

/** True when `mint` carries the gold hook. False for a legacy mint, a
 *  hook-less or paper-hands Token-2022 mint, an unconfigured Gold program,
 *  or a mint that does not exist. */
export async function isGoldMint(connection: Connection, mint: PublicKey): Promise<boolean> {
  if (!isGoldProgramConfigured()) return false;
  try {
    return isGoldHookProgram((await readMintTransferInfo(connection, mint)).hookProgram);
  } catch (e) {
    if (e instanceof MintNotFoundError) return false;
    throw e;
  }
}

/** The six metas Execute needs beyond the transfer's own four, in the order
 *  the validation list declares them (extras 5–8) followed by the hook program
 *  and the validation account — exactly what `addExtraAccountMetasForExecute`
 *  would append. */
export function goldHookAccountMetas(
  mint: PublicKey,
  sourceOwner: PublicKey,
  destinationOwner: PublicKey
): AccountMeta[] {
  if (!isGoldProgramConfigured()) throw new GoldProgramNotConfiguredError();
  return [
    { pubkey: goldConfigPda(mint), isSigner: false, isWritable: true },
    // Writable: the venue credits the creator leg to it in this transaction.
    { pubkey: goldVaultPda(mint), isSigner: false, isWritable: true },
    { pubkey: holderStatePda(mint, sourceOwner), isSigner: false, isWritable: true },
    { pubkey: holderStatePda(mint, destinationOwner), isSigner: false, isWritable: true },
    { pubkey: goldProgramId(), isSigner: false, isWritable: false },
    { pubkey: extraAccountMetasPda(mint), isSigner: false, isWritable: false },
  ];
}

/**
 * Append the gold hook's accounts to `ix` for the transfer whose SOURCE token
 * account is owned by `sourceOwner` and whose DESTINATION is owned by
 * `destinationOwner`, in place, and return `ix`. A key already present keeps
 * its slot and gains the writable flag if the hook needs it (a self-transfer
 * resolves both rows to one account; a Big Red fire forwards one union to
 * several legs) — Solana dedupes account metas by key, so this is tidiness,
 * not correctness.
 */
export function appendGoldHookAccounts(
  ix: TransactionInstruction,
  mint: PublicKey,
  sourceOwner: PublicKey,
  destinationOwner: PublicKey
): TransactionInstruction {
  for (const meta of goldHookAccountMetas(mint, sourceOwner, destinationOwner)) {
    const existing = ix.keys.find((k) => k.pubkey.equals(meta.pubkey));
    if (existing) {
      existing.isWritable = existing.isWritable || meta.isWritable;
    } else {
      ix.keys.push(meta);
    }
  }
  return ix;
}
