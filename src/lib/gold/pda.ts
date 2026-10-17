// sigma-gold program id and PDA derivation (docs/TOKEN_CONTRACTS_SPEC.md §3).
//
// ISOMORPHIC (`@solana/web3.js` only): the token page's rewards block, the
// dashboard's Gold panel, the launch pipeline and the gold-hour route all
// derive the same addresses, so this is the one place the seeds are spelled.
// Mirrors src/lib/marketing/pda.ts's program-id pattern — resolve via
// pickProgramId (no devnet→mainnet fallback, see src/lib/solana/programIds.ts),
// fall back to PublicKey.default as the "unconfigured" sentinel so the module
// always evaluates, and gate every builder behind isGoldProgramConfigured().
//
// Seeds mirror programs/sigma-gold/src/constants.rs exactly.

import { PublicKey } from "@solana/web3.js";
import { pickProgramId } from "@/lib/solana/programIds";

/** Parse without throwing: `new PublicKey("")` throws synchronously at module
 *  load, which would take down every page importing a Gold component on a
 *  deployment that has not configured the program yet. */
function parseOrSentinel(raw: string | null): PublicKey {
  if (!raw) return PublicKey.default;
  try {
    const pk = new PublicKey(raw);
    return pk.toBytes().length === 32 ? pk : PublicKey.default;
  } catch {
    return PublicKey.default;
  }
}

/** The transfer hook on every Gold launch mint, and the owner of the
 *  market's GoldConfig, vault and holder rows. */
export const SIGMA_GOLD_PROGRAM_ID = parseOrSentinel(
  pickProgramId(
    "NEXT_PUBLIC_SIGMA_GOLD_PROGRAM_ID",
    process.env.NEXT_PUBLIC_SIGMA_GOLD_PROGRAM_ID,
    process.env.NEXT_PUBLIC_SIGMA_GOLD_PROGRAM_ID_MAINNET
  )
);

/** The Gold program id, or PublicKey.default when unset. */
export function goldProgramId(): PublicKey {
  return SIGMA_GOLD_PROGRAM_ID;
}

/** True once a real Gold program id is configured for this cluster. Every
 *  Gold transaction names the program as an account and derives PDAs under
 *  it, so nothing below is buildable without it. */
export function isGoldProgramConfigured(): boolean {
  return !SIGMA_GOLD_PROGRAM_ID.equals(PublicKey.default);
}

export class GoldProgramNotConfiguredError extends Error {
  code = "GOLD_NOT_DEPLOYED" as const;
  constructor(
    msg = "The sigma-gold program is not deployed on this cluster (NEXT_PUBLIC_SIGMA_GOLD_PROGRAM_ID)."
  ) {
    super(msg);
    this.name = "GoldProgramNotConfiguredError";
  }
}

/* ── Seeds (programs/sigma-gold/src/constants.rs) ────────────────────── */

export const GOLD_CONFIG_SEED = Buffer.from("gold");
export const GOLD_VAULT_SEED = Buffer.from("gold_vault");
export const GOLD_HOLDER_SEED = Buffer.from("holder");
export const GOLD_EXTRA_ACCOUNT_METAS_SEED = Buffer.from("extra-account-metas");
/** PH_SEED — the paper-hands row the composite hook measures a claimant's
 *  outflows against (docs/fee-split-pivot-2026-10-11.md §6.3). Under the GOLD
 *  program since the pivot: sigma_paperhands is retired. */
export const GOLD_PH_SEED = Buffer.from("ph");

/* ── PDAs ────────────────────────────────────────────────────────────── */

/** ["gold", mint] — the market's config: hour, accumulator, totals. Its
 *  existence says "this coin launched as Gold". */
export function goldConfigPdaWithBump(mint: PublicKey): [PublicKey, number] {
  return PublicKey.findProgramAddressSync([GOLD_CONFIG_SEED, mint.toBuffer()], SIGMA_GOLD_PROGRAM_ID);
}
export function goldConfigPda(mint: PublicKey): PublicKey {
  return goldConfigPdaWithBump(mint)[0];
}

/** ["gold_vault", mint] — the system-owned PDA holding reflected lamports. */
export function goldVaultPdaWithBump(mint: PublicKey): [PublicKey, number] {
  return PublicKey.findProgramAddressSync([GOLD_VAULT_SEED, mint.toBuffer()], SIGMA_GOLD_PROGRAM_ID);
}
export function goldVaultPda(mint: PublicKey): PublicKey {
  return goldVaultPdaWithBump(mint)[0];
}

/** ["holder", mint, wallet] — one row per enrolled wallet. Absent ⇒ never
 *  enrolled ⇒ untracked. */
export function holderStatePdaWithBump(mint: PublicKey, wallet: PublicKey): [PublicKey, number] {
  return PublicKey.findProgramAddressSync(
    [GOLD_HOLDER_SEED, mint.toBuffer(), wallet.toBuffer()],
    SIGMA_GOLD_PROGRAM_ID
  );
}
export function holderStatePda(mint: PublicKey, wallet: PublicKey): PublicKey {
  return holderStatePdaWithBump(mint, wallet)[0];
}

/** ["ph", mint, wallet] — one wallet's paper-hands row (PaperHandsRow,
 *  113 bytes): created by the launchpad's `claim_marketing` through
 *  `sigma_gold::enroll_allocation`, read by `execute` as the composite
 *  list's fifth extra, written by `grant_excess`. Absent ⇒ never claimed ⇒
 *  never taxed — which is the account the sell path reads to decide whether
 *  a tax quote applies at all. */
export function paperHandsRowPdaWithBump(mint: PublicKey, wallet: PublicKey): [PublicKey, number] {
  return PublicKey.findProgramAddressSync(
    [GOLD_PH_SEED, mint.toBuffer(), wallet.toBuffer()],
    SIGMA_GOLD_PROGRAM_ID
  );
}
export function paperHandsRowPda(mint: PublicKey, wallet: PublicKey): PublicKey {
  return paperHandsRowPdaWithBump(mint, wallet)[0];
}

/** ["extra-account-metas", mint] — the hook's validation account. */
export function extraAccountMetasPda(mint: PublicKey): PublicKey {
  return PublicKey.findProgramAddressSync(
    [GOLD_EXTRA_ACCOUNT_METAS_SEED, mint.toBuffer()],
    SIGMA_GOLD_PROGRAM_ID
  )[0];
}
