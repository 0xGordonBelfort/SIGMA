// sigma-marketing + sigma-paperhands program ids and PDA derivation.
//
// ISOMORPHIC (`@solana/web3.js` only): the claim button, the sell path's tax
// prepay and the poll all derive the same addresses, so this is the one place
// the seeds are spelled. Mirrors src/lib/bagwork/escrow.ts's program-id
// pattern — resolve via pickProgramId (no devnet→mainnet fallback, see
// src/lib/solana/programIds.ts), fall back to PublicKey.default as the
// "unconfigured" sentinel so the module always evaluates, and gate every
// builder behind the is*Configured() checks.
//
// Seeds mirror programs/sigma-marketing/src/constants.rs and
// programs/sigma-paperhands/src/constants.rs exactly. The vault seed is
// "marketing_vault", not "vault": the launchpad and bounty-escrow both use
// "vault" and although PDAs are per-program the distinct word keeps a grep for
// the marketing vault unambiguous across the repo.

import { PublicKey } from "@solana/web3.js";
import { pickProgramId } from "@/lib/solana/programIds";

/* ── Program ids ─────────────────────────────────────────────────────── */

/** Parse without throwing: `new PublicKey("")` throws synchronously at module
 *  load, which would take down every page importing a marketing component on
 *  a deployment that simply has not configured the program yet. */
function parseOrSentinel(raw: string | null): PublicKey {
  if (!raw) return PublicKey.default;
  try {
    const pk = new PublicKey(raw);
    return pk.toBytes().length === 32 ? pk : PublicKey.default;
  } catch {
    return PublicKey.default;
  }
}

export const SIGMA_MARKETING_PROGRAM_ID = parseOrSentinel(
  pickProgramId(
    "NEXT_PUBLIC_SIGMA_MARKETING_PROGRAM_ID",
    process.env.NEXT_PUBLIC_SIGMA_MARKETING_PROGRAM_ID,
    process.env.NEXT_PUBLIC_SIGMA_MARKETING_PROGRAM_ID_MAINNET
  )
);

/** The transfer hook on every marketing-allocation launch mint. Resolved the
 *  same way; it is a separate program because the vault owner cannot be the
 *  mint's hook (Solana forbids A → Token-2022 → A re-entry, spec §2). */
export const SIGMA_PAPERHANDS_PROGRAM_ID = parseOrSentinel(
  pickProgramId(
    "NEXT_PUBLIC_SIGMA_PAPERHANDS_PROGRAM_ID",
    process.env.NEXT_PUBLIC_SIGMA_PAPERHANDS_PROGRAM_ID,
    process.env.NEXT_PUBLIC_SIGMA_PAPERHANDS_PROGRAM_ID_MAINNET
  )
);

/** The marketing program id for the current cluster, or PublicKey.default
 *  when unset. Check isMarketingProgramConfigured() before deriving for a tx. */
export function marketingProgramId(): PublicKey {
  return SIGMA_MARKETING_PROGRAM_ID;
}

/** The paper-hands hook program id, or PublicKey.default when unset. */
export function paperhandsProgramId(): PublicKey {
  return SIGMA_PAPERHANDS_PROGRAM_ID;
}

/** True once a real marketing program id is configured for this cluster. */
export function isMarketingProgramConfigured(): boolean {
  return !SIGMA_MARKETING_PROGRAM_ID.equals(PublicKey.default);
}

/** True once a real paper-hands program id is configured. Claims, sweeps and
 *  the tax all carry the hook's accounts, so a marketing tx needs BOTH ids. */
export function isPaperhandsProgramConfigured(): boolean {
  return !SIGMA_PAPERHANDS_PROGRAM_ID.equals(PublicKey.default);
}

export class MarketingProgramNotConfiguredError extends Error {
  code = "MARKETING_NOT_DEPLOYED" as const;
  constructor(msg = "The sigma-marketing program is not deployed on this cluster.") {
    super(msg);
    this.name = "MarketingProgramNotConfiguredError";
  }
}

export class PaperhandsProgramNotConfiguredError extends Error {
  code = "PAPERHANDS_NOT_DEPLOYED" as const;
  constructor(msg = "The sigma-paperhands program is not deployed on this cluster.") {
    super(msg);
    this.name = "PaperhandsProgramNotConfiguredError";
  }
}

