// The paper-hands hook's arithmetic, mirrored in TypeScript — spec §2.1.
//
// ISOMORPHIC and dependency-free (bigint only). Two callers:
//   • the sell path (src/lib/marketing/client/paperHands.ts) reads the wallet's
//     PaperHandsRow and the Allocation, hands them here, and prepends
//     `pay_paper_hands_tax(excess)` when the quote says the hook would refuse
//     the sell with PaperHandsTaxDue;
//   • scripts/verify-marketing.ts runs the spec's worked vector through
//     `applyOutflow` / `grantExcess` and asserts the numbers the Rust unit
//     tests pin, so the two sides cannot drift without a gate failing.
//
// Every function is a straight transcription of the Rust pure function of the
// same name in programs/sigma-gold/src/paperhands.rs — the composite hook,
// ported one-for-one from the retired sigma-paperhands (window_expired,
// free_amount, needed_excess, tax_for_excess, apply_outflow, period_over).
// The one semantic change of the pivot (O11): the 7-day period anchors on the
// WALLET's first claim (`PaperHandsRow.first_claim_at`), not on launch_at.
// Rounding is the contract:
// the free amount FLOORS (the hook never gives a base unit away) and the tax
// CEILS (the founder is never short a base unit) — an off-by-one in either
// direction here would quote a tax the chain still refuses.

import {
  BPS_DENOMINATOR,
  PAPERHANDS_FREE_BPS,
  PAPERHANDS_TAX_BPS,
  PAPERHANDS_WINDOW_SECS,
  TAX_PERIOD_SECS,
} from "@/lib/marketing/constants";

const BPS = BigInt(BPS_DENOMINATOR);
const FREE_BPS = BigInt(PAPERHANDS_FREE_BPS);
const TAX_BPS = BigInt(PAPERHANDS_TAX_BPS);
const WINDOW = BigInt(PAPERHANDS_WINDOW_SECS);
const PERIOD = BigInt(TAX_PERIOD_SECS);

/** The mutable part of a PaperHandsRow the arithmetic reads and writes. */
export interface PaperHandsWindow {
  /** Cumulative allocation claimed — the 20% base. */
  claimed: bigint;
  /** Unix seconds of the wallet's first claim — the period's anchor (O11). */
  firstClaimAt: bigint;
  /** 0 = no window yet. */
  lastOutflowAt: bigint;
  windowOutflow: bigint;
  prepaidExcess: bigint;
}

/** `window_expired`: a window is live for WINDOW_SECONDS after the LAST
 *  outflow (re-anchored by every outflow, the Bagwork A8 reading); a row
 *  that never flowed out has no window. */
export function windowExpired(lastOutflowAt: bigint, now: bigint): boolean {
  return lastOutflowAt === 0n || now - lastOutflowAt >= WINDOW;
}

/** `free_amount`: floor(claimed × FREE_BPS / BPS). */
export function freeAmount(claimed: bigint): bigint {
  return (claimed * FREE_BPS) / BPS;
}

/** `needed_excess`: how much of `windowOutflow + amount` lies above the free
 *  allowance — what `prepaid_excess` must cover for the hook to pass. */
export function neededExcess(windowOutflow: bigint, amount: bigint, free: bigint): bigint {
  const newOut = windowOutflow + amount;
  return newOut > free ? newOut - free : 0n;
}

/** `tax_for_excess`: ceil(excess × TAX_BPS / BPS). 1 → 1, 3 → 1, 100 → 33. */
export function taxForExcess(excess: bigint): bigint {
  if (excess <= 0n) return 0n;
  return (excess * TAX_BPS + (BPS - 1n)) / BPS;
}

/** The end of a WALLET's measured period: first_claim_at + TAX_PERIOD_SECONDS
 *  (O11). The hook computes it from the row (`period_over`); a wallet with no
 *  row has no period. */
export function taxEndFor(firstClaimAt: bigint): bigint {
  return firstClaimAt + PERIOD;
}

/** `now >= first_claim_at + period` — over, inclusive at the boundary. */
export function taxPeriodOver(taxEnd: bigint, now: bigint): boolean {
  return now >= taxEnd;
}

/** `period_over(first_claim_at, now)` as the hook spells it. */
export function periodOver(firstClaimAt: bigint, now: bigint): boolean {
  return taxPeriodOver(taxEndFor(firstClaimAt), now);
}

/** The window as `execute` would see it at `now`: reset when expired,
 *  otherwise as stored. Pure — returns a new object. */
export function effectiveWindow(row: PaperHandsWindow, now: bigint): PaperHandsWindow {
  if (!windowExpired(row.lastOutflowAt, now)) return { ...row };
  return { ...row, windowOutflow: 0n, prepaidExcess: 0n };
}

export type ApplyOutflowResult =
  | { ok: true; row: PaperHandsWindow }
  | { ok: false; error: "PaperHandsTaxDue"; needed: bigint; prepaid: bigint };

