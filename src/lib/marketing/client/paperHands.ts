// The sell path's paper-hands tax — quote it, then prepay it (spec §7.3), on
// the COMPOSITE hook (docs/fee-split-pivot-2026-10-11.md §6.2, §6.3).
//
// ISOMORPHIC: reads three accounts and builds one instruction; nothing here
// signs. The callers are every Sigma path that moves a launch mint OUT of a
// wallet: `useSigma.sell` on the curve, `useSigmaDex.swap` (sell direction)
// and `useSigmaDex.addLiquidity` on the AMM — the hook measures all three
// identically, so all three quote here and, when the quote says the hook would
// refuse (`excess > 0`), prepend `pay_paper_hands_tax(excess)` — with the tax
// transfers' own hook extras — so the outflow that follows lands with exactly
// the allowance it needs. The arithmetic itself lives in
// onchain/paperHandsMath.ts (the Rust hook's pure functions, transcribed);
// this file only fetches its inputs and packages its output.
//
// WHAT CHANGED WITH THE PIVOT. The allocation is the LAUNCHPAD's
// ["allocation", mint]; the row is sigma-GOLD's ["ph", mint, wallet]; the
// 7-day period runs from the ROW's first_claim_at (O11), not from launch; and
// the tax leaves the payer THREE ways by the launch's ["split", mint] record
// (O5): the team wallet's ATA when team_bps > 0, the founder's ATA for the dev
// leg, and the holders' leg BURNED — so the prepay reads the split too and
// names the team wallet's account (Anchor None when the team has no share).
//
// A quote that does not apply is the common case and costs one batched read:
// most launches have no allocation, and most wallets on a marketing coin
// never claimed and so have no row. Both absences are "never measured". The
// founder is a "no row" wallet BY CONSTRUCTION (MarketingFounderCannotClaim).
//
// THE CLOCK. The hook reads the cluster clock, so the quote does too: the
// Clock sysvar rides in the same batched read as the row. The last
// BOUNDARY_MARGIN_SECS of a live 24 h window are quoted AS IF THE WINDOW HAD
// LAPSED on purpose — a sell signed in that sliver either lands after the
// reset (quote exact) or before it (refused, retried), never overpaid.

import { Connection, PublicKey, SYSVAR_CLOCK_PUBKEY, TransactionInstruction } from "@solana/web3.js";
import { getAssociatedTokenAddressSync, TOKEN_2022_PROGRAM_ID } from "@solana/spl-token";
import { PAPERHANDS_WINDOW_SECS } from "@/lib/marketing/constants";
import { decodeAllocation, decodePaperHandsRow, ixPayPaperHandsTax } from "@/lib/marketing/onchain/encode";
import {
  neededExcess,
  quotePaperHandsTax as quoteFromWindow,
  taxForExcess,
  type PaperHandsQuote,
  type PaperHandsWindow,
} from "@/lib/marketing/onchain/paperHandsMath";
import {
  allocationPda,
  isMarketingProgramConfigured,
  isPaperhandsProgramConfigured,
  paperHandsRowPda,
} from "@/lib/marketing/pda";
import { deriveLaunchSplit, decodeLaunchSplitAccount, type LaunchSplitSnapshot } from "@/lib/solana/programs";
import { goldHookAccountMetas } from "@/lib/gold/hookAccounts";

/** The last stretch of a live 24 h window that is quoted as already lapsed —
 *  sized to cover a wallet prompt plus landing, the time between the quote
 *  and the hook's own clock read. See the header for why this side. */
export const BOUNDARY_MARGIN_SECS = 60n;
const WINDOW = BigInt(PAPERHANDS_WINDOW_SECS);
/** Clock sysvar layout: slot u64 @0, epoch_start_timestamp i64 @8, epoch u64
 *  @16, leader_schedule_epoch u64 @24, unix_timestamp i64 @32. */
const CLOCK_UNIX_TIMESTAMP_OFFSET = 32;

export interface QuotePaperHandsTaxArgs {
  connection: Connection;
  mint: PublicKey;
  /** The wallet about to move tokens OUT (the sell's signer). */
  wallet: PublicKey;
  /** Base units leaving the wallet in the sell. */
  amount: bigint;
  /** Unix seconds. Defaults to the CLUSTER clock (the Clock sysvar, read in
   *  the same batch as the row), with the last BOUNDARY_MARGIN_SECS of a live
   *  window quoted as lapsed — see the header. An explicit value gets no
   *  margin (tests, scripts). */
  now?: bigint;
}

