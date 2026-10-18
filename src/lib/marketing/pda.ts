// The marketing bolt-on's program ids and PDA derivation — RETARGETED by the
// fee-split pivot (docs/fee-split-pivot-2026-10-11.md §6.2, §6.3).
//
// sigma_marketing and sigma_paperhands are RETIRED. The allocation, its
// vault, the claim rows and the snapshot authority are launchpad-owned PDAs
// now (`programs.ts` derives them under SIGMA_PROGRAM_ID), and the paper-hands
// row is a sigma-gold account (the composite hook measures against it;
// `gold/pda.ts` derives it). Every name below keeps answering the question it
// answered before — "where is the allocation?", "is the marketing program
// configured?" — for its SUCCESSOR, so the claim button, the sell path's tax
// prepay and the poll follow without a rename; the two retired ids stay
// exported, clearly named, for the one thing that still needs them: telling
// a legacy paper-hands-hooked mint apart from a foreign hook
// (src/lib/marketing/client/hookAccounts.ts). No such mint exists on devnet
// (create_launch_marketing never deployed), so that branch is dead code
// kept honest rather than a live path.
//
// ISOMORPHIC (`@solana/web3.js` only). The launchpad id is read through
// programs.ts at CALL time, never at module load, so the import cycle
// programs → gold/hookAccounts → client/hookAccounts → this file → programs
// touches nothing during evaluation.

import { PublicKey } from "@solana/web3.js";
import { pickProgramId } from "@/lib/solana/programIds";
import {
  SIGMA_PROGRAM_ID,
  deriveMarketingAllocation,
  deriveMarketingAuthority,
  deriveMarketingClaim,
  deriveMarketingGate,
  deriveMarketingMember,
  deriveMarketingVault,
  isSigmaConfigured,
} from "@/lib/solana/programs";
import {
  GOLD_PH_SEED,
  extraAccountMetasPda as goldExtraAccountMetasPda,
  goldProgramId,
  isGoldProgramConfigured,
  paperHandsRowPda as goldPaperHandsRowPda,
} from "@/lib/gold/pda";

/* ── The RETIRED program ids ─────────────────────────────────────────── */

/** Parse without throwing: `new PublicKey("")` throws synchronously at module
 *  load, which would take down every page importing a marketing component on
 *  a deployment that simply has not configured the program. */
function parseOrSentinel(raw: string | null): PublicKey {
  if (!raw) return PublicKey.default;
  try {
    const pk = new PublicKey(raw);
    return pk.toBytes().length === 32 ? pk : PublicKey.default;
  } catch {
    return PublicKey.default;
  }
}

/** sigma_marketing — RETIRED (pivot P10 / §6.2). Deployed on devnet, owns no
 *  live allocation, called by nothing in this tree. Kept only so a reader of
 *  the env can see it is no longer the program the client speaks to. */
export const RETIRED_SIGMA_MARKETING_PROGRAM_ID = parseOrSentinel(
  pickProgramId(
    "NEXT_PUBLIC_SIGMA_MARKETING_PROGRAM_ID",
    process.env.NEXT_PUBLIC_SIGMA_MARKETING_PROGRAM_ID,
    process.env.NEXT_PUBLIC_SIGMA_MARKETING_PROGRAM_ID_MAINNET
  )
);

/** sigma_paperhands — RETIRED. The paper-hands rule lives in sigma-gold's
 *  composite `execute` now (§6.3). Still read by the legacy-hook detector so
 *  a mint hooked by it is told apart from a FOREIGN hook. */
export const RETIRED_SIGMA_PAPERHANDS_PROGRAM_ID = parseOrSentinel(
  pickProgramId(
    "NEXT_PUBLIC_SIGMA_PAPERHANDS_PROGRAM_ID",
    process.env.NEXT_PUBLIC_SIGMA_PAPERHANDS_PROGRAM_ID,
    process.env.NEXT_PUBLIC_SIGMA_PAPERHANDS_PROGRAM_ID_MAINNET
  )
);

/* ── The successors, under the old names ─────────────────────────────── */

/** The program that owns the marketing allocation: the LAUNCHPAD. */
export function marketingProgramId(): PublicKey {
  return SIGMA_PROGRAM_ID;
}

/** The program that runs the paper-hands rule: sigma-GOLD (the composite hook). */
export function paperhandsProgramId(): PublicKey {
  return goldProgramId();
}

/** True once the launchpad id is configured — the allocation lives there. */
export function isMarketingProgramConfigured(): boolean {
  return isSigmaConfigured();
}

/** True once the Gold program id is configured — the composite hook, the
 *  claimant rows and every hooked marketing transfer need it. */
