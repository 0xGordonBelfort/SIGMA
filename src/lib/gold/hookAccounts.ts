// The COMPOSITE transfer hook's accounts, for every client transfer of a Sigma
// launch mint (docs/fee-split-pivot-2026-10-11.md §6.3; Stream G §(b)).
//
// ISOMORPHIC (`@solana/web3.js` + `@solana/spl-token` only).
//
// Since the fee-split pivot EVERY new launch mint carries the sigma-gold hook
// (O1: one composite hook, one mint shape, hooked even when holders_bps == 0),
// and that hook does two jobs in one `execute`: Gold's holder tracking as
// before, THEN the paper-hands rule for a wallet that claimed from the
// launch's marketing allocation. Its validation list therefore declares FIVE
// extras, every one a PDA of the Gold program derived from the mint and the
// two OWNERS the caller already knows:
//
//   5  ["gold", mint]                     GoldConfig            writable
//   6  ["gold_vault", mint]               the lamport vault     writable
//   7  ["holder", mint, source owner]     HolderState           writable, absent tolerated
//   8  ["holder", mint, destination owner] HolderState          writable, absent tolerated
//   9  ["ph", mint, source owner]         PaperHandsRow         writable, absent tolerated
//
// ── WHY THIS IS DERIVED LOCALLY, NOT RESOLVED OVER RPC ──
// spl-token's resolver reads the validation account and then the SOURCE and
// DESTINATION token accounts' bytes to seed the owner rows, so it fails when
// the buyer's ATA is created in the same transaction as the buy (the common
// first-buy shape). A local derivation needs no account to exist yet. The
// order is the one spl-token appends in (extras, then the hook program, then
// the validation account), so a transaction looks the same whichever path
// built it; the on-chain resolver finds every account by key.
//
// The venues read the config and vault out of the SAME remaining accounts
// (launchpad `find_gold_route`, DEX `find_gold_route`) to route the holders
// cut, and the launchpad reads the ["split", mint] record and the team
// wallet beside them (`launchSplitKeys` in programs.ts) — appending these is
// what makes a split market route; a trade sent without them is refused
// before any lamport moves. The fifth extra is the row `execute` measures a
// claimant's outflow against: absent for a wallet that never claimed (the
// hook tolerates it), present and WRITABLE for one that did.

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
  paperHandsRowPda,
} from "@/lib/gold/pda";

/** How many extras the composite validation list declares (`size_of(5)`). */
export const GOLD_HOOK_EXTRA_COUNT = 5;

/** True when `hookProgram` (as read off a mint by readMintTransferInfo) is
 *  the configured Gold program. */
export function isGoldHookProgram(hookProgram: PublicKey | null): boolean {
  return hookProgram !== null && isGoldProgramConfigured() && hookProgram.equals(goldProgramId());
}

/** True when `mint` carries the gold hook. False for a legacy mint, a
 *  hook-less or retired-paper-hands Token-2022 mint, an unconfigured Gold
 *  program, or a mint that does not exist. */
export async function isGoldMint(connection: Connection, mint: PublicKey): Promise<boolean> {
  if (!isGoldProgramConfigured()) return false;
  try {
    return isGoldHookProgram((await readMintTransferInfo(connection, mint)).hookProgram);
  } catch (e) {
    if (e instanceof MintNotFoundError) return false;
    throw e;
  }
}

/** The SEVEN metas Execute needs beyond the transfer's own four, in the order
 *  the validation list declares them (extras 5–9) followed by the hook
 *  program and the validation account — exactly what
 *  `addExtraAccountMetasForExecute` would append. */
export function goldHookAccountMetas(
  mint: PublicKey,
  sourceOwner: PublicKey,
  destinationOwner: PublicKey
): AccountMeta[] {
  if (!isGoldProgramConfigured()) throw new GoldProgramNotConfiguredError();
  return [
    { pubkey: goldConfigPda(mint), isSigner: false, isWritable: true },
    // Writable: the venue credits the holders cut to it in this transaction.
    { pubkey: goldVaultPda(mint), isSigner: false, isWritable: true },
    { pubkey: holderStatePda(mint, sourceOwner), isSigner: false, isWritable: true },
    { pubkey: holderStatePda(mint, destinationOwner), isSigner: false, isWritable: true },
    // The source owner's paper-hands row — the composite list's fifth extra.
    // Writable because `execute` records the outflow into it when it exists;
    // an empty account here is "never claimed" and the hook skips it.
    { pubkey: paperHandsRowPda(mint, sourceOwner), isSigner: false, isWritable: true },
    { pubkey: goldProgramId(), isSigner: false, isWritable: false },
    { pubkey: extraAccountMetasPda(mint), isSigner: false, isWritable: false },
  ];
}

/**
 * Append the composite hook's accounts to `ix` for the transfer whose SOURCE
 * token account is owned by `sourceOwner` and whose DESTINATION is owned by
 * `destinationOwner`, in place, and return `ix`. A key already present keeps
 * its slot and gains the writable flag if the hook needs it (a self-transfer
 * resolves both rows to one account; a Big Red fire forwards one union to
 * several legs; `launchSplitKeys` names the config and vault first) — Solana
 * dedupes account metas by key, so this is tidiness, not correctness.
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