/* ── Seeds ───────────────────────────────────────────────────────────── */

// programs/sigma-marketing/src/constants.rs
export const CONFIG_SEED = Buffer.from("config");
export const ALLOCATION_SEED = Buffer.from("allocation");
export const VAULT_SEED = Buffer.from("marketing_vault");
export const CLAIM_SEED = Buffer.from("claim");
// programs/sigma-paperhands/src/constants.rs
export const EXTRA_ACCOUNT_METAS_SEED = Buffer.from("extra-account-metas");
export const PAPERHANDS_ROW_SEED = Buffer.from("ph");

/** The BPF upgradeable loader — owner of every upgradeable program's
 *  ProgramData account. Spelled out because @solana/web3.js does not export it
 *  (same as src/lib/escrow/programs.ts). */
const BPF_LOADER_UPGRADEABLE = new PublicKey("BPFLoaderUpgradeab1e11111111111111111111111");

/* ── Marketing PDAs ──────────────────────────────────────────────────── */

/** The Config singleton: ["config"]. */
export function configPda(): PublicKey {
  return PublicKey.findProgramAddressSync([CONFIG_SEED], SIGMA_MARKETING_PROGRAM_ID)[0];
}

/** One allocation per mint: ["allocation", mint]. Created by the launchpad's
 *  `create_launch_marketing` CPI in the launch transaction itself, so its
 *  existence says "this coin launched with a marketing allocation". */
export function allocationPda(mint: PublicKey): PublicKey {
  return PublicKey.findProgramAddressSync(
    [ALLOCATION_SEED, mint.toBuffer()],
    SIGMA_MARKETING_PROGRAM_ID
  )[0];
}

/** The token vault holding `reserved`: ["marketing_vault", mint], authority =
 *  the allocation PDA. The launchpad mints straight into it at creation. */
export function vaultPda(mint: PublicKey): PublicKey {
  return PublicKey.findProgramAddressSync(
    [VAULT_SEED, mint.toBuffer()],
    SIGMA_MARKETING_PROGRAM_ID
  )[0];
}

/** Per-(allocation, claimant) running total: ["claim", allocation, claimant].
 *  Takes the ALLOCATION address, not the mint, matching the program's seeds. */
export function claimPda(allocation: PublicKey, claimant: PublicKey): PublicKey {
  return PublicKey.findProgramAddressSync(
    [CLAIM_SEED, allocation.toBuffer(), claimant.toBuffer()],
    SIGMA_MARKETING_PROGRAM_ID
  )[0];
}

/** The program's own ProgramData account: PDA of [program_id] under the BPF
 *  upgradeable loader. initialize_config reads its upgrade_authority_address
 *  to prove the payer is the program's upgrade authority. */
export function programDataPda(): PublicKey {
  return PublicKey.findProgramAddressSync(
    [SIGMA_MARKETING_PROGRAM_ID.toBuffer()],
    BPF_LOADER_UPGRADEABLE
  )[0];
}

/* ── Paper-hands PDAs ────────────────────────────────────────────────── */

/** The transfer-hook interface's validation account for `mint`:
 *  ["extra-account-metas", mint] under the PAPER-HANDS program. Slot 4 of
 *  every Execute; `addExtraAccountMetasForExecute` reads it to resolve the
 *  hook's extra accounts, and the marketing program's `init_allocation` has
 *  it created. */
export function extraAccountMetasPda(mint: PublicKey): PublicKey {
  return PublicKey.findProgramAddressSync(
    [EXTRA_ACCOUNT_METAS_SEED, mint.toBuffer()],
    SIGMA_PAPERHANDS_PROGRAM_ID
  )[0];
}

/** One wallet's measurement row: ["ph", mint, wallet] under the paper-hands
 *  program. Absent until the wallet's first claim (`enroll`), and a wallet
 *  with no row is never taxed — so this is the account the sell path reads
 *  to decide whether a tax quote applies at all. */
export function paperHandsRowPda(mint: PublicKey, wallet: PublicKey): PublicKey {
  return PublicKey.findProgramAddressSync(
    [PAPERHANDS_ROW_SEED, mint.toBuffer(), wallet.toBuffer()],
    SIGMA_PAPERHANDS_PROGRAM_ID
  )[0];
}
