// One sentence for a failed Sigma transaction — this is where the error gets
// its name and the user gets told what to do.
//
// ISOMORPHIC (no React, no window). Takes the structural shape of useSigma's
// TxError rather than the class, so a panel can describe a MarketingTxError
// or a hand-wrapped web3 error through the same table — anything with a
// `code`, a `message` and, when the sender could parse one, a `programError`
// (src/lib/solana/txErrorLogs.ts).
//
// KEYED BY (program id, code). Never by the code alone: 6004 is EmptyPool on
// the DEX, AlreadyGraduated on the launchpad and AlreadyEnrolled on the hook.
// Unknown → a short generic sentence plus the short code, with the raw
// message left to the caller (keep it in a tooltip or a collapsed detail —
// the hex blob is still what support needs).
//
// The rows mirror the IDLs' error tables (target/idl/sigma_launchpad.json,
// sigma_dex.json, sigma_gold.json) by NUMBER and NAME. The names are a display
// copy of those tables, not a second source of truth: a row is used only when
// Anchor's parsed `name` is absent (Token-2022 logs none) or agrees with it. A
// row whose name disagrees is stale and falls back to the generic sentence
// carrying the parsed name. That is how a stale row shows up as a wrong word
// rather than a wrong meaning.
//
// sigma_marketing and sigma_paperhands are RETIRED (docs/fee-split-pivot-
// 2026-10-11.md §6.2, §6.3): their tables are gone with them. The marketing
// refusals are launchpad rows (6072–6090), the retired creates answer 6090 /
// 6091, a split record left off a trade is 6092 (DEX 6028), and the
// paper-hands refusal is a Gold row (6007) now. Pre-launch marketing's three
// modes (founder, 2026-10-17) append 6093–6102: the mode byte, the founder's
// Open ↔ Whitelist switch and member list, the retired v1 claim, and the
// founder-curated publish (6102 its compare-and-swap on what has been claimed).

import { TOKEN_2022_PROGRAM_ID, TOKEN_PROGRAM_ID } from "@solana/spl-token";
import { goldProgramId, isGoldProgramConfigured } from "@/lib/gold/pda";
import { SIGMA_PROGRAM_ID, isSigmaConfigured } from "./programs";
import { DEX_PROGRAM_ID, isDexConfigured } from "./dexPrograms";
import { feeSharingProgramId, isFeeSharingProgramConfigured } from "@/lib/feeSharing/pda";
import type { ProgramError } from "./txErrorLogs";

/** sigma-launchpad — the Big Red rows (6022–6031, 6037) and, since the pivot,
 *  the split rows (6062–6071, 6091–6092), the marketing bolt-on's (6072–6090)
 *  and pre-launch marketing's modes (6093–6102) in
 *  declaration order (programs/sigma-launchpad/src/errors.rs; the IDL agrees).
 *  The launchpad is DEPLOYED, so these numbers are fixed: appends only. The
 *  trade-path codes before 6062 stay generic on purpose — the panels that
 *  send buys and sells already pre-empt them before a signature. */
