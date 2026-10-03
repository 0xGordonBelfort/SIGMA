// The sell path's paper-hands tax — quote it, then prepay it (spec §7.3).
//
// ISOMORPHIC: reads three accounts and builds one instruction; nothing here
// signs. The callers are every Sigma path that moves a hooked mint OUT of a
// wallet: `useSigma.sell` on the curve, `useSigmaDex.swap` (sell direction)
// and `useSigmaDex.addLiquidity` on the AMM — the hook measures all three
// identically, so all three quote here and, when the quote says the hook
// would refuse (`excess > 0`), prepend `pay_paper_hands_tax(excess)` — with
// the tax transfer's own hook accounts — so the outflow that follows lands
// with exactly the allowance it needs. The arithmetic itself lives in
// onchain/paperHandsMath.ts (the Rust hook's pure functions, transcribed);
// this file only fetches its inputs and packages its output.
//
// A quote that does not apply is the common case and costs one batched read:
// most launch mints have no Allocation, and most wallets on a marketing coin
// never claimed and so have no row. Both absences are "never measured". The
// founder is a "no row" wallet BY CONSTRUCTION: `claim` refuses it
// (FounderCannotClaim, settled 2026-10-02), so it is never enrolled and
// nothing here needs to know who it is beyond where the tax goes. There is
// no founder branch in this file on purpose — the one that was here mirrored
// a tax-0 self-grant the program no longer has.
//
// THE CLOCK. The hook reads the cluster clock, so the quote does too: the
// Clock sysvar rides in the same batched read as the row (its unix_timestamp
// is the i64 at byte 32 — the read tests/marketing-allocation.test.ts
// `chainNow()` makes). The browser clock is only the fallback when the sysvar
// read fails. A quote on the wrong side of a 24-hour window boundary is wrong
// in BOTH directions: chain ahead of the quote (or the signing/landing
// latency crossing the boundary) → `grant_excess` resets the window on chain,
// the tax transfer still moves to the founder, and the outflow would have
// been free — a tax paid for nothing, with no refund; chain behind the quote →
// the hook refuses PaperHandsTaxDue and the user retries with a fresh quote.
// The second is recoverable and the first is not, so the last
// BOUNDARY_MARGIN_SECS of a window are quoted AS IF THE WINDOW HAD LAPSED on
// purpose: a sell signed in that sliver either lands after the reset (quote
// exact) or before it (refused, retried), never overpaid. An explicit `now`
// (tests, scripts) is taken as given — no margin, no sysvar read override.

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
import { appendHookAccounts } from "@/lib/marketing/client/hookAccounts";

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
   *  the same batch as the row), falling back to the local clock only when
   *  that read fails, with the last BOUNDARY_MARGIN_SECS of a live window
   *  quoted as lapsed — see the header. Pass it explicitly to pin the quote
   *  to a moment (tests, scripts); an explicit value gets no margin. */
  now?: bigint;
}

/** The §7.3 quote plus what the prepay instruction and the caller need. */
export interface PaperHandsTaxQuote extends PaperHandsQuote {
  /** allocation.founder — where the tax goes. Null when the quote does not
   *  apply because there is no Allocation. Never the quoting wallet: the
   *  founder cannot claim, so it never has a row and never gets a quote that
   *  applies. */
  founder: PublicKey | null;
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
  now: 0n,
};

interface QuoteInputs {
  founder: PublicKey;
  taxEnd: bigint;
  row: PaperHandsWindow | null;
  now: bigint;
}

/** The one batched read behind every quote here: Allocation, the wallet's
 *  row, and the Clock sysvar. Null when the mint has no Allocation. */
