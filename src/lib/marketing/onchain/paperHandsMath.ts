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
// same name in programs/sigma-paperhands (window_expired, free_amount,
// needed_excess, tax_for_excess, apply_outflow). Rounding is the contract:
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

/** The end of the measured period: launch_at + TAX_PERIOD_SECONDS. The hook
 *  reads it from the Allocation (`tax_end`); this exists for callers that
 *  only have `launch_at`. */
export function taxEndFor(launchAt: bigint): bigint {
  return launchAt + PERIOD;
}

/** `now >= tax_end` — the period is over, inclusive at the boundary. */
export function taxPeriodOver(taxEnd: bigint, now: bigint): boolean {
  return now >= taxEnd;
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

/**
 * `grant_excess(excess, tax)`: the marketing program's CPI before it moves
 * the tax. Opens (or resets) the window so the tax transfer that follows
 * lands inside it, then adds `excess + tax` to the allowance — the tax
 * transfer is itself an outflow the hook measures, which is why the grant
 * covers both.
 */
export function grantExcess(row: PaperHandsWindow, excess: bigint, tax: bigint, now: bigint): PaperHandsWindow {
  if (excess <= 0n) throw new Error("grantExcess: excess must be > 0 (InvalidAmount)");
  const w = windowExpired(row.lastOutflowAt, now)
    ? { ...row, windowOutflow: 0n, prepaidExcess: 0n, lastOutflowAt: now }
    : { ...row };
  return { ...w, prepaidExcess: w.prepaidExcess + excess + tax };
}

export interface PaperHandsQuoteInput {
  /** The wallet's row, or null when it has none (never claimed → never measured). */
  row: PaperHandsWindow | null;
  /** Allocation.tax_end. */
  taxEnd: bigint;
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
    taxEnd: a.taxEnd,
  };
  if (!a.row || taxPeriodOver(a.taxEnd, a.now)) return none;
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
    taxEnd: a.taxEnd,
  };
}
