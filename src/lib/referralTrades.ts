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
// two claims at once can never both take an order.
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
  /** The transfer that paid it, and when. */
  tx?: string;
  at?: string;
};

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
  SELECT 'plans' AS "kind", "status", "createdAt", "paidAt", "externalId" AS "tx",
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

/** Take all that is owed into a claim. Inside the claim's own transaction, so that
 *  they are owed again when it comes to nothing. */
export async function takeShares(db: Prisma.TransactionClient, userId: string): Promise<{ ids: string[]; microUsd: bigint }> {
  if (!IS_MAINNET) return { ids: [], microUsd: 0n };
  const taken = await db.$queryRaw<{ id: string; micro: bigint }[]>(Prisma.sql`
    UPDATE "CrossChainIntent" SET "quote" = jsonb_set("quote", '{referral,state}', '"processing"')
     WHERE ${earnedBy(userId)} AND ${NOTE}->>'state' = 'owed'
    RETURNING "id", ${MICRO} AS "micro"`);
  return { ids: taken.map((t) => t.id), microUsd: taken.reduce((sum, t) => sum + BigInt(t.micro), 0n) };
}

/** What became of the claim that took them: paid by this transfer, or owed again. */
export async function settleShares(db: Prisma.TransactionClient, ids: readonly string[], paidBy: string | null): Promise<void> {
  if (ids.length === 0) return;
  const now = paidBy ? { state: "paid", tx: paidBy, at: new Date().toISOString() } : { state: "owed" };
  await db.$executeRaw(Prisma.sql`
    UPDATE "CrossChainIntent" SET "quote" = jsonb_set("quote", '{referral}', ${NOTE} || ${JSON.stringify(now)}::jsonb)
     WHERE "id" = ANY(${[...ids]}::text[]) AND ${NOTE}->>'state' = 'processing'`);
}
