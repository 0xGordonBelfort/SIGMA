import "server-only";
// A thesis market's row: the exit condition (src/lib/thesis/exitCondition.ts)
// written into PredictionMarket's structured columns, inside the transaction
// that posts the thesis. Nothing here is free text: the question is the
// headline the condition generates.
//
// WHERE EACH PART OF THE CONDITION LIVES
//   comparator      the author's side: Bullish/Long → GTE (at or above the
//                   exit price), Bearish/Short → LTE (existing column)
//   thresholdUsd    the exit price, when it fits the column's six decimals (every
//                   major and stock does; a Sigma level finer than $0.000001
//                   does not, and is left null rather than rounded)
//   resolvesAt      the deadline: the oracle reads the price at this instant
//   closesAt        when betting stops: the deadline less the accepted lead
//                   (exitCondition.ts bettingCloseLeadSec: 60 s on a 5-minute
//                   market, at most an hour). The escrow, when it creates the
//                   market on chain, records its own close and the mirror
//                   follows it
//   pythFeedId      a major's Pyth feed id (null for the other categories)
//   durationSeconds the window, creation to deadline, in seconds
//   tokenMint       the thesis's own subject key ("perp:BTC", "meme:<mint>",
//                   "stock:<chain>:<address>"). Every thesis market has one,
//                   which is what keeps it off the site-wide feed and out of
//                   the paper resolve cron (both skip rows with a tokenMint).
// and, in the columns prisma/sql/2026-12-11-thesis-market-exit-condition.sql
// adds (schema.prisma does not declare them yet, so they are written with one
// raw UPDATE in the same transaction):
//   thesisId        the thesis (Callout.id) the market is attached to
//   priceSource     MAJOR | SIGMA | STOCK
//   priceSourceRef  what the oracle reads (exitCondition.ts ThesisMarketSource)
//   exitLevelUsd    the exact exit price, at twelve decimals
//   authorSeedUsdc  the author's seed: the opening YES liquidity, in USD (the
//                   escrow holds it as USDC). Recorded, not yet deposited.
//   moneyMode       REAL or PLAY (exitCondition.ts THESIS_MARKET_MONEY, decided
//                   by the route through ./moneyMode.ts). Only a REAL row may
//                   ever be opened with real money; a PLAY row is shown and
//                   labelled play money.
// The market opens at fifty-fifty (THESIS_MARKET_OPENING_YES on both outcomes).
//
// Before that file is applied the UPDATE fails, the transaction rolls back and
// POST /api/theses answers MARKETS_NOT_READY: a thesis with a market is never
// posted without it, and a thesis without one posts as before.
//
// NOT LIVE FOR MONEY YET. The row is OPEN with engine PARIMUTUEL and no
// escrowAddress: the escrow that takes real money is being built, and creating
// the market on chain is added to this path when it lands. Until then nothing
// can trade it: the thesis-market boards read engine AMM only, the paper bet
// path refuses a PARIMUTUEL market (paperBet.ts), and an escrow bet needs the
// escrow account this row does not have yet. The fee columns keep their
// defaults: the escrow fixes each market's rake on chain (D3, final: Sigma 3%,
// author 1%, market creator 1%) and its mirror writes them.

import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { THESIS_MARKET_OPENING_YES, type ThesisExitCondition, type ThesisMoneyMode } from "./exitCondition";

/** thresholdUsd is DECIMAL(20,6). */
const THRESHOLD_DECIMALS = 6;

function slugFor(headline: string): string {
  const base =
    headline
      .toLowerCase()
      .replace(/[^a-z0-9\s-]/g, "")
      .replace(/\s+/g, "-")
      .replace(/-+/g, "-")
      .replace(/^-|-$/g, "")
      .slice(0, 60) || "thesis-market";
  return `${base}-${Math.random().toString(36).slice(2, 8)}`;
}

export interface CreatedThesisMarket {
  id: string;
  slug: string;
  question: string;
  moneyMode: ThesisMoneyMode;
}

export async function createThesisMarket(
  tx: Prisma.TransactionClient,
  args: { condition: ThesisExitCondition; moneyMode: ThesisMoneyMode; thesisId: string; subjectId: string; userId: string }
): Promise<CreatedThesisMarket> {
  const { condition: c } = args;
  const deadline = new Date(c.deadlineMs);
  const fitsThreshold = (c.level.split(".")[1]?.length ?? 0) <= THRESHOLD_DECIMALS;
  const market = await tx.predictionMarket.create({
    data: {
      slug: slugFor(c.headline),
      question: c.headline,
      description: null,
      category: c.source.category === "STOCK" ? "FINANCE" : "CRYPTO",
      marketType: "BINARY",
      status: "OPEN",
      engine: "PARIMUTUEL",
      currency: "USDC",
      resolutionKind: c.source.category === "MAJOR" ? "PRICE_PYTH" : null,
      oracleSource: "AUTOMATED",
      pythFeedId: c.source.pythFeedId,
      comparator: c.comparator,
      thresholdUsd: fitsThreshold ? new Prisma.Decimal(c.level) : null,
      durationSeconds: c.windowSec,
      closesAt: new Date(c.closesAtMs),
      resolvesAt: deadline,
      tokenMint: args.subjectId,
      createdById: args.userId,
      outcomes: {
        create: [
          { label: "Yes", order: 0, currentPrice: new Prisma.Decimal(THESIS_MARKET_OPENING_YES) },
          { label: "No", order: 1, currentPrice: new Prisma.Decimal(1 - THESIS_MARKET_OPENING_YES) },
        ],
      },
    },
    select: { id: true, slug: true, question: true },
  });
  await tx.$executeRaw`UPDATE "PredictionMarket"
    SET "thesisId" = ${args.thesisId},
        "priceSource" = ${c.source.category},
        "priceSourceRef" = ${c.source.ref},
        "exitLevelUsd" = ${c.level}::numeric,
        "authorSeedUsdc" = ${c.seedUsd}::numeric,
        "moneyMode" = ${args.moneyMode}
    WHERE "id" = ${market.id}`;
  return { ...market, moneyMode: args.moneyMode };
}

/** True when a write failed because the exit-condition columns are not in the
 *  database yet (the SQL file has not been applied): Postgres 42703. */
export function isMissingMarketColumns(e: unknown): boolean {
  if (!(e instanceof Prisma.PrismaClientKnownRequestError) || e.code !== "P2010") return false;
  const meta = e.meta as { code?: unknown; message?: unknown } | undefined;
  return meta?.code === "42703" || /column "(thesisId|priceSource|priceSourceRef|exitLevelUsd|authorSeedUsdc|moneyMode)"/.test(e.message);
}

/** The theses among `calloutIds` that have a market attached. Never throws: a
 *  database without the thesisId column answers none, since no market can
 *  have been attached before it existed (said once per process, not on every
 *  feed page). */
let warnedMissing = false;
export async function thesesWithMarkets(calloutIds: readonly string[]): Promise<Set<string>> {
  if (calloutIds.length === 0) return new Set();
  try {
    const rows = await prisma.$queryRaw<{ thesisId: string }[]>`
      SELECT "thesisId" FROM "PredictionMarket" WHERE "thesisId" = ANY(${[...calloutIds]}::text[])`;
    return new Set(rows.map((r) => r.thesisId));
  } catch (e) {
    const missing = isMissingMarketColumns(e);
    if (!missing || !warnedMissing) {
      if (missing) warnedMissing = true;
      const first = e instanceof Error ? e.message.trim().split("\n").pop() : String(e);
      console.warn("[theses] market lookup skipped:", first);
    }
    return new Set();
  }
}