const LAUNCHPAD: Record<number, [name: string, sentence: string]> = {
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

  // ── The fee split (pivot §6.5) ──
  6062: ["SplitSumMismatch", "The split must divide the whole creator leg: team + dev + holders must add up to 50 bps, in whole bps."],
  6063: ["SplitTeamWalletRequired", "A team share needs a team wallet that is not your own. Name a partner, or set the team share to 0."],
  6064: ["SplitHourInvalid", "Pick a Golden Hour (UTC 0–23) when holders have a share; a launch with no holders share has no hour."],
  6065: [
    "TeamWalletMissing",
    "This market pays a team wallet on every trade and its account was not passed. Retry — the client appends it; nothing moved.",
  ],
  6066: ["SplitHoldersOnQuoteMarket", "A holders share cannot trade against a pair asset yet. Set holders to 0 on a pair market, or pair with SOL."],
  6067: ["BigRedNothingToRedirect", "Big Red redirects your dev share, and this launch gives the dev 0 bps — there is nothing to redirect."],
  6068: ["SplitMintNotFresh", "The launch mint is not fresh (it needs zero supply, 6 decimals, the market as authority and no freeze authority). Retry the launch."],
  6069: ["SplitMintExtensions", "The launch mint must carry exactly one extension — the sigma-gold transfer hook with no authority. Retry the launch."],
  6070: ["SplitPresaleFixedUnsupported", "A fixed-raise presale charges no trade fee, so it has nothing to reflect: set holders to 0 and turn pre-launch marketing off."],
  6071: ["SplitConfigMismatch", "The split record passed with this transaction is not this market's. Retry — the client derives the real one; nothing moved."],

  // ── The marketing bolt-on (pivot §6.5; Stream M) ──
  6072: ["MarketingWindowOutOfRange", "Airdrop window: 24 hours to 21 days."],
  6073: ["MarketingSnapshotClosed", "The airdrop window has closed — no further snapshot can be published; the threshold verdict is final."],
  6074: ["MarketingInvalidSnapshot", "A snapshot needs a non-zero root, total points and participant count."],
  6075: ["MarketingNoSnapshot", "No snapshot has been published for this allocation yet — claims open once the nightly poll publishes one that meets the wallet threshold."],
  6076: ["MarketingThresholdNotMet", "The wallet threshold has not been met, so claims are locked — five real wallets per percent of the allocation."],
  6077: ["MarketingClaimsClosed", "Claims have closed: the window and its 7-day grace have both passed. The remainder burns at settle."],
  6078: ["MarketingInvalidProof", "Your proof does not match the published snapshot — refresh and try again."],
  6079: ["MarketingInvalidPoints", "The points in this claim are not valid against the snapshot — refresh and try again."],
  6080: ["MarketingNothingToClaim", "Nothing to claim: this wallet has already taken its whole entitlement under the current snapshot."],
  6081: ["MarketingInsolvent", "The payout would exceed the allocation or what the vault holds."],
  6082: ["MarketingAlreadySettled", "This allocation has already been settled — its remainder was burned."],
  6083: ["MarketingSettleNotYetAllowed", "Settle is not allowed yet: the vault burns at the deadline if the threshold was never met, or 7 days after it when it was."],
  6084: ["MarketingNotAClaimant", "Only a wallet that has claimed from this allocation can owe the paper-hands tax."],
  6085: ["MarketingNothingDue", "No paper-hands tax is due — the excess is zero."],
  6086: ["MarketingFounderCannotClaim", "The launch creator cannot claim from their own airdrop allocation, or be put on its list."],
  6087: ["MarketingSnapshotNotMonotonic", "A replacement snapshot cannot shrink the total points — refresh and try again."],
  6088: [
    "MarketingUnauthorized",
    "Only the pre-launch marketing authority may publish snapshots, only the launchpad config authority may set it, and only the launch's founder may change its list, its mode or its curated slices.",
  ],
  6089: ["MarketingAllocationMissing", "This launch has a pre-launch marketing allocation and its accounts were not passed. Retry — the client appends them; nothing moved."],
  6090: ["MarketingRetiredUseSplit", "That launch instruction is retired — launch with the split create and set pre-launch marketing there. Refresh and retry."],
  6091: ["GoldRetiredUseSplit", "That launch instruction is retired — a holders-only launch is the split create with team 0 / dev 0 / holders 50 and an hour. Refresh and retry."],
  6092: ["SplitMissing", "This launch's split record was not passed with the trade. Retry — the client sends the split record; nothing moved."],

  // ── Pre-launch marketing's three modes (founder, 2026-10-17) ──
  6093: ["MarketingModeInvalid", "That pre-launch marketing mode isn't one the launchpad accepts, or Founder-curated was picked with no allocation to curate."],
  6094: ["MarketingGateCurated", "A founder-curated allocation has no open/whitelist switch and no member list — its slices are published by the founder instead."],
  6095: ["MarketingNotWhitelisted", "This allocation pays only the wallets its founder approved, and this wallet isn't on that list."],
  6096: ["MarketingMemberRemoved", "The founder removed this wallet from this allocation, so it can't claim."],
  6097: ["MarketingClaimUseV2", "That claim instruction is retired. Refresh and claim again — the page sends the current one; nothing moved."],
  6098: ["MarketingGateStale", "The list's mode changed since this page loaded. Reload and try again; nothing moved."],
  6099: ["MarketingWhitelistEmpty", "Whitelist mode needs at least one approved wallet saved on chain — save the list first, then switch."],
  6100: ["MarketingCuratedFounderPublish", "A founder-curated allocation is published by its founder's own signature, not by the leaderboard's snapshot."],
  6101: ["MarketingNotCurated", "Only a founder-curated allocation takes published slices — this one is filled by the leaderboard."],
  6102: ["MarketingCuratedClaimsMoved", "A claim landed while you were publishing — review the slices and publish again."],
  // ── Review 2026-11-01 fix wave (programs/sigma-launchpad/src/errors.rs, appended) ──
  6103: ["FeeVaultMissing", "A fee recipient's vault account was not passed with this trade. Refresh and retry — the client derives it; nothing moved."],
  6104: ["FeeVaultEmpty", "There is nothing above the vault's rent floor to claim yet."],
  6105: ["PresaleDurationInvalid", "The presale duration is outside the allowed range. Pick a shorter or longer window and try again."],
  6106: ["PresaleDeadlinePassed", "This presale's deadline has passed, so it takes no further contributions."],
  6107: ["PresaleNotRefundable", "Refunds open only after the presale deadline, and only when the target was not reached."],
  6108: ["ContributionNotClosable", "This contribution still backs an unclaimed presale allocation, so it cannot be closed yet."],
  6109: ["CurveNotSoldOut", "This token graduates only once its curve has sold out."],
  6110: ["QuoteMintHasAuthority", "That pair asset keeps a mint or freeze authority (or a similar issuer control), so it cannot back a launch."],
  6111: ["SellWorthNothing", "This sale is too small: it rounds to zero SOL. Sell a larger amount."],
  6112: ["FeeVaultTopUpExceedsProceeds", "This sale is too small to cover a fee vault's one-time rent deposit. Sell a larger amount; nothing moved."],
  6113: ["MigrationFeeExceedsLiquidity", "The graduated liquidity cannot cover the migration fee."],
  6114: ["MinTokensOutZero", "The buy had no minimum-tokens floor. Refresh the quote and try again; nothing moved."],
  // ── Fee sharing (programs/sigma-launchpad/src/errors.rs, appended after
  // Zero Capital's 6115). The hook reads every one of these off the chain
  // before the prompt, so a creator sees them only on a race. ──
  6116: [
    "CreatorFeesHandedOver",
    "This launch's creator fees were handed to a fee sharing config, so Big Red can no longer be configured on it.",
  ],
  6117: ["HandoffBigRedEnabled", "Big Red is enabled on this launch. Disable it first, then set up fee sharing; nothing moved."],
  6118: [
    "HandoffQuoteMarket",
    "This launch trades against a pair asset and pays its creator fees in that asset, so they cannot be shared through a fee sharing config.",
  ],
  6119: [
    "HandoffAccountsMissing",
    "This launch's creator fees are shared, and the trade did not carry the accounts that say so. Retry — the client appends them; nothing moved.",
  ],
  // ── Audit #20 (appended after fee sharing's 6119): a config setter refused
  // the all-zero key. Only the config authority's own tooling can raise it. ──
  6120: [
    "AdminKeyIsDefault",
    "That authority or treasury address is the all-zero key, which nothing can sign for. Use a real address; nothing changed.",
  ],
};