/** The §7.3 quote plus what the prepay instruction and the caller need. */
export interface PaperHandsTaxQuote extends PaperHandsQuote {
  /** allocation.founder — the dev leg's destination. Null when the quote does
   *  not apply because there is no allocation. */
  founder: PublicKey | null;
  /** The launch's split, or null when the mint has none (a legacy marketing
   *  mint — none exists; kept honest rather than assumed). */
  split: LaunchSplitSnapshot | null;
  /** True when this wallet HAS a row — it claimed from the allocation — even
   *  when the quote does not apply (period over, nothing above the free
   *  amount). The disclosure acknowledgement (P8) keys on this, not on
   *  `applies`: a claimant whose period ended still saw the allocation land. */
  claimant: boolean;
  /** The clock the quote was taken on (after the boundary margin, if any). */
  now: bigint;
}

const NO_QUOTE: PaperHandsTaxQuote = {
  applies: false,
  excess: 0n,
  tax: 0n,
  free: 0n,
  windowOutflow: 0n,
  prepaid: 0n,
  taxEnd: 0n,
  founder: null,
  split: null,
  claimant: false,
  now: 0n,
};

interface QuoteInputs {
  founder: PublicKey;
  split: LaunchSplitSnapshot | null;
  row: PaperHandsWindow | null;
  now: bigint;
}

/** The one batched read behind every quote here: the allocation, the launch's
 *  split, the wallet's row, and the Clock sysvar. Null when the mint has no
 *  allocation. */
async function readQuoteInputs(a: {
  connection: Connection;
  mint: PublicKey;
  wallet: PublicKey;
  now?: bigint;
}): Promise<QuoteInputs | null> {
  const [allocInfo, splitInfo, rowInfo, clockInfo] = await a.connection.getMultipleAccountsInfo(
    [allocationPda(a.mint), deriveLaunchSplit(a.mint)[0], paperHandsRowPda(a.mint, a.wallet), SYSVAR_CLOCK_PUBKEY],
    "confirmed"
  );
  if (!allocInfo) return null;
  const allocation = decodeAllocation(allocInfo.data);
  if (!allocation) {
    // An account at the allocation address that does not decode is a layout
    // drift, not "no allocation" — refusing to quote would let a sell go out
    // unpaid and fail on chain, but pretending it is unmeasured is the same
    // outcome with a lie attached. Name it.
    throw new Error(`MarketingAllocation for ${a.mint.toBase58()} has an unexpected layout.`);
  }
  const split = splitInfo ? decodeLaunchSplitAccount(splitInfo.data) : null;
  const decodedRow = rowInfo ? decodePaperHandsRow(rowInfo.data) : null;
  if (rowInfo && !decodedRow) {
    throw new Error(`Paper-hands row for ${a.wallet.toBase58()} has an unexpected layout.`);
  }
  const row: PaperHandsWindow | null = decodedRow
    ? {
        claimed: decodedRow.claimed,
        firstClaimAt: decodedRow.firstClaimAt,
        lastOutflowAt: decodedRow.lastOutflowAt,
        windowOutflow: decodedRow.windowOutflow,
        prepaidExcess: decodedRow.prepaidExcess,
      }
    : null;
  const chainNow =
    clockInfo && clockInfo.data.length >= CLOCK_UNIX_TIMESTAMP_OFFSET + 8
      ? clockInfo.data.readBigInt64LE(CLOCK_UNIX_TIMESTAMP_OFFSET)
      : null;
  let now = a.now ?? chainNow ?? BigInt(Math.floor(Date.now() / 1000));
  if (a.now === undefined && row && row.lastOutflowAt !== 0n) {
    // Inside the last BOUNDARY_MARGIN_SECS of a live window, quote as if it
    // had already lapsed (header). Only the 24 h boundary gets this: the
    // period end fails closed on chain in both directions, so there is
    // nothing to bias there.
    const untilReset = row.lastOutflowAt + WINDOW - now;
    if (untilReset > 0n && untilReset <= BOUNDARY_MARGIN_SECS) now = row.lastOutflowAt + WINDOW;
  }
  return { founder: new PublicKey(allocation.founder), split, row, now };
}

/**
 * Read the allocation, the split and the wallet's row and quote the tax the
 * hook would demand for `amount` leaving now. `applies: false` when the mint
 * has no allocation, the wallet has no row (never claimed — the founder
 * always lands here), or the wallet's 7-day period is over; otherwise the
 * §2.1 arithmetic with `excess` the part of this outflow the current
 * allowance does not cover and `tax = ceil(excess × 33%)`.
 */
export async function quotePaperHandsTax(a: QuotePaperHandsTaxArgs): Promise<PaperHandsTaxQuote> {
  if (!isMarketingProgramConfigured() || !isPaperhandsProgramConfigured()) return NO_QUOTE;
  const inputs = await readQuoteInputs(a);
  if (!inputs) return NO_QUOTE;
  const { founder, split, row, now } = inputs;
  const q = quoteFromWindow({ row, amount: a.amount, now });
  return { ...q, founder, split, claimant: row !== null, now };
}

