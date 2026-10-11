// One sentence for a failed Sigma transaction — spec §1 / §11.4 say a tripped
// paper-hands transfer "fails with that error"; this is where the error gets
// its name and the user gets told what to do.
//
// ISOMORPHIC (no React, no window). Takes the structural shape of useSigma's
// TxError rather than the class, so a panel can describe a MarketingTxError
// or a hand-wrapped web3 error through the same table — anything with a
// `code`, a `message` and, when the sender could parse one, a `programError`
// (src/lib/solana/txErrorLogs.ts).
//
// KEYED BY (program id, code). Never by the code alone: 6004 is EmptyPool on
// the DEX, AlreadyGraduated on the launchpad and PaperHandsTaxDue on the hook.
// Unknown → a short generic sentence plus the short code, with the raw
// message left to the caller (keep it in a tooltip or a collapsed detail —
// the hex blob is still what support needs).
//
// The marketing and paper-hands rows mirror the IDLs' error tables
// (target/idl/sigma_marketing.json 6000–6019 in the §2.2.3 order,
// sigma_paperhands.json 6000–6006). The names are a display copy of those
// tables, not a second source of truth: a row is used only when Anchor's
// parsed `name` is absent (Token-2022 logs none) or agrees with it. A row
// whose name disagrees is stale — the enum renumbered (free pre-deploy,
// §0.8) and this table did not move — and falls back to the generic sentence
// carrying the parsed name. That is how a stale row here shows up as a wrong
// word rather than a wrong meaning.

import { TOKEN_2022_PROGRAM_ID, TOKEN_PROGRAM_ID } from "@solana/spl-token";
import {
  isMarketingProgramConfigured,
  isPaperhandsProgramConfigured,
  marketingProgramId,
  paperhandsProgramId,
} from "@/lib/marketing/pda";
import { SIGMA_PROGRAM_ID, isSigmaConfigured } from "./programs";
import { DEX_PROGRAM_ID, isDexConfigured } from "./dexPrograms";
import type { ProgramError } from "./txErrorLogs";

/** sigma-launchpad — the Big Red rows and the Cashback rows (programs/
 *  sigma-launchpad/src/errors.rs, 6022–6031, 6037 and 6062–6064 in
 *  declaration order; the IDL agrees). The launchpad is DEPLOYED, so these
 *  numbers are fixed: appends only. Listed because the dashboard's Fire /
 *  Top up / Reclaim are the first app surface to send these instructions, and
 *  "custom error 6026" is not a sentence a creator can act on. The Cashback
 *  three (2026-10-11) are the kind's own refusals: Big Red on a Cashback
 *  market, a fixed raise as Cashback, and a forged config. The trade-path
 *  codes stay generic on purpose — the panels that send buys and sells
 *  already pre-empt them before a signature. */
const LAUNCHPAD_BIG_RED: Record<number, [name: string, sentence: string]> = {
  // 6002 Unauthorized is deliberately absent: the launchpad raises it from
  // several instructions, so a Big Red sentence there would describe the
  // wrong refusal on another path. The panel gates MANUAL on the creator's
  // wallet before the prompt instead.
  6022: ["BigRedDisabled", "Big Red is not enabled for this launch, so there is nothing to fire."],
  6023: ["BigRedBadConfig", "The buyback split is out of range."],
  6024: [
    "BigRedAutoAlreadyFired",
    "The automatic trigger has already fired for this token — it is one-shot. A new target cannot be set; manual fires still work.",
  ],
  6025: ["BigRedThresholdNotMet", "The pool's reserves have not reached the automatic trigger yet."],
  6026: [
    "BigRedUnderfunded",
    "The pot is below the minimum for a fire right now. Top it up, or wait for more creator fees to accrue.",
  ],
  6027: ["BigRedPoolNotReady", "Big Red fires against the DEX pool, which does not exist until the token graduates and migrates."],
  6028: ["BigRedVaultMissing", "The Big Red vault account was not passed with this trade."],
  6029: ["BigRedWrongMode", "Big Red is not available on a fixed-raise presale: it charges no trade fee, so the pot could never fill."],
  6030: [
    "BigRedNotReclaimable",
    "The pot cannot be reclaimed while Big Red is enabled on a live pool — fire it, or disable Big Red first.",
  ],
  6031: ["LpMintRequired", "Sweeping the LP residue needs the LP mint account; retry — the client passes it with the LP slots."],
  6037: [
    "BigRedSolOnly",
    "This market is paired to a quote asset whose pool is not SOL-denominated, so Big Red cannot fire against it from here.",
  ],
  // Cashback (spec §1.1, 2026-10-11) — the kind's own refusals. 6062 is the
  // configure_big_red probe over the ["cashback", mint] config the client
  // appends on enable; useSigma.configureBigRed pre-empts it as
  // CASHBACK_MARKET, so this row is the fallback for a caller that did not.
  6062: [
    "CashbackMarket",
    "This is a Cashback launch — its creator fee is paid back to the trader who paid it on every trade, for the life of the launch, " +
      "so Big Red has nothing to redirect. The destination was chosen at creation.",
  ],
  6063: [
    "CashbackPresaleFixedUnsupported",
    "A fixed-raise presale cannot be a Cashback launch: it charges no trade fee, so there is no creator fee to pay back. " +
      "Use Cashback with a Fair Launch or a whitelist presale.",
  ],
  6064: [
    "CashbackConfigMismatch",
    "The Cashback config passed with this transaction is not this market's. Retry — the client derives the real one; nothing moved.",
  ],
};