async function readQuoteInputs(a: {
  connection: Connection;
  mint: PublicKey;
  wallet: PublicKey;
  now?: bigint;
}): Promise<QuoteInputs | null> {
  const [allocInfo, rowInfo, clockInfo] = await a.connection.getMultipleAccountsInfo(
    [allocationPda(a.mint), paperHandsRowPda(a.mint, a.wallet), SYSVAR_CLOCK_PUBKEY],
    "confirmed"
  );
  if (!allocInfo) return null;
  const allocation = decodeAllocation(allocInfo.data);
  if (!allocation) {
    // An account at the Allocation address that does not decode is a layout
    // drift, not "no allocation" — refusing to quote would let a sell go
    // out unpaid and fail on chain, but pretending it is unmeasured is the
    // same outcome with a lie attached. Name it.
    throw new Error(`Allocation for ${a.mint.toBase58()} has an unexpected layout.`);
  }
  const decodedRow = rowInfo ? decodePaperHandsRow(rowInfo.data) : null;
  if (rowInfo && !decodedRow) {
    throw new Error(`Paper-hands row for ${a.wallet.toBase58()} has an unexpected layout.`);
  }
  const row: PaperHandsWindow | null = decodedRow
    ? {
        claimed: decodedRow.claimed,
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
    // had already lapsed (header). Only the 24 h boundary gets this: tax_end
    // fails closed on chain in both directions (NothingDue past it,
    // PaperHandsTaxDue before it), so there is nothing to bias there.
    const untilReset = row.lastOutflowAt + WINDOW - now;
    if (untilReset > 0n && untilReset <= BOUNDARY_MARGIN_SECS) now = row.lastOutflowAt + WINDOW;
  }
  return { founder: new PublicKey(allocation.founder), taxEnd: allocation.taxEnd, row, now };
}

/**
 * Read the Allocation and the wallet's row and quote the tax the hook would
 * demand for `amount` leaving now. `applies: false` when the mint has no
 * allocation, the wallet has no row (never claimed — the founder always
 * lands here), or the tax period is over; otherwise the §2.1 arithmetic with
 * `excess` the part of this outflow the current allowance does not cover and
 * `tax = ceil(excess × 33%)`.
 */
export async function quotePaperHandsTax(a: QuotePaperHandsTaxArgs): Promise<PaperHandsTaxQuote> {
  if (!isMarketingProgramConfigured() || !isPaperhandsProgramConfigured()) return NO_QUOTE;
  const inputs = await readQuoteInputs(a);
  if (!inputs) return NO_QUOTE;
  const { founder, taxEnd, row, now } = inputs;
  const q = quoteFromWindow({ row, taxEnd, amount: a.amount, now });
  return { ...q, founder, now };
}

/**
 * The most a wallet can move out in one transaction when the prepaid tax
 * leaves the SAME token account as the outflow: the largest `n` with
 * `n + tax(n) ≤ balance`, where `tax(n)` is what `pay_paper_hands_tax` would
 * move for the excess `n` creates above the quoted window. `balance` when
 * nothing is measured (no quote, no row, period over). The total is
 * monotone in `n`, so a binary search is exact.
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
  connection: Connection;
  mint: PublicKey;
  /** The claimant paying — signs, and must hold a Claim for this allocation. */
  payer: PublicKey;
  /** allocation.founder, from the quote. Never from user input. */
  founder: PublicKey;
  /** The excess being covered (NOT the tax): the program computes the tax. */
  excess: bigint;
  /** The account the tax leaves. Defaults to the payer's Token-2022 ATA,
   *  which is also where `sell` moves from, so one allowance covers both. */
  payerToken?: PublicKey;
  /** Every marketing mint is Token-2022 (init_allocation refuses any other
   *  program); the parameter exists so a caller that already read the mint
   *  owner passes it instead of this file assuming. */
  tokenProgram?: PublicKey;
}

/**
 * `pay_paper_hands_tax(excess)` with the hook's accounts for the tax transfer
 * appended: source = payer_token, destination = the founder's ATA, owner =
 * payer — the payer's own row is what the grant just credited, and the tax
 * transfer is the first outflow to consume it. A founder never reaches this:
 * it holds no Claim, so the program answers NotAClaimant before any transfer.
 */
export async function buildPayPaperHandsTaxInstruction(
  a: BuildPayPaperHandsTaxArgs
): Promise<TransactionInstruction> {
  const tokenProgram = a.tokenProgram ?? TOKEN_2022_PROGRAM_ID;
  const payerToken = a.payerToken ?? getAssociatedTokenAddressSync(a.mint, a.payer, true, tokenProgram);
  const founderToken = getAssociatedTokenAddressSync(a.mint, a.founder, true, tokenProgram);
  const ix = ixPayPaperHandsTax({
    mint: a.mint,
    payer: a.payer,
    payerToken,
    founder: a.founder,
    tokenProgram,
    excess: a.excess,
  });
  return appendHookAccounts(a.connection, ix, a.mint, payerToken, founderToken, a.payer);
}