/**
 * `apply_outflow(row, amount, now, free)`: what the hook does to a claimant's
 * row for one outflow inside the tax period. Resets an expired window, then
 * refuses when the excess above `free` is not prepaid, else records the
 * outflow and re-anchors the clock. The tax period check (`now >= tax_end`
 * → untouched pass) is the caller's, exactly as it is in the Rust handler.
 */
export function applyOutflow(row: PaperHandsWindow, amount: bigint, now: bigint): ApplyOutflowResult {
  const w = effectiveWindow(row, now);
  const free = freeAmount(w.claimed);
  const needed = neededExcess(w.windowOutflow, amount, free);
  if (needed > w.prepaidExcess) {
    return { ok: false, error: "PaperHandsTaxDue", needed, prepaid: w.prepaidExcess };
  }
  return {
    ok: true,
    row: { ...w, windowOutflow: w.windowOutflow + amount, lastOutflowAt: now },
  };
}

/** The three-way tax (pivot O5), the launchpad's `split_tax` mirrored: the
 *  team's leg `tax × teamBps / 50` and the holders' leg `tax × holdersBps /
 *  50` floor; the dev's is the remainder. The holders' leg is BURNED — no
 *  hook sees it leave — so the MEASURED legs are team + dev. */
export function splitTax(
  tax: bigint,
  split: { teamBps: number; holdersBps: number }
): { team: bigint; holders: bigint; dev: bigint; measured: bigint } {
  const team = (tax * BigInt(split.teamBps)) / 50n;
  const holders = (tax * BigInt(split.holdersBps)) / 50n;
  const dev = tax - team - holders;
  return { team, holders, dev, measured: team + dev };
}

/**
 * `grant_excess(excess, measured)`: the launchpad's CPI into the hook before
 * it moves the tax. Opens (or resets) the window so the tax transfers that
 * follow land inside it, then adds `excess + measured` to the allowance —
 * where `measured` is the part of the tax the hook will SEE leave the payer
 * (team + dev; the holders' leg is burned, which no hook measures). With no
 * split (a legacy allocation) `measured` is the whole tax.
 */
export function grantExcess(row: PaperHandsWindow, excess: bigint, measured: bigint, now: bigint): PaperHandsWindow {
  if (excess <= 0n) throw new Error("grantExcess: excess must be > 0 (BadAmount)");
  const w = windowExpired(row.lastOutflowAt, now)
    ? { ...row, windowOutflow: 0n, prepaidExcess: 0n, lastOutflowAt: now }
    : { ...row };
  return { ...w, prepaidExcess: w.prepaidExcess + excess + measured };
}

export interface PaperHandsQuoteInput {
  /** The wallet's row, or null when it has none (never claimed → never measured). */
  row: PaperHandsWindow | null;
  /** Base units about to leave the wallet. */
  amount: bigint;
  /** Unix seconds. */
  now: bigint;
}

export interface PaperHandsQuote {
  /** False when nothing is measured: no row, or the period is over. */
  applies: boolean;
  /** Base units above the free allowance that the sell needs covered; 0
   *  when the hook would pass as is. */
  excess: bigint;
  /** ceil(excess × 33%) — what `pay_paper_hands_tax(excess)` moves to the founder. */
  tax: bigint;
  free: bigint;
  /** The window's outflow as the hook will see it (post-reset). */
  windowOutflow: bigint;
  prepaid: bigint;
  /** The wallet's period end (first_claim_at + 7 d), or 0 with no row. */
  taxEnd: bigint;
}

/**
 * The sell path's quote (spec §7.3). `excess = max(0, outflow + amount − free
 * − prepaid)`: the part of this outflow the existing allowance does not
 * cover. With the resulting `pay_paper_hands_tax(excess)` prepended, the
 * grant raises the allowance by excess + tax, the tax transfer consumes
 * `tax` of the window, and the sell then passes with `needed == prepaid`
 * exactly — the §2.1 worked check.
 */
export function quotePaperHandsTax(a: PaperHandsQuoteInput): PaperHandsQuote {
  const none: PaperHandsQuote = {
    applies: false,
    excess: 0n,
    tax: 0n,
    free: 0n,
    windowOutflow: 0n,
    prepaid: 0n,
    taxEnd: a.row ? taxEndFor(a.row.firstClaimAt) : 0n,
  };
  if (!a.row || periodOver(a.row.firstClaimAt, a.now)) return none;
  const w = effectiveWindow(a.row, a.now);
  const free = freeAmount(w.claimed);
  const needed = neededExcess(w.windowOutflow, a.amount, free);
  const excess = needed > w.prepaidExcess ? needed - w.prepaidExcess : 0n;
  return {
    applies: true,
    excess,
    tax: taxForExcess(excess),
    free,
    windowOutflow: w.windowOutflow,
    prepaid: w.prepaidExcess,
    taxEnd: taxEndFor(a.row.firstClaimAt),
  };
}