export interface DescribableTxError {
  code: string;
  message: string;
  programError?: ProgramError | null;
}

/** sigma-paperhands, by custom code. */
const PAPERHANDS: Record<number, [name: string, sentence: string]> = {
  6000: ["Unauthorized", "This paper-hands row belongs to a different wallet."],
  6001: ["NotTransferring", "The paper-hands hook may only run inside a transfer of its mint."],
  6002: ["RowMissing", "This wallet has no paper-hands row — it has not claimed from the campaign, so no tax can apply."],
  6003: [
    "BadAllocation",
    "The paper-hands hook was handed an account that is not this mint's campaign allocation; the transfer was refused.",
  ],
  6004: [
    "PaperHandsTaxDue",
    "This sale moves more than your free 20% out of your wallet in the last 24 h and the tax was not prepaid — " +
      "a quote taken at a 24-hour window boundary can lag the chain by one reset. Retry the sell; Sigma prepays the tax in the same transaction.",
  ],
  6005: ["InvalidAmount", "The amount must be greater than zero."],
  6006: ["MathOverflow", "The paper-hands arithmetic overflowed."],
};

/** sigma-marketing, 6000–6019 in the §2.2.3 order — 6019 appended last
 *  (settled 2026-10-02), so the earlier codes keep their numbers. */
const MARKETING: Record<number, [name: string, sentence: string]> = {
  6000: ["Paused", "New marketing allocations are paused right now."],
  6001: ["Unauthorized", "Only the marketing program's authority may do this."],
  6002: ["AllocationTooLarge", "The allocation exceeds 20% of the curve supply."],
  6003: ["ZeroAllocation", "The allocation rounds to zero base units."],
  6004: ["MintNotHooked", "This mint does not carry the paper-hands hook, so it cannot have a marketing allocation."],
  6005: ["SnapshotClosed", "The claim window has closed; no further snapshot can be published."],
  6006: ["InvalidSnapshot", "The snapshot must carry a root, total points and a participant count."],
  6007: ["NoSnapshot", "No snapshot has been published for this campaign yet."],
  6008: ["ThresholdNotMet", "The campaign has not reached its participant threshold yet."],
  6009: ["ClaimWindowClosed", "The claim window for this campaign has closed."],
  6010: ["InvalidProof", "Your proof does not match the published snapshot — refresh and try again."],
  6011: ["InvalidPoints", "The points in this claim are not valid against the snapshot."],
  6012: ["NothingToClaim", "Nothing to claim beyond what this wallet already claimed."],
  6013: ["Insolvent", "The vault cannot cover this payout."],
  6014: ["AlreadySwept", "This allocation's remainder has already gone back to the founder."],
  6015: ["SweepNotYetAllowed", "The remainder cannot be returned to the founder yet."],
  6016: ["NotAClaimant", "Only a wallet that has claimed from this campaign can owe the paper-hands tax."],
  6017: ["NothingDue", "No paper-hands tax is due: the tax period has ended or the excess is zero."],
  6018: ["MathOverflow", "The marketing arithmetic overflowed."],
  6019: [
    "FounderCannotClaim",
    "The launch creator cannot claim from their own campaign vault; unclaimed tokens return to the creator when the campaign closes.",
  ],
};

/** SPL Token / Token-2022 — the few codes a Sigma trade can actually hit.
 *  Only numbers the token program has carried unchanged since v1 are listed;
 *  anything else falls through to the generic sentence. */
const TOKEN: Record<number, [name: string, sentence: string]> = {
  1: ["InsufficientFunds", "This wallet does not hold enough of the token for this transaction."],
  4: ["OwnerMismatch", "The token account is not owned by the signing wallet."],
  17: ["AccountFrozen", "This token account is frozen."],
};

/** sigma-dex — the rows APPENDED after the deployed baseline's last error
 *  (6023 BadReferrerAccount; programs/sigma-dex/src/errors.rs, in declaration
 *  order; verify-gold pins the roster). The DEX is DEPLOYED, so these numbers
 *  are fixed: appends only. Added 2026-10-11 (founder: the DEX had no sentence
 *  table, so its Gold and Cashback refusals reached the user as "custom
 *  program error 60xx"). The pre-existing 6000–6023 keep the generic path —
 *  they are the AMM's own slippage/liquidity/pause rows and the hooks already
 *  describe the ones a user can act on before the prompt. */