/** sigma-fee-sharing — the whole roster (programs/sigma-fee-sharing/src/
 *  errors.rs, in declaration order; target/idl/sigma_fee_sharing.json agrees
 *  and the crate's `error_codes_are_the_wire` test pins the numbers).
 *  useSigma.lockFeeShares validates the list and reads every shareholder
 *  wallet before the prompt, so these are what a race or another client
 *  produces. */
const FEE_SHARING: Record<number, [name: string, sentence: string]> = {
  6000: ["NotAdmin", "Only the wallet that set up fee sharing for this launch can write its share list."],
  6001: ["AdminRevoked", "This launch's share list is already locked. It was written once and can never be changed."],
  6002: ["BadShareholderCount", "A share list holds between one and ten shareholders."],
  6003: ["ZeroShare", "Every shareholder's share must be above zero."],
  6004: ["SharesNotWhole", "The shares must add up to exactly the whole — no more, no less."],
  6005: ["DuplicateShareholder", "The same address appears twice in the share list. Each wallet appears once; combine their shares."],
  6006: ["ForbiddenShareholder", "A shareholder cannot be the fee sharing config, one of its vaults or a program."],
  6007: [
    "ShareholderAccountsMismatch",
    "The shareholder accounts passed with this transaction do not match the list, one per entry in its order. Refresh and retry; nothing moved.",
  ],
  6008: ["ShareholderNotWritable", "A shareholder account was passed read-only. Refresh and retry — the client passes them writable; nothing moved."],
  6009: [
    "ShareholderNotFundedWallet",
    "Every shareholder must already be a funded wallet: one of them does not exist yet, is below the network's minimum balance, or is an account owned by a program. Nothing was written.",
  ],
  6010: ["MathOverflow", "The fee sharing arithmetic overflowed."],
  // Appended 2026-11-15. The lock pays the fees accrued before it to the
  // admin; useSigma.lockFeeShares reads the wallet and refuses this before
  // the prompt (FEE_SHARING_ADMIN_NOT_PAYABLE), so it is a race's error.
  6011: [
    "AdminNotPayable",
    "The admin wallet cannot receive the fees accrued before the lock without falling below the network's rent minimum. Fund the wallet and retry; nothing was written.",
  ],
};

