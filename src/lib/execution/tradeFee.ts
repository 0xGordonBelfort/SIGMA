import "server-only";

// Where Sigma's fee on a trade goes, and what the order says about it afterwards.
//
// The transfer itself is feeLeg.ts. This is what has to be known before one can be
// asked for: which wallet takes the fee, and whether it can. It is looked up while the
// price is, so a trade waits for nothing, and it never throws: a question that goes
// unanswered costs the transfer and not the trade.
//
// ── A QUARTER OF IT BELONGS TO WHOEVER BROUGHT THE TRADER IN ──
// (fees.ts, REFERRER_SHARE_PCT.) It is written on the order next to the fee and is
// theirs once the order is filled; they claim it with their other referral rewards
// (referralTrades.ts). It is a share of what has reached the treasury. A fee that was
// only written down is still in the trader's own wallet, and paying a quarter of it
// out would be paying with money that never came in.

import { PublicKey, type Connection } from "@solana/web3.js";
import {
  collectedFee,
  everyWatcherKnows,
  feeLegRecord,
  takesUsdc,
  usdcAccountOf,
  type FeeLegBookedReason,
  type FeeLegRecord,
  type FeeLegRequest,
  type FeeOutcome,
} from "@/lib/execution/feeLeg";
import { referralShare } from "@/lib/launchpad/fees";
import { prisma } from "@/lib/prisma";
import { hasReferralProgramAccess } from "@/lib/referral";
import type { ReferralShareNote } from "@/lib/referralTrades";
import { resolveUserIdByAddress } from "@/lib/wallets/resolve";

/** Who brought this person to Sigma, by the one record that counts (Affiliate,
 *  written once). Null: nobody did. */
export async function referrerOf(userId: string): Promise<string | null> {
  const row = await prisma.affiliate.findUnique({
    where: { referredId: userId },
    select: { referrerId: true },
  });
  return row && row.referrerId !== userId && (await hasReferralProgramAccess(row.referrerId))
    ? row.referrerId
    : null;
}

/* ───────────────────────────── the treasury ───────────────────────────── */

/**
 * RAIL_FEE_TREASURY_SOLANA: the Solana WALLET whose USDC account receives the fee. A
 * public key, read on the server only. Unset: nothing is collected, and the fee is
 * written down.
 *
 * ── A NAME OF ITS OWN, ON PURPOSE ──
 * None of the other treasuries may stand in for it. Payments to
 * SOLANA_TREASURY_ADDRESS are believed because its USDC rises in a transaction the
 * payer signed: a trade's fee would pass for the price of a subscription. And it may
 * not be a wallet linked to somebody's Sigma account, where every fee would be
 * credited to them as a deposit.
 *
 * ── BEFORE IT IS SET, ONCE ──
 * Base58 carries no checksum, so nothing here can tell a mistyped key from the one
 * that was meant. Send a little mainnet USDC to exactly the string that will be set
 * (which also opens its account; nothing here ever opens one) and move it out again
 * with that wallet's own key.
 */
function namedTreasury():
  | { wallet: PublicKey }
  | { problem: "unset" | "treasury_invalid" | "treasury_forbidden" } {
  const raw = process.env.RAIL_FEE_TREASURY_SOLANA?.trim();
  if (!raw) return { problem: "unset" };
  let wallet: PublicKey;
  try {
    wallet = new PublicKey(raw);
  } catch {
    return { problem: "treasury_invalid" };
  }
  const taken = [
    process.env.SOLANA_TREASURY_ADDRESS,
    process.env.NEXT_PUBLIC_PLATFORM_TREASURY,
    process.env.NEXT_PUBLIC_DIAMONDS_TREASURY,
  ];
  return taken.some((other) => other?.trim() === wallet.toBase58())
    ? { problem: "treasury_forbidden" }
    : { wallet };
}

/** The wallet that takes the fee, or why none can. No wallet and no problem: no
 *  treasury is named, and nothing is collected anywhere. */
export type FeeTo = { treasury: PublicKey } | { treasury: null; problem: FeeLegBookedReason | null };

/** Everybody's orders are closed by whichever of these runs, if one does. */
const MONEY_WATCHERS = ["sigma-intent-watcher", "usdc-deposit-watcher"];

/** Look it up. Never throws. */
export async function whereTheFeeGoes(connection: Connection): Promise<FeeTo> {
  const named = namedTreasury();
  if ("problem" in named) {
    if (named.problem === "unset") return { treasury: null, problem: null };
    return no(named.problem, `RAIL_FEE_TREASURY_SOLANA is not used: ${named.problem}`);
  }
  const { wallet } = named;
  try {
    const [whose, old, account] = await Promise.all([
      somebodys(wallet.toBase58()),
      oldWatcher(),
      connection.getAccountInfo(usdcAccountOf(wallet), "confirmed"),
    ]);
    if (whose) return no("treasury_forbidden", "RAIL_FEE_TREASURY_SOLANA is a wallet linked to a Sigma account");
    if (old) return no("watcher_not_ready", "a money watcher of an older version is running");
    if (!takesUsdc(account, wallet)) {
      return no("treasury_account_missing", "the fee treasury has no USDC account that can take a fee");
    }
    return { treasury: wallet };
  } catch (e) {
    return no("checks_unavailable", "could not look up where the fee goes:", e);
  }
}