/**
 * The most a wallet can move out in one transaction when the prepaid tax
 * leaves the SAME token account as the outflow: the largest `n` with
 * `n + tax(n) ≤ balance`. `balance` when nothing is measured. Monotone in
 * `n`, so a binary search is exact.
 *
 * Worked (spec §2.1 numbers): claimed 1,000, fresh window, balance 1,000 →
 * 801 (801 + ceil(33% × 601) = 801 + 199 = 1,000; 802 + 199 = 1,001).
 */
export function maxSellableWithTax(
  quote: Pick<PaperHandsTaxQuote, "applies" | "free" | "windowOutflow" | "prepaid">,
  balance: bigint
): bigint {
  if (balance <= 0n) return 0n;
  if (!quote.applies) return balance;
  const costOf = (n: bigint): bigint => {
    const needed = neededExcess(quote.windowOutflow, n, quote.free);
    const uncovered = needed > quote.prepaid ? needed - quote.prepaid : 0n;
    return n + taxForExcess(uncovered);
  };
  let lo = 0n;
  let hi = balance;
  while (lo < hi) {
    const mid = (lo + hi + 1n) / 2n;
    if (costOf(mid) <= balance) lo = mid;
    else hi = mid - 1n;
  }
  return lo;
}

export interface QuoteMaxPaperHandsSellArgs {
  connection: Connection;
  mint: PublicKey;
  wallet: PublicKey;
  /** The wallet's current balance of the mint, in base units. */
  balance: bigint;
  /** As QuotePaperHandsTaxArgs.now. */
  now?: bigint;
}

/** `maxSellableWithTax` over a live quote — for a "sell 100%" / Max control
 *  on a hooked mint, so the size it picks is one the transaction can pay
 *  for. Returns `balance` whenever no tax is measured. */
export async function quoteMaxPaperHandsSell(a: QuoteMaxPaperHandsSellArgs): Promise<bigint> {
  const q = await quotePaperHandsTax({
    connection: a.connection,
    mint: a.mint,
    wallet: a.wallet,
    amount: 0n,
    now: a.now,
  });
  return maxSellableWithTax(q, a.balance);
}

export interface BuildPayPaperHandsTaxArgs {
  mint: PublicKey;
  /** The claimant paying — signs, and must hold a claim for this allocation. */
  payer: PublicKey;
  /** allocation.founder, from the quote. Never from user input. */
  founder: PublicKey;
  /** The launch's split, from the quote: names the team wallet's ATA when the
   *  team has a share. Null ⇒ no team leg (Anchor None). */
  split: LaunchSplitSnapshot | null;
  /** The excess being covered (NOT the tax): the program computes the tax. */
  excess: bigint;
  /** The account the tax leaves. Defaults to the payer's Token-2022 ATA,
   *  which is also where `sell` moves from, so one allowance covers both. */
  payerToken?: PublicKey;
  /** Every split mint is Token-2022; the parameter exists so a caller that
   *  already read the mint owner passes it instead of this file assuming. */
  tokenProgram?: PublicKey;
}

/**
 * `pay_paper_hands_tax(excess)` with the composite hook's extras appended for
 * EACH hooked transfer the program makes — payer → founder (the dev leg) and,
 * when the launch has a team share, payer → team wallet — deduped: the two
 * lists share the config, vault, the payer's holder row and the payer's
 * paper-hands row, and differ only in the destination owner's holder row.
 * The holders' leg is burned, which no hook sees. Derived locally, so the
 * founder's / team's ATA may be created inside the instruction
 * (`init_if_needed`) without the resolver having to read it.
 */
export function buildPayPaperHandsTaxInstruction(a: BuildPayPaperHandsTaxArgs): TransactionInstruction {
  const tokenProgram = a.tokenProgram ?? TOKEN_2022_PROGRAM_ID;
  const payerToken = a.payerToken ?? getAssociatedTokenAddressSync(a.mint, a.payer, true, tokenProgram);
  const teamWallet = a.split && a.split.teamBps > 0 ? a.split.teamWallet : null;
  const ix = ixPayPaperHandsTax({
    mint: a.mint,
    payer: a.payer,
    payerToken,
    founder: a.founder,
    teamWallet,
    tokenProgram,
    excess: a.excess,
  });
  const extras = [
    ...goldHookAccountMetas(a.mint, a.payer, a.founder),
    ...(teamWallet ? goldHookAccountMetas(a.mint, a.payer, teamWallet) : []),
  ];
  for (const meta of extras) {
    const existing = ix.keys.find((k) => k.pubkey.equals(meta.pubkey));
    if (existing) existing.isWritable = existing.isWritable || meta.isWritable;
    else ix.keys.push(meta);
  }
  return ix;
}
