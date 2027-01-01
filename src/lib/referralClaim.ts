import "server-only";

// A claim on referral rewards, as the two tables have it: a payout for each
// subscription (AffiliatePayout), a share on each trade (referralTrades.ts). The claim
// itself is POST /api/affiliates/claim.
//
// ── EVERY REWARD UNDER WAY NAMES THE TRANSFER THAT PAYS IT ──
// The transfer is signed first, which fixes its signature and the last block it can be
// in. Then its rewards are taken, in one database transaction that writes both on each
// of them. Only then is it sent. So wherever a claim breaks off, the rewards it took can
// be put right from what the chain shows: paid, or, once the chain can no longer take
// that transfer, owed again. Never because an answer was late.
//
// The next claim does that first, and the hourly job does it for everybody
// (subscriptions/cron/renewals).

import { prisma } from "@/lib/prisma";
import { openShareClaims, owedShares, settleShares, takeShares, type Claim } from "@/lib/referralTrades";
import { askLater } from "@/lib/solana/askLater";

/** A cent in USDC's raw units, which are micro-dollars. */
export const RAW_PER_CENT = 10_000n;

/** A connection is waited for longer than Prisma's two seconds: with every one taken a
 *  claim would otherwise stop before its rewards are written down. */
const TRANSACTION = { maxWait: 10_000, timeout: 15_000 };

/** What one claim would pay. */
export interface Owed {
  plans: string[];
  trades: string[];
  microUsd: bigint;
}

export async function owedRewards(userId: string): Promise<Owed> {
  const plans = await prisma.affiliatePayout.findMany({
    where: { payeeId: userId, status: "pending" },
    select: { id: true, amountUsdCents: true },
  });
  const trades = await owedShares(userId);
  const cents = plans.reduce((sum, p) => sum + p.amountUsdCents, 0);
  return {
    plans: plans.map((p) => p.id),
    trades: trades.map((t) => t.id),
    microUsd: trades.reduce((sum, t) => sum + t.microUsd, BigInt(cents) * RAW_PER_CENT),
  };
}

/** A payout under way has its transfer where a paid one has its receipt. */
const written = ({ tx, till }: Claim) => `${tx}@${till}`;
function read(externalId: string | null): Claim | null {
  const [tx, till] = (externalId ?? "").split("@");
  return tx && Number(till) > 0 ? { tx, till: Number(till) } : null;
}

class Gone extends Error {}

/** Take exactly these into a claim, each with its transfer on it. False: some are in
 *  another claim by now, and none was taken. */
export async function takeRewards(userId: string, owed: Owed, claim: Claim): Promise<boolean> {
  try {
    await prisma.$transaction(async (tx) => {
      const plans = await tx.affiliatePayout.updateMany({
        where: { id: { in: owed.plans }, payeeId: userId, status: "pending" },
        data: { status: "processing", externalId: written(claim) },
      });
      const trades = await takeShares(tx, owed.trades, claim);
      if (plans.count !== owed.plans.length || trades !== owed.trades.length) throw new Gone();
    }, TRANSACTION);
    return true;
  } catch (e) {
    if (e instanceof Gone) return false;
    throw e;
  }
}

/** The end of a claim: paid by its transfer, or owed again. */
export async function settleRewards(userId: string, claim: Claim, paid: boolean): Promise<void> {
  await prisma.$transaction(async (tx) => {
    await tx.affiliatePayout.updateMany({
      where: { payeeId: userId, status: "processing", externalId: written(claim) },
      data: paid ? { status: "paid", paidAt: new Date(), externalId: claim.tx } : { status: "pending", externalId: null },
    });
    await settleShares(tx, userId, claim.tx, paid);
  }, TRANSACTION);
}

type Chain = Parameters<typeof askLater>[0];

/** Was it paid? Null: it still can be. Throws where the chain can't tell now. */
async function wasPaid(chain: Chain, { tx, till }: Claim): Promise<boolean | null> {
  const told = await askLater(chain, tx, till);
  return told && told.landed && !told.err;
}

/** Payouts that an older version of the claim left under way with no transfer on them.
 *  Whether they were paid stands only in the payouts wallet's own list, for somebody to
 *  read. */
export const unnamedClaims = (): Promise<number> =>
  prisma.affiliatePayout.count({ where: { status: "processing", externalId: null } });

/** Ends every claim that was left under way and can be told, this person's or
 *  everybody's. How many are left. */
export async function closeOpenClaims(chain: Chain, userId?: string): Promise<number> {
  const plans = await prisma.affiliatePayout.findMany({
    where: { status: "processing", externalId: { contains: "@" }, ...(userId ? { payeeId: userId } : {}) },
    distinct: ["payeeId", "externalId"],
    select: { payeeId: true, externalId: true },
  });
  const open = new Map<string, { userId: string; claim: Claim }>();
  for (const p of plans) {
    const claim = read(p.externalId);
    if (claim) open.set(claim.tx, { userId: p.payeeId, claim });
  }
  for (const { userId: whose, ...claim } of await openShareClaims(userId)) open.set(claim.tx, { userId: whose, claim });

  let left = 0;
  for (const { userId: whose, claim } of open.values()) {
    try {
      const paid = await wasPaid(chain, claim);
      if (paid === null) left++;
      else await settleRewards(whose, claim, paid);
    } catch (e) {
      // Neither the chain nor the database has to answer now: it is asked again.
      console.warn(`[referral claim] ${claim.tx} stays open: ${e instanceof Error ? e.message : e}`);
      left++;
    }
  }
  return left;
}