export interface DescribableTxError {
  code: string;
  message: string;
  programError?: ProgramError | null;
}

/** sigma-gold — the composite hook (target/idl/sigma_gold.json), by code. The
 *  three paper-hands rows (6007–6009) are the pivot's appends; 6007 is the
 *  one a seller can hit, and the sell paths prepay it in the same transaction.
 *  6010 was appended 2026-11-16: the hour is frozen at the fee handover. */
const GOLD: Record<number, [name: string, sentence: string]> = {
  6000: ["Unauthorized", "Only the launch creator may change the Golden Hour."],
  6001: ["NotTransferring", "The Gold hook may only run inside a transfer of its mint."],
  6002: ["BadHour", "The Golden Hour must be a UTC hour from 0 to 23."],
  6003: ["MintNotHooked", "This mint does not carry the sigma-gold transfer hook, so it cannot be a Gold launch."],
  6004: ["AlreadyEnrolled", "This wallet is already enrolled."],
  6005: ["NothingToClaim", "Nothing to claim."],
  6006: ["MathOverflow", "The Gold arithmetic overflowed."],
  6007: [
    "PaperHandsTaxDue",
    "This sale moves more than your free 20% out of your wallet in the last 24 h and the tax was not prepaid — " +
      "a quote taken at a 24-hour window boundary can lag the chain by one reset. Retry the sell; Sigma prepays the tax in the same transaction.",
  ],
  6008: ["BadRow", "The paper-hands row passed with this transaction is missing or is not this wallet's. Retry — the client derives it; nothing moved."],
  6009: ["BadAmount", "The amount must be greater than zero, and a claim total cannot shrink."],
  6010: [
    "HourFrozenAtHandover",
    "The Golden Hour was locked when this coin's creator fees were handed over. It can no longer be moved; nothing changed.",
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
 *  are fixed: appends only. 6026–6027 are the split's (pivot §6.4);
 *  6029–6033 the 2026-11-01 review's (quote-mint authority, fee vaults,
 *  pool-token tamper). The
 *  pre-existing 6000–6023 keep the generic path — they are the AMM's own
 *  slippage/liquidity/pause rows and the hooks already describe the ones a
 *  user can act on before the prompt. */
const DEX_APPENDED: Record<number, [name: string, sentence: string]> = {
  6024: [
    "GoldAccountsMissing",
    "This token's hook accounts (the gold config and vault) were not passed with the swap. Retry — the client appends them; nothing moved.",
  ],
  6025: [
    "GoldQuotePoolUnsupported",
    "A holders share trades against SOL in this release; a pool denominated in another asset is not supported for it yet.",
  ],
  6026: [
    "TeamWalletMissing",
    "This token pays a team wallet on every swap and its account was not passed. Retry — the client appends it; nothing moved.",
  ],
  6027: [
    "SplitConfigMismatch",
    "The split record passed with this swap is not this token's. Retry — the client derives the real one; nothing moved.",
  ],
  6028: ["SplitMissing", "This token's split record was not passed with the swap. Retry — the client sends the split record; nothing moved."],
  // ── Review 2026-11-01 (programs/sigma-dex/src/errors.rs, appended) ──
  6029: ["QuoteMintHasAuthority", "That pair asset keeps a mint or freeze authority (or a similar issuer control), so it cannot back a pool."],
  6030: ["FeeVaultMissing", "A fee recipient's vault account was not passed with this swap. Refresh and retry — the client derives it; nothing moved."],
  6031: ["FeeVaultEmpty", "There is nothing above the vault's rent floor to claim yet."],
  6032: ["FeeVaultTopUpExceedsProceeds", "This sale is too small to cover a fee vault's one-time rent deposit. Sell a larger amount; nothing moved."],
  6033: ["PoolTokenAccountTampered", "This pool's token account is not a clean vault for the pool, so the pool cannot be created."],
};

function lookup(pe: ProgramError): [name: string, sentence: string] | null {
  if (isSigmaConfigured() && pe.programId === SIGMA_PROGRAM_ID.toBase58()) {
    return LAUNCHPAD[pe.code] ?? null;
  }
  if (isDexConfigured() && pe.programId === DEX_PROGRAM_ID.toBase58()) {
    return DEX_APPENDED[pe.code] ?? null;
  }
  if (isGoldProgramConfigured() && pe.programId === goldProgramId().toBase58()) {
    return GOLD[pe.code] ?? null;
  }
  if (isFeeSharingProgramConfigured() && pe.programId === feeSharingProgramId().toBase58()) {
    return FEE_SHARING[pe.code] ?? null;
  }
  if (pe.programId === TOKEN_2022_PROGRAM_ID.toBase58() || pe.programId === TOKEN_PROGRAM_ID.toBase58()) {
    return TOKEN[pe.code] ?? null;
  }
  return null;
}

/** Codes the client raises BEFORE the wallet prompt with a sentence already
 *  written for the user; their message is the description. */
const SELF_DESCRIBING = new Set([
  // Sent, never on chain, and past the last block it could be in (landSigned).
  "NOT_LANDED",
  "PAPER_HANDS_TAX_UNAFFORDABLE",
  // The P8 disclosure: a claimant's first sell needs the acknowledgement.
  "PAPER_HANDS_ACK_REQUIRED",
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
  "GOLD_NOT_DEPLOYED",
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
  // configureBigRed / topUpBigRed on a market whose creator fees were handed
  // to a fee sharing config — the mirror of CreatorFeesHandedOver (6116).
  "BIG_RED_HANDED_OVER",
  // configureBigRed(enabled) on a LEGACY Gold launch — the mirror of the
  // program's GoldMarket refusal, written for the creator before the prompt.
  "GOLD_MARKET",
  // configureBigRed(enabled) on a split with dev 0 — the mirror of
  // BigRedNothingToRedirect (6067).
  "BIG_RED_NOTHING_TO_REDIRECT",
  // createSplitLaunch's refusals — the pure rule's codes, each a sentence.
  "SPLIT_SUM",
  "SPLIT_TEAM_WALLET_REQUIRED",
  "SPLIT_HOUR",
  "SPLIT_HOLDERS_ON_PAIR",
  "SPLIT_PRESALE_FIXED",
  "MARKETING_BPS",
  "MARKETING_WINDOW",
  "MARKETING_MODE",
  "MARKETING_HASHTAG",
  "MARKETING_SLICES",
  // Pre-launch marketing's founder writes (useSigma.setMarketingMode /
  // setMarketingMembers / publishCuratedSnapshot) — each refusal written for
  // the founder before the prompt.
  "GATE_CURATED",
  "NOT_FOUNDER",
  "SETTLED",
  "WINDOW_CLOSED",
  "GATE_STALE",
  "WHITELIST_EMPTY",
  "MEMBER_INVALID",
  "CLAIMS_READ_FAILED",
  "NOT_CURATED",
  "SLICE_BELOW_CLAIMED",
  "SLICES_EXCEED",
  "TOO_MANY_SLICES",
  // The claims read and the allocation read disagreed (a claim landing
  // between them, or a lagging node), and the publish refused on chain
  // because a claim landed after the plan's read (6102, re-planned).
  "CLAIMS_INCONSISTENT",
  "CURATED_CLAIMS_MOVED",
  // The create pipeline's pre-signature availability check (2026-10-17).
  "HASHTAG_TAKEN",
  "TICKER_TAKEN",
  "INVALID_HASHTAG",
  "HASHTAG_CHECK_FAILED",
  "MARKETING_NOT_READY",
  // Fee sharing (useSigma.lockFeeShares /
  // distributeCreatorFees) — every refusal is read off the chain and written
  // for the creator before the prompt. The first nine are
  // `FEE_SHARING_${FeeSharingCreateBlocker}` (src/lib/feeSharing/read.ts).
  "FEE_SHARING_NOT_CONFIGURED",
  "FEE_SHARING_VENUES_NOT_CONFIGURED",
  "FEE_SHARING_PROGRAM_NOT_DEPLOYED",
  "FEE_SHARING_MARKET_NOT_FOUND",
  "FEE_SHARING_ALREADY_CREATED",
  "FEE_SHARING_BIG_RED_STATE_MISSING",
  "FEE_SHARING_NO_SPLIT",
  "FEE_SHARING_PAIR_MARKET",
  "FEE_SHARING_BIG_RED_ENABLED",
  "FEE_SHARING_NOT_CREATOR",
  "FEE_SHARING_INSUFFICIENT_SOL",
  "FEE_SHARING_LIST_INVALID",
  "FEE_SHARING_LOCKED",
  "FEE_SHARING_NOT_ADMIN",
  "FEE_SHARING_SHAREHOLDER_NOT_FUNDED",
  // The create and the lock, measured before the prompt, would not fit one
  // packet. Unreachable for a list the rule admits (seven wallets).
  "FEE_SHARING_TOO_LARGE",
  "FEE_SHARING_NO_CONFIG",
  "FEE_SHARING_NOTHING_TO_DISTRIBUTE",
  // No shareholder wallet can receive its amount right now (the program
  // would land, earmark everything and pay nobody).
  "FEE_SHARING_NOTHING_PAYABLE",
  // The lock pays the accrued fees to the admin first; the pre-prompt twin
  // of the program's AdminNotPayable (6011).
  "FEE_SHARING_ADMIN_NOT_PAYABLE",
  // A buy or sell stopped BEFORE the prompt because the client could not
  // read where the market's creator leg goes (RPC error), or read the
  // handed-over flag without its record — the trade would be refused on
  // chain (HandoffAccountsMissing, 6119).
  "CREATOR_LEG_UNREADABLE",
  "HANDOFF_RECORD_UNREADABLE",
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

/**
 * Why a trade did not happen, in one plain sentence, whatever threw it. The
 * Robinhood and stock engines word theirs already, and so does a refusal made
 * before anything is signed. Never a code, and never a maybe: a trade that
 * throws did not happen (landSigned.ts, evmTradeCore's landTrade).
 */
export function tradeFailureWords(e: unknown): string {
  const known = e as Partial<DescribableTxError> | null | undefined;
  if (known?.programError) {
    switch (known.programError.name) {
      case "SlippageExceeded":
        return "The price moved past your limit first. Nothing was traded; try again.";
      case "Paused":
        return "Trading is paused right now. Nothing was traded.";
    }
    return describeTxError(known as DescribableTxError);
  }
  switch (known?.code) {
    case "SIGN_REJECTED":
      return "It couldn't be sent. Nothing was traded; try again.";
    case "RPC_FAILED":
      return "The network didn't answer in time. Nothing was traded; try again.";
    case "SEND_FAILED":
      return "The network refused it. Nothing was traded; try again.";
    case "TX_ERROR":
      return "It didn't go through. Nothing was traded; try again.";
    case "NOT_LANDED":
      return "The network didn't take it in time. Nothing was traded; try again.";
  }
  return e instanceof Error && e.message ? e.message : "Nothing was traded. Try again.";
}
