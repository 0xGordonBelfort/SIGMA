/**
 * Recipient fee vaults (security review 2026-11-01).
 *
 * The launchpad and the DEX no longer credit fee legs (creator / dev, team,
 * legacy referral partner) to the recipient's wallet. Each venue credits a
 * system-owned PDA ["fee_vault", recipient] under ITS OWN program id, found
 * BY KEY in the remaining accounts (writable, system-owned, data-empty), and
 * the recipient drains it with `claim_fee_vault`. A trade that owes a leg
 * without the vault is refused (FeeVaultMissing: launchpad 6103, DEX 6030),
 * except the DEX's legacy partner leg, which folds to the creator.
 *
 *   programs/sigma-launchpad/src/lib.rs  fee_vault_address / find_fee_vault
 *   programs/sigma-dex/src/lib.rs        dex_fee_vault_address / find_dex_fee_vault
 *
 * This file declares no spec and no ALL-CAPS numeric const (see
 * scripts/verify-test-constants.ts).
 */
import { PublicKey, TransactionInstruction } from "@solana/web3.js";

export type FeeVaultMeta = { pubkey: PublicKey; isSigner: boolean; isWritable: boolean };

/** ["fee_vault", recipient] under `programId` (the launchpad's or the DEX's). */
export function feeVaultPda(recipient: PublicKey, programId: PublicKey): PublicKey {
  return PublicKey.findProgramAddressSync([Buffer.from("fee_vault"), recipient.toBuffer()], programId)[0];
}

/** The writable remaining-account entry for one recipient's vault. */
export function feeVaultMeta(recipient: PublicKey, programId: PublicKey): FeeVaultMeta {
  return { pubkey: feeVaultPda(recipient, programId), isSigner: false, isWritable: true };
}

/** Append each recipient's vault to `ix` (merged, never doubled; a key
 *  already present is upgraded to writable). Skips the default key. */
export function pushFeeVaults(ix: TransactionInstruction, programId: PublicKey, ...recipients: (PublicKey | null | undefined)[]): TransactionInstruction {
  for (const r of recipients) {
    if (!r || r.equals(PublicKey.default)) continue;
    const m = feeVaultMeta(r, programId);
    const existing = ix.keys.find((k) => k.pubkey.equals(m.pubkey));
    if (existing) existing.isWritable = true;
    else ix.keys.push(m);
  }
  return ix;
}