function no(problem: FeeLegBookedReason, ...said: unknown[]): FeeTo {
  console.error("[fee]", ...said);
  return { treasury: null, problem };
}

/** Is it somebody's own wallet? Every fee would be credited to them as a deposit. */
const somebodys = remember(5 * 60_000, async (address: string) =>
  (await resolveUserIdByAddress("solana", address)) !== null
);

/** Is a watcher at work that would take the fee on a sale a second time? */
const oldWatcher = remember(30_000, async () => {
  const leases = await prisma.watcherLease.findMany({
    where: { name: { in: MONEY_WATCHERS }, expiresAt: { gt: new Date() } },
    select: { holder: true },
  });
  return !everyWatcherKnows(leases.map((l) => l.holder));
});

/** The answer to the same question, for a while. A failure is asked again. */
function remember<A extends string[]>(ms: number, ask: (...a: A) => Promise<boolean>) {
  let last: { asked: string; until: number; answer: boolean } | null = null;
  return async (...a: A): Promise<boolean> => {
    const asked = a.join();
    if (last?.asked === asked && last.until > Date.now()) return last.answer;
    const answer = await ask(...a);
    last = { asked, until: Date.now() + ms, answer };
    return answer;
  };
}

/* ───────────────────── asking for it, and noting it ─────────────────────── */

/** What the rail is asked to put into the transaction. Undefined: nothing. */
export function feeToCarry(to: FeeTo, feeMicroUsd: bigint): FeeLegRequest | undefined {
  // USDC on Solana has a dollar's own six decimals.
  return to.treasury && feeMicroUsd > 0n ? { raw: feeMicroUsd, treasury: to.treasury } : undefined;
}

/** What the order keeps about its fee, to be spread into its `quote`. */
export function feeNotes(args: {
  to: FeeTo;
  /** What this order is charged. */
  feeMicroUsd: bigint;
  /** The part of its fee that an earlier order has paid already (feeCreditOf). */
  letOff?: bigint;
  /** What the rail made of the request. */
  outcome: FeeOutcome | null | undefined;
  referrerId: string | null;
}): { feeLeg?: FeeLegRecord; feeCredit?: string; referral?: ReferralShareNote } {
  const { to, feeMicroUsd, letOff = 0n, outcome, referrerId } = args;
  const became: FeeOutcome | null =
    feeMicroUsd <= 0n
      ? null
      : to.treasury
        ? outcome ?? { booked: "bytes_not_ours" }
        : to.problem
          ? { booked: to.problem }
          : null;
  const reached = letOff + (became && "carried" in became ? feeMicroUsd : 0n);
  const share = referralShare(reached);
  return {
    ...(became ? { feeLeg: feeLegRecord(became, feeMicroUsd) } : {}),
    ...(letOff > 0n ? { feeCredit: letOff.toString() } : {}),
    ...(referrerId && share > 0n
      ? { referral: { v: 1, userId: referrerId, microUsd: share.toString(), state: "owed" } }
      : {}),
  };
}

/* ─────────────────── a fee whose order was given back ───────────────────── */

/** Orders that never took anything, or whose dollars came back. */
const UNDONE = new Set(["EXPIRED", "FAILED", "REFUNDED"]);

/**
 * What this person has paid in fees on orders that were then given back, and has not
 * had back yet. It comes off the fee of their next purchase.
 *
 * ── WHY IT CAN HAPPEN AT ALL ──
 * A purchase on another network is two steps, and the fee leaves with the first.
 * Nobody may be charged for a trade that did not happen, and the fee itself is out of
 * our hands by then. So the next one costs that much less.
 *
 * Counted from the orders themselves, every time: each fee that left with an order
 * given back, less what later orders were let off (`quote.feeCredit`). An order that
 * was let off something and then came to nothing gives that back by itself.
 */
export async function feeCreditOf(userId: string): Promise<bigint> {
  const returned = await prisma.crossChainIntent.findMany({
    where: { userId, state: "REFUNDED" },
    orderBy: { createdAt: "asc" },
    select: { createdAt: true, quote: true, feeMicroUsd: true },
  });
  const first = returned.find((o) => collectedFee(o) > 0n);
  if (!first) return 0n;
  const owed = returned.reduce((sum, o) => sum + collectedFee(o), 0n);
  const since = await prisma.crossChainIntent.findMany({
    where: { userId, createdAt: { gt: first.createdAt } },
    select: { state: true, quote: true },
  });
  return since.reduce((left, o) => (UNDONE.has(o.state) ? left : left - letOffIn(o.quote)), owed);
}

function letOffIn(quote: unknown): bigint {
  const n = (quote as { feeCredit?: unknown } | null)?.feeCredit;
  return typeof n === "string" && /^[0-9]{1,20}$/.test(n) ? BigInt(n) : 0n;
}