const DEX_APPENDED: Record<number, [name: string, sentence: string]> = {
  6024: [
    "GoldAccountsMissing",
    "This is a Gold token: its hook accounts (the gold config and vault) were not passed with the swap. Retry — the client appends them; nothing moved.",
  ],
  6025: [
    "GoldQuotePoolUnsupported",
    "A Gold token trades against SOL in this release; a pool denominated in another asset is not supported for it yet.",
  ],
  6026: [
    "CashbackConfigMismatch",
    "The Cashback config passed with this swap is not this token's. Retry — the client derives the real one; nothing moved.",
  ],
};

function lookup(pe: ProgramError): [name: string, sentence: string] | null {
  if (isSigmaConfigured() && pe.programId === SIGMA_PROGRAM_ID.toBase58()) {
    return LAUNCHPAD_BIG_RED[pe.code] ?? null;
  }
  if (isDexConfigured() && pe.programId === DEX_PROGRAM_ID.toBase58()) {
    return DEX_APPENDED[pe.code] ?? null;
  }
  if (isPaperhandsProgramConfigured() && pe.programId === paperhandsProgramId().toBase58()) {
    return PAPERHANDS[pe.code] ?? null;
  }
  if (isMarketingProgramConfigured() && pe.programId === marketingProgramId().toBase58()) {
    return MARKETING[pe.code] ?? null;
  }
  if (pe.programId === TOKEN_2022_PROGRAM_ID.toBase58() || pe.programId === TOKEN_PROGRAM_ID.toBase58()) {
    return TOKEN[pe.code] ?? null;
  }
  return null;
}

/** Codes the client raises BEFORE the wallet prompt with a sentence already
 *  written for the user; their message is the description. */
const SELF_DESCRIBING = new Set([
  "PAPER_HANDS_TAX_UNAFFORDABLE",
  "HOOK_ACCOUNTS_UNAVAILABLE",
  "FOREIGN_TRANSFER_HOOK",
  "MINT_NOT_FOUND",
  "NOT_A_MINT",
  "DEX_PAUSED",
  "POOL_NOT_FOUND",
  "AMOUNT_TOO_SMALL",
  "DELAY_WITH_FIRST_BUY",
  "MARKETING_NOT_DEPLOYED",
  "PAPERHANDS_NOT_DEPLOYED",
  "SIGN_REJECTED",
  // Big Red (useSigma.configureBigRed / executeBigRed / topUpBigRed /
  // reclaimBigRed) — each refusal is written for the creator before the prompt.
  "BIG_RED_NOT_CONFIGURED",
  "BIG_RED_SPLIT_OUT_OF_RANGE",
  "BIG_RED_AUTO_ALREADY_FIRED",
  "BIG_RED_NOT_CREATOR",
  "BIG_RED_NOT_FIREABLE",
  "BIG_RED_NOT_RECLAIMABLE",
  "BIG_RED_STATE_MISSING",
  "DEX_CONFIG_UNREADABLE",
  "MARKET_NOT_FOUND",
  // configureBigRed(enabled) on a Gold launch — the client's mirror of the
  // program's GoldMarket refusal (D1), written for the creator before the prompt.
  "GOLD_MARKET",
  // configureBigRed(enabled) on a Cashback launch — the mirror of the program's
  // CashbackMarket refusal (6062, D1), beside the Gold one (2026-10-11).
  "CASHBACK_MARKET",
  // createCashbackLaunch on a fixed-raise presale — the mirror of
  // CashbackPresaleFixedUnsupported (6063), refused before the prompt.
  "CASHBACK_FIXED_RAISE",
]);

/**
 * The sentence to show for `e`. Prefers the raising program's row when the
 * sender parsed one from the logs; a client-side refusal keeps its own
 * message; everything else gets a short generic line and the short code.
 */
export function describeTxError(e: DescribableTxError): string {
  if (e.programError) {
    const { name, code } = e.programError;
    const row = lookup(e.programError);
    // The row's sentence only when the chain agrees it is that error. A parsed
    // name that differs from row[0] means the number now belongs to a different
    // variant; row[1] would describe another failure on a live-money refusal.
    if (row && (!name || name === row[0])) return row[1];
    const shown = name ?? `custom error ${code}`;
    return `The transaction was refused on chain (${shown}). Nothing moved; adjust and retry.`;
  }
  if (SELF_DESCRIBING.has(e.code)) return e.message;
  switch (e.code) {
    case "SEND_FAILED":
      return "The transaction was refused before it reached the chain. Nothing moved; retry in a moment.";
    case "TX_ERROR":
      return "The transaction landed but failed on chain. Nothing moved; adjust and retry.";
    case "CONFIRM_FAILED":
    case "TX_UNCONFIRMED":
      return "The transaction was sent but not confirmed in time — check your wallet before retrying; it may have landed.";
    case "RPC_FAILED":
      return "The RPC node is unreachable. Retry in a moment.";
    default:
      return `The transaction failed (${e.code}).`;
  }
}
