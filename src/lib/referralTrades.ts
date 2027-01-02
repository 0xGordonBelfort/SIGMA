import "server-only";

// What people have earned on the trades of those they brought in: a quarter of
// Sigma's fee on every coin and stock that did not launch here (fees.ts,
// REFERRER_SHARE_PCT).
//
// ── ONE SET OF REWARDS, AND ONE CLAIM ──
// Each share is kept on the order it comes from (CrossChainIntent.quote.referral,
// written by tradeFee.ts) and is theirs once that order is filled. From there it goes
// the way of a payout for a subscription (AffiliatePayout): owed, processing while a
// claim is under way, paid. It is counted with those on every screen, and the claim
// that pays them, POST /api/affiliates/claim, pays both in its one transfer.
//
// The state is changed in place, by one statement that names the state it expects, so
// two claims at once can never both take an order. One that is under way also says
// which transfer pays it (referralClaim.ts).
//
// ── REAL DOLLARS ──
// These orders are paid with real USDC whatever network Sigma's own programs run on,
// and the claim sends the USDC of that network. Until the two are the same the shares
// add up and are not offered for a claim: it would pay them in test money.

import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { IS_MAINNET } from "@/lib/solanaConfig";

/** A referrer's share, as the order has it. */
export type ReferralShareNote = {
  v: 1;
  /** Whose it is. */
  userId: string;
  /** Micro-dollars, as digits. */
  microUsd: string;
  state: "owed" | "processing" | "paid";
  /** The transfer that pays it, or paid it. */
  tx?: string;
  /** While that is under way: the last block it can be in. */
  till?: number;
  /** When it was paid. */
  at?: string;
};

/** The transfer that pays out a claim. */
export interface Claim {
  /** Its signature, known before it is sent. */
  tx: string;
  /** The last block it can be in. */
  till: number;
}

const NOTE = Prisma.sql`("quote"->'referral')`;
const MICRO = Prisma.sql`(${NOTE}->>'microUsd')::bigint`;
/** The orders that earned this person something. PARTIAL: what was bought arrived as
 *  something else, and the fee on it stands.
 *  It reads every filled order there is. With very many of them it wants
 *    CREATE INDEX ON "CrossChainIntent" ((("quote"->'referral')->>'userId')); */
const earnedBy = (userId: string) =>
  Prisma.sql`"state" IN ('FILLED', 'PARTIAL') AND ${NOTE}->>'userId' = ${userId}`;
/** What an owed share is among the payouts: waiting for a claim, or (see the header)
 *  earned and not offered yet. */
const OWED = IS_MAINNET ? "pending" : "held";

/** All of a person's referral money, a row for each payout: 'plans' for a
 *  subscription, 'trades' for a trade. To be read FROM. */
export const referralRows = (userId: string): Prisma.Sql => Prisma.sql`(
  SELECT 'plans' AS "kind", "status", "createdAt", "paidAt", split_part("externalId", '@', 1) AS "tx",
         "amountUsdCents"::numeric AS "cents"
    FROM "AffiliatePayout" WHERE "payeeId" = ${userId}
  UNION ALL
  SELECT 'trades', CASE ${NOTE}->>'state' WHEN 'owed' THEN ${OWED} ELSE ${NOTE}->>'state' END,
         COALESCE("terminalAt", "createdAt"), (${NOTE}->>'at')::timestamp, ${NOTE}->>'tx',
         ${MICRO}::numeric / 10000
    FROM "CrossChainIntent" WHERE ${earnedBy(userId)}
) r`;

/** In whole cents, over both kinds: what a claim would take now, what one has under
 *  way, and what has been paid. */
export async function referralMoney(userId: string): Promise<{ pending: number; processing: number; paid: number }> {
  const rows = await prisma.$queryRaw<{ status: string; cents: number }[]>(
    Prisma.sql`SELECT "status", FLOOR(SUM("cents"))::float8 AS "cents" FROM ${referralRows(userId)} GROUP BY 1`
  );
  const of = (status: string) => rows.find((r) => r.status === status)?.cents ?? 0;
  return { pending: of("pending"), processing: of("processing"), paid: of("paid") };
}

/** Everything their people's trades have earned them, claimed or not, in dollars. */
export async function tradeEarningsUsd(userId: string): Promise<number> {
  const [row] = await prisma.$queryRaw<{ usd: number | null }[]>(
    Prisma.sql`SELECT (SUM("cents") / 100)::float8 AS "usd" FROM ${referralRows(userId)} WHERE "kind" = 'trades'`
  );
  return row?.usd ?? 0;
}

/** What a claim can take now: each order with a share that is owed, and the share. */
export async function owedShares(userId: string): Promise<{ id: string; microUsd: bigint }[]> {
  if (!IS_MAINNET) return [];
  const owed = await prisma.$queryRaw<{ id: string; micro: bigint }[]>(Prisma.sql`
    SELECT "id", ${MICRO} AS "micro" FROM "CrossChainIntent" WHERE ${earnedBy(userId)} AND ${NOTE}->>'state' = 'owed'`);
  return owed.map((o) => ({ id: o.id, microUsd: BigInt(o.micro) }));
}

/** Take these into a claim, and write its transfer on each. How many were still owed:
 *  fewer than there are ids means that somebody else has the rest. Inside the claim's
 *  own transaction, which is then given up. */
export async function takeShares(db: Prisma.TransactionClient, ids: readonly string[], claim: Claim): Promise<number> {
  if (ids.length === 0) return 0;
  return db.$executeRaw(Prisma.sql`
    UPDATE "CrossChainIntent" SET "quote" = jsonb_set("quote", '{referral}', ${NOTE} || ${JSON.stringify({ state: "processing", ...claim })}::jsonb)
     WHERE "id" = ANY(${[...ids]}::text[]) AND ${NOTE}->>'state' = 'owed'`);
}

/** What became of the claim that took them: paid by that transfer, or owed again. */
export async function settleShares(db: Prisma.TransactionClient, userId: string, tx: string, paid: boolean): Promise<void> {
  if (!IS_MAINNET) return;
  const now = paid ? { state: "paid", at: new Date().toISOString() } : { state: "owed" };
  const over = paid ? ["till"] : ["tx", "till"];
  await db.$executeRaw(Prisma.sql`
    UPDATE "CrossChainIntent" SET "quote" = jsonb_set("quote", '{referral}', (${NOTE} - ${over}::text[]) || ${JSON.stringify(now)}::jsonb)
     WHERE ${NOTE}->>'userId' = ${userId} AND ${NOTE}->>'tx' = ${tx} AND ${NOTE}->>'state' = 'processing'`);
}

/** The claims that still have shares under way, this person's or everybody's. */
export async function openShareClaims(userId?: string): Promise<(Claim & { userId: string })[]> {
  if (!IS_MAINNET) return [];
  return prisma.$queryRaw<(Claim & { userId: string })[]>(Prisma.sql`
    SELECT DISTINCT ${NOTE}->>'userId' AS "userId", ${NOTE}->>'tx' AS "tx", (${NOTE}->>'till')::float8 AS "till"
      FROM "CrossChainIntent"
     WHERE ${NOTE}->>'state' = 'processing' AND ${userId ? Prisma.sql`${NOTE}->>'userId' = ${userId}` : Prisma.sql`TRUE`}`);
}