export function isPaperhandsProgramConfigured(): boolean {
  return isGoldProgramConfigured();
}

export class MarketingProgramNotConfiguredError extends Error {
  code = "MARKETING_NOT_DEPLOYED" as const;
  constructor(
    msg = "The launchpad program is not configured on this cluster (NEXT_PUBLIC_SIGMA_PROGRAM_ID), so the pre-launch marketing allocation cannot be reached."
  ) {
    super(msg);
    this.name = "MarketingProgramNotConfiguredError";
  }
}

export class PaperhandsProgramNotConfiguredError extends Error {
  code = "PAPERHANDS_NOT_DEPLOYED" as const;
  constructor(
    msg = "The sigma-gold program is not configured on this cluster (NEXT_PUBLIC_SIGMA_GOLD_PROGRAM_ID), so the composite hook's accounts cannot be derived."
  ) {
    super(msg);
    this.name = "PaperhandsProgramNotConfiguredError";
  }
}

/* ── Seeds (programs/sigma-launchpad/src/constants.rs; sigma-gold's PH_SEED) ── */

export const ALLOCATION_SEED = Buffer.from("allocation");
export const VAULT_SEED = Buffer.from("marketing_vault");
/** "mclaim", NOT the retired program's "claim" — the client's derivation
 *  changed with the owner (Stream M §2). */
export const CLAIM_SEED = Buffer.from("mclaim");
export const MARKETING_AUTHORITY_SEED = Buffer.from("marketing_authority");
/** The founder's switch and list (2026-10-17): ["mgate", allocation] and
 *  ["mmember", allocation, wallet]. */
export const GATE_SEED = Buffer.from("mgate");
export const MEMBER_SEED = Buffer.from("mmember");
export const EXTRA_ACCOUNT_METAS_SEED = Buffer.from("extra-account-metas");
export const PAPERHANDS_ROW_SEED = GOLD_PH_SEED;

/* ── Marketing PDAs (launchpad-owned) ────────────────────────────────── */

/** One allocation per mint: ["allocation", mint] under the LAUNCHPAD. Created
 *  by `create_launch_split` in the launch transaction when marketing_bps > 0,
 *  so its existence says "this coin launched with a marketing allocation". */
export function allocationPda(mint: PublicKey): PublicKey {
  return deriveMarketingAllocation(mint)[0];
}

/** The token vault holding `reserved`: ["marketing_vault", mint], authority =
 *  the MARKET PDA. The launchpad mints straight into it at creation. */
export function vaultPda(mint: PublicKey): PublicKey {
  return deriveMarketingVault(mint)[0];
}

/** Per-(allocation, claimant) running total: ["mclaim", allocation, claimant].
 *  Takes the ALLOCATION address, not the mint, matching the program's seeds. */
export function claimPda(allocation: PublicKey, claimant: PublicKey): PublicKey {
  return deriveMarketingClaim(allocation, claimant)[0];
}

/** ["marketing_authority"] — the snapshot publisher. */
export function marketingAuthorityPda(): PublicKey {
  return deriveMarketingAuthority()[0];
}

/** The allocation's Open ↔ Whitelist switch for `mint`: ["mgate", allocation].
 *  Absent ⇔ open, version 0. Takes the MINT (the allocation is derived). */
export function gatePda(mint: PublicKey): PublicKey {
  return deriveMarketingGate(allocationPda(mint))[0];
}

/** `wallet`'s standing on `mint`'s list: ["mmember", allocation, wallet].
 *  Absent ⇔ cleared. */
export function memberPda(mint: PublicKey, wallet: PublicKey): PublicKey {
  return deriveMarketingMember(allocationPda(mint), wallet)[0];
}

/* ── Paper-hands PDAs (sigma-gold-owned) ─────────────────────────────── */

/** The transfer-hook interface's validation account for `mint`:
 *  ["extra-account-metas", mint] under sigma-GOLD. Slot 4 of every Execute;
 *  `create_launch_split`'s CPI into `sigma_gold::initialize` writes the
 *  composite five-extra list there. */
export function extraAccountMetasPda(mint: PublicKey): PublicKey {
  return goldExtraAccountMetasPda(mint);
}

/** One wallet's measurement row: ["ph", mint, wallet] under sigma-GOLD.
 *  Absent until the wallet's first claim (`claim_marketing` → CPI
 *  `enroll_allocation`), and a wallet with no row is never taxed — so this is
 *  the account the sell path reads to decide whether a tax quote applies. */
export function paperHandsRowPda(mint: PublicKey, wallet: PublicKey): PublicKey {
  return goldPaperHandsRowPda(mint, wallet);
}
