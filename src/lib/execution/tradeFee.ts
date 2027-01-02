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

import { Prisma } from "@prisma/client";
import { PublicKey, type Connection } from "@solana/web3.js";
import { OPEN_STATES } from "@/lib/execution/advanceIntent";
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
import { stillSigningUp } from "@/lib/referralCore";
import type { ReferralShareNote } from "@/lib/referralTrades";
import { resolveUserIdByAddress } from "@/lib/wallets/resolve";

export interface Invitation {
  /** They signed up with somebody's code: 10% less to pay off Solana, for good. */
  referred: boolean;
  /** Who that was, and gets the share. Null: nobody, or they have left Sigma. */
  referrerId: string | null;
}

/**
 * Who brought this person to Sigma. Only signing up can say so, where
 * `referredByCode` is written and never again (api/me/bootstrap).
 *
 * The Affiliate row alone is not enough. A subscription paid with somebody's code
 * makes the same row (purchaseReferral.ts) at any time: an old account could name a
 * second one of its own there, and have a quarter of its fees back from then on. So the
 * row counts only where it is as old as the sign-up, whatever the code led to since.
 */
export async function invitationOf(userId: string): Promise<Invitation> {
  const trader = await prisma.user.findUnique({
    where: { id: userId },
    select: { createdAt: true, referredByCode: true, asReferred: { select: { referrerId: true, createdAt: true } } },
  });
  if (!trader?.referredByCode) return { referred: false, referrerId: null };
  const brought = trader.asReferred;
  const atSignUp = brought && stillSigningUp({ createdAt: trader.createdAt, finished: false }, brought.createdAt.getTime());
  const friend = atSignUp ? brought.referrerId : null;
  const earns = friend && friend !== userId && (await hasReferralProgramAccess(friend));
  return { referred: true, referrerId: earns ? friend : null };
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

/** How long a trade waits for it, beyond its price. */
const LOOK_MS = 1_500;

/** Look it up. Never throws. */
export async function whereTheFeeGoes(connection: Connection): Promise<FeeTo> {
  const named = namedTreasury();
  if ("problem" in named) {
    if (named.problem === "unset") return { treasury: null, problem: null };
    return no(named.problem, `RAIL_FEE_TREASURY_SOLANA is not used: ${named.problem}`);
  }
  const { wallet } = named;
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const [whose, old, open] = await Promise.race([
      Promise.all([somebodys(wallet.toBase58()), oldWatcher(""), canTake(wallet.toBase58(), connection)]),
      // What comes later is kept for the next trade.
      new Promise<never>((_, late) => {
        timer = setTimeout(() => late(new Error("no answer in time")), LOOK_MS);
      }),
    ]);
    if (whose) return no("treasury_forbidden", "RAIL_FEE_TREASURY_SOLANA is a wallet linked to a Sigma account");
    if (old) return no("watcher_not_ready", "a money watcher of an older version is running");
    if (!open) return no("treasury_account_missing", "the fee treasury has no USDC account that can take a fee");
    return { treasury: wallet };
  } catch (e) {
    return no("checks_unavailable", "could not look up where the fee goes:", e);
  } finally {
    clearTimeout(timer);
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

/** Has it a USDC account that can take a fee? One that closes in the meantime costs the
 *  next trades their transfer, and not themselves (withFee). */
const canTake = remember(60_000, async (address: string, connection: Connection) => {
  const wallet = new PublicKey(address);
  return takesUsdc(await connection.getAccountInfo(usdcAccountOf(wallet), "confirmed"), wallet);
});

/** Is a watcher at work that would take the fee on a sale a second time? */
const oldWatcher = remember(30_000, async () => {
  const leases = await prisma.watcherLease.findMany({
    where: { name: { in: MONEY_WATCHERS }, expiresAt: { gt: new Date() } },
    select: { holder: true },
  });
  return !everyWatcherKnows(leases.map((l) => l.holder));
});

/** The answer about the same address, for a while. A failure is asked again. */
function remember<A extends unknown[]>(ms: number, ask: (about: string, ...by: A) => Promise<boolean>) {
  let last: { about: string; until: number; answer: boolean } | null = null;
  return async (about: string, ...by: A): Promise<boolean> => {
    if (last?.about === about && last.until > Date.now()) return last.answer;
    const answer = await ask(about, ...by);
    last = { about, until: Date.now() + ms, answer };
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
const UNDONE = ["EXPIRED", "FAILED", "REFUNDED"];

/**
 * What this person has paid in fees on orders that were then given back, and has not
 * had back yet. It comes off the fee of their next purchase.
 *
 * ── WHY IT CAN HAPPEN AT ALL ──
 * A purchase on another network is two steps, and the fee leaves with the first.
 * Nobody may be charged for a trade that did not happen, and the fee itself is out of
 * our hands by then. So the next one costs that much less.
 *
 * Counted from the orders themselves, every time (creditLeft). Whether one was given
 * back, or was let off something and then never sent, is known only once somebody has
 * looked, so with such an order still open `bringUpToDate` is asked to look first.
 */
export async function feeCreditOf(userId: string, bringUpToDate?: () => Promise<void>): Promise<bigint> {
  const orders = await prisma.crossChainIntent.findMany({
    where: { userId, state: { in: ["REFUNDED", "SIGNING", ...OPEN_STATES] } },
    select: { state: true, quote: true, feeMicroUsd: true, sellCaip2: true, buyCaip2: true },
  });
  const undecided = orders.some(
    (o) => o.state !== "REFUNDED" && (letOffIn(o.quote) > 0n || (o.buyCaip2 !== o.sellCaip2 && collectedFee(o) > 0n))
  );
  if (undecided) await bringUpToDate?.();
  else if (!orders.some((o) => o.state === "REFUNDED" && collectedFee(o) > 0n)) return 0n;
  const left = await creditLeft(userId, prisma);
  return left > 0n ? left : 0n;
}

/** Each fee that left with an order given back, less what later orders were let off
 *  (`quote.feeCredit`). One that was let off something and then came to nothing gives
 *  that back by itself. Below zero: two orders were let off the same fee. */
async function creditLeft(userId: string, db: Prisma.TransactionClient): Promise<bigint> {
  const returned = await db.crossChainIntent.findMany({
    where: { userId, state: "REFUNDED" },
    orderBy: { createdAt: "asc" },
    select: { createdAt: true, quote: true, feeMicroUsd: true },
  });
  const first = returned.find((o) => collectedFee(o) > 0n);
  if (!first) return 0n;
  const owed = returned.reduce((sum, o) => sum + collectedFee(o), 0n);
  // Not with their whole quotes: those are kilobytes each, and there may be thousands.
  const [since] = await db.$queryRaw<{ off: bigint | null }[]>(Prisma.sql`
    SELECT SUM(("quote"->>'feeCredit')::bigint)::bigint AS "off" FROM "CrossChainIntent"
     WHERE "userId" = ${userId} AND "createdAt" > ${first.createdAt} AND "quote"->>'feeCredit' IS NOT NULL
       AND "state"::text NOT IN (${Prisma.join(UNDONE)})`);
  return owed - BigInt(since?.off ?? 0);
}

/**
 * Two purchases at the same moment can both be let off the same fee. Asked about each
 * once it is written down, one after the other, so that one of them goes on. True: it
 * is not this one, which is closed.
 */
export async function closeIfLetOffTwice(order: { id: string; userId: string }): Promise<boolean> {
  return prisma.$transaction(
    async (tx) => {
      // For the length of this transaction; the pooler hands out a connection for no longer.
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`fee-credit:${order.userId}`}))`;
      if ((await creditLeft(order.userId, tx)) >= 0n) return false;
      await tx.crossChainIntent.updateMany({
        where: { id: order.id, state: "SIGNING" },
        data: { state: "FAILED", failureCode: "FEE_CREDIT_USED", terminalAt: new Date() },
      });
      return true;
    },
    { maxWait: 10_000, timeout: 15_000 }
  );
}

/** What is in the treasury and not Sigma's, over everybody: each friend's share, paid out
 *  or not (from a wallet of its own), and the fees still to come off a next purchase. */
export async function feesPromised(): Promise<bigint> {
  const [row] = await prisma.$queryRaw<{ micro: bigint | null }[]>(Prisma.sql`
    SELECT SUM(
             CASE WHEN "state" IN ('FILLED', 'PARTIAL') THEN COALESCE(("quote"->'referral'->>'microUsd')::bigint, 0) ELSE 0 END
           + CASE WHEN "state" = 'REFUNDED' AND "quote"->'feeLeg'->>'status' = 'embedded' THEN "feeMicroUsd" ELSE 0 END
           - CASE WHEN "state"::text NOT IN (${Prisma.join(UNDONE)}) THEN COALESCE(("quote"->>'feeCredit')::bigint, 0) ELSE 0 END
           )::bigint AS "micro"
      FROM "CrossChainIntent"`);
  return BigInt(row?.micro ?? 0);
}

function letOffIn(quote: unknown): bigint {
  const n = (quote as { feeCredit?: unknown } | null)?.feeCredit;
  return typeof n === "string" && /^[0-9]{1,20}$/.test(n) ? BigInt(n) : 0n;
}
