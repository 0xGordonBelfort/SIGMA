// sigma-fee-sharing program id and the four addresses a shared market has
// (programs/sigma-fee-sharing/src/constants.rs; the launchpad's HANDOFF_SEED).
//
// ISOMORPHIC (`@solana/web3.js` only). Mirrors src/lib/zerocap/pda.ts's
// program-id pattern exactly — resolve via pickProgramId (no devnet→mainnet
// fallback), fall back to PublicKey.default as the "unconfigured" sentinel so
// the module always evaluates, and gate every builder behind
// isFeeSharingProgramConfigured().
//
// THE CONFIG IS THE VAULT. There is no separate vault account under the fee
// program: the creator leg accrues on each venue to that venue's own
// ["fee_vault", config] PDA — one under the launchpad id (curve trades), one
// under the DEX id (swaps) — and the fee program sweeps both into the config
// account itself before it pays anyone.

import { PublicKey, SystemProgram } from "@solana/web3.js";
import { DEX_PROGRAM_ID } from "@/lib/solana/dexPrograms";
import { SIGMA_PROGRAM_ID, deriveCreatorHandoff, deriveFeeVault, deriveNativeQuoteLock } from "@/lib/solana/programs";
import {
  FEE_SHARING_NOT_CONFIGURED_CODE,
  FEE_SHARING_NOT_CONFIGURED_MESSAGE,
  feeSharingProgramIdRaw,
} from "./constants";

/** Parse without throwing: `new PublicKey("")` throws synchronously at module
 *  load, which would take down every page importing a fee sharing surface on
 *  a deployment that has not configured the program yet. */
function parseOrSentinel(raw: string | null): PublicKey {
  if (!raw) return PublicKey.default;
  try {
    const pk = new PublicKey(raw);
    return pk.toBytes().length === 32 ? pk : PublicKey.default;
  } catch {
    return PublicKey.default;
  }
}

/** The program that owns every sharing config. */
export const SIGMA_FEE_SHARING_PROGRAM_ID = parseOrSentinel(feeSharingProgramIdRaw());

/** The fee sharing program id, or PublicKey.default when unset. */
export function feeSharingProgramId(): PublicKey {
  return SIGMA_FEE_SHARING_PROGRAM_ID;
}

/** True once a real program id is configured for this cluster. Every
 *  instruction names the program and derives the config under it, so nothing
 *  is buildable without it. */
export function isFeeSharingProgramConfigured(): boolean {
  return !SIGMA_FEE_SHARING_PROGRAM_ID.equals(PublicKey.default);
}

export class FeeSharingProgramNotConfiguredError extends Error {
  code = FEE_SHARING_NOT_CONFIGURED_CODE;
  constructor(msg = FEE_SHARING_NOT_CONFIGURED_MESSAGE) {
    super(msg);
    this.name = "FeeSharingProgramNotConfiguredError";
  }
}

/* ── Seeds ───────────────────────────────────────────────────────────── */

/** `SHARING_CONFIG_SEED` — the same literal in the fee program, the launchpad
 *  and the DEX (each crate's unit tests pin it against the others). */
export const SHARING_CONFIG_SEED = Buffer.from("sharing-config");

/* ── PDAs ────────────────────────────────────────────────────────────── */

/** ["sharing-config", mint] under the fee program — the config, which is also
 *  where swept fees sit until they are distributed, and the address both
 *  venues record as the market's fee recipient. */
export function sharingConfigPdaWithBump(mint: PublicKey): [PublicKey, number] {
  return PublicKey.findProgramAddressSync([SHARING_CONFIG_SEED, mint.toBuffer()], SIGMA_FEE_SHARING_PROGRAM_ID);
}
export function sharingConfigPda(mint: PublicKey): PublicKey {
  return sharingConfigPdaWithBump(mint)[0];
}

/** ["creator_handoff", mint] under the LAUNCHPAD — the record that says the
 *  market's creator leg was handed over, and to whom. Derived in programs.ts
 *  (it is the launchpad's account); re-exported here so a fee sharing surface
 *  has all four addresses in one import. */
export function creatorHandoffPda(mint: PublicKey): PublicKey {
  return deriveCreatorHandoff(mint)[0];
}

/** The launchpad's ["fee_vault", config] — where curve trades credit the
 *  whole creator leg of a handed-over market. */
export function sharingLaunchpadFeeVaultPda(mint: PublicKey): PublicKey {
  return deriveFeeVault(sharingConfigPda(mint), SIGMA_PROGRAM_ID)[0];
}

/** The DEX's ["fee_vault", config] — where swaps credit it after graduation. */
export function sharingDexFeeVaultPda(mint: PublicKey): PublicKey {
  return deriveFeeVault(sharingConfigPda(mint), DEX_PROGRAM_ID)[0];
}

/** ["quote_vault", mint] under the LAUNCHPAD — the address its
 *  `init_quote_config` must create its quote vault at. The handover leaves a
 *  `NativeQuoteLock` there (or finds the one a Zero Capital launch was born
 *  with), so a shared market can never be moved onto a pair asset: the config
 *  holds SOL only. That instruction's own account list is unchanged. */
export function sharingQuoteLockPda(mint: PublicKey): PublicKey {
  return deriveNativeQuoteLock(mint);
}

/** The five addresses of one market's fee sharing, derived together. */
export interface FeeSharingAddresses {
  config: PublicKey;
  creatorHandoff: PublicKey;
  launchpadFeeVault: PublicKey;
  dexFeeVault: PublicKey;
  quoteLock: PublicKey;
}
export function feeSharingAddresses(mint: PublicKey): FeeSharingAddresses {
  return {
    config: sharingConfigPda(mint),
    creatorHandoff: creatorHandoffPda(mint),
    launchpadFeeVault: sharingLaunchpadFeeVaultPda(mint),
    dexFeeVault: sharingDexFeeVaultPda(mint),
    quoteLock: sharingQuoteLockPda(mint),
  };
}

/** The addresses the program refuses as a shareholder (`validate_shares`'
 *  forbidden list): the config, both of its fee vaults, the three programs
 *  the lock names and the fee program itself. Base58, for validateShareList.
 *
 *  validateShareList checks this list BEFORE its on-curve rule, so an
 *  acknowledged program-controlled row (ShareListInput.programControlled)
 *  can never let one of these PDAs through; the PROGRAM ids are ordinary
 *  keypair addresses, on-curve, so only this list keeps a share from being
 *  written to one. */
export function forbiddenShareholderAddresses(mint: PublicKey): string[] {
  const a = feeSharingAddresses(mint);
  return [
    a.config,
    a.launchpadFeeVault,
    a.dexFeeVault,
    SIGMA_PROGRAM_ID,
    DEX_PROGRAM_ID,
    SystemProgram.programId,
    SIGMA_FEE_SHARING_PROGRAM_ID,
  ].map((k) => k.toBase58());
}
