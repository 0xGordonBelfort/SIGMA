// The PAPER (AMM) bet — the one read-modify-write that moves a market's
// outcome prices, in one place. POST /api/prediction-markets/bet ran it
// inline; the thesis-market create route (beta item 26: "poster seeds pool
// with opening position") needs the same step inside its own transaction,
// so the step lives here and both call it. Behaviour is byte-for-byte the
// bet route's: same virtual liquidity, same price clamp, same snapshot per
// outcome, same bet row, same market increments.
//
// Paper only: a market with an escrowAddress or engine PARIMUTUEL is
// settled on-chain and never reaches this — the caller refuses it first.
//
// A THESIS market (one about a token) takes the founder's five percent from
// every buy, its seed included, and the rest buys the shares (lib/thesis/fee
// has the sum and whose the legs are). A bet row therefore says what its fee
// was: the stake, less its shares at the price they were bought at. The
// market's row keeps the running totals, in millionths of a dollar.
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { feeLegs, feeOf, thesisShares } from "@/lib/thesis/fee";

export const MIN_STAKE_USDC = 1;
export const MAX_STAKE_USDC = 10_000;
export const VIRTUAL_LIQUIDITY = 500; // Higher value = smoother price curve on small bets
export const PRICE_MIN = 0.01;
export const PRICE_MAX = 0.99;
const MAX_BET_ATTEMPTS = 3;
/** Paper bets per user per hour — the bet route's anti-spam cap, shared so
 *  a thesis-market's opening position counts against the same allowance
 *  (review 2026-10-23). */
export const BET_LIMIT_PER_HOUR = 30;

/** The caller's paper bets in the last hour. Escrow-mirrored bets carry a
 *  depositTxHash and must not burn down the play-money allowance (real
 *  on-chain trading has no paper cap). */
export async function recentPaperBetCount(userId: string): Promise<number> {
  return prisma.predictionBet.count({
    where: {
      userId,
      createdAt: { gt: new Date(Date.now() - 60 * 60 * 1000) },
      depositTxHash: null,
    },
  });
}

/**
 * Run `fn` as one SERIALIZABLE transaction, replaying it when Postgres
 * aborts it with a serialization conflict (Prisma P2034). The AMM below
 * read-modify-writes each outcome, so two concurrent bets on one market at
 * READ COMMITTED would lose a stake; SERIALIZABLE turns that into an abort,
 * and the losing bet is legitimate, so it is replayed against the committed
 * state rather than 500ing the user.
 */
export async function serializableTransaction<T>(
  fn: (tx: Prisma.TransactionClient) => Promise<T>
): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await prisma.$transaction(fn, {
        isolationLevel: Prisma.TransactionIsolationLevel.Serializable,
      });
    } catch (err) {
      const conflict =
        err instanceof Prisma.PrismaClientKnownRequestError &&
        err.code === "P2034";
      if (!conflict || attempt >= MAX_BET_ATTEMPTS) throw err;
    }
  }
}

export type PaperBetResult =
  | {
      kind: "ok";
      bet: { id: string; stakeUsdc: number; priceAtBet: number; shares: number; feeUsdc: number };
      /** The instant stamped on every snapshot row this bet wrote. */
      capturedAt: Date;
      market: {
        volumeUsdc: string;
        betCount: number;
        outcomes: { id: string; label: string; currentPrice: string; volumeUsdc: string }[];
      };
    }
  | {
      kind: "error";
      code:
        | "MARKET_NOT_FOUND"
        | "NOT_A_PAPER_MARKET"
        | "MARKET_CLOSED"
        | "MARKET_PAST_CLOSE"
        | "OUTCOME_NOT_FOUND"
        | "PRICE_INVALID";
    };

/** Place a paper bet inside the caller's transaction. `stake` is in USD,
 *  already validated to [MIN_STAKE_USDC, MAX_STAKE_USDC]. */
export async function placePaperBet(
  tx: Prisma.TransactionClient,
  input: { marketId: string; outcomeId: string; userId: string; stake: number }
): Promise<PaperBetResult> {
  const { marketId, outcomeId, userId, stake } = input;
  const market = await tx.predictionMarket.findUnique({
    where: { id: marketId },
    include: { outcomes: true },
  });
  if (!market) return { kind: "error", code: "MARKET_NOT_FOUND" };
  if (market.escrowAddress !== null || market.engine === "PARIMUTUEL")
    return { kind: "error", code: "NOT_A_PAPER_MARKET" };
  if (market.status !== "OPEN") return { kind: "error", code: "MARKET_CLOSED" };
  if (market.closesAt.getTime() <= Date.now())
    return { kind: "error", code: "MARKET_PAST_CLOSE" };

  const chosen = market.outcomes.find((o) => o.id === outcomeId);
  if (!chosen) return { kind: "error", code: "OUTCOME_NOT_FOUND" };

  const priceAtBet = chosen.currentPrice;
  const priceNum = Number(priceAtBet);
  if (!Number.isFinite(priceNum) || priceNum <= 0) {
    return { kind: "error", code: "PRICE_INVALID" };
  }
  const cut = market.tokenMint !== null ? feeOf(stake) : null;
  const legs = cut ? feeLegs(cut.fee, false) : null;
  const shares = cut ? thesisShares(stake, priceNum) : stake / priceNum;

  const newVolumes = market.outcomes.map((o) => ({
    id: o.id,
    volume: Number(o.volumeUsdc) + (o.id === outcomeId ? stake : 0),
  }));
  const denom = newVolumes.reduce((sum, o) => sum + o.volume + VIRTUAL_LIQUIDITY, 0);

  const capturedAt = new Date();

  const updatedOutcomes = [];
  for (const o of newVolumes) {
    const rawPrice = (o.volume + VIRTUAL_LIQUIDITY) / denom;
    const clamped = Math.max(PRICE_MIN, Math.min(PRICE_MAX, rawPrice));
    const updated = await tx.predictionOutcome.update({
      where: { id: o.id },
      data: {
        volumeUsdc: new Prisma.Decimal(o.volume),
        currentPrice: new Prisma.Decimal(clamped),
      },
    });
    updatedOutcomes.push(updated);

    await tx.predictionPriceSnapshot.create({
      data: {
        marketId,
        outcomeId: o.id,
        price: new Prisma.Decimal(clamped),
        volumeUsdc: new Prisma.Decimal(o.volume),
        capturedAt,
      },
    });
  }

  const bet = await tx.predictionBet.create({
    data: {
      marketId,
      outcomeId,
      userId,
      stakeUsdc: new Prisma.Decimal(stake),
      priceAtBet,
      shares: new Prisma.Decimal(shares),
      status: "OPEN",
    },
    select: { id: true },
  });

  const updatedMarket = await tx.predictionMarket.update({
    where: { id: marketId },
    data: {
      volumeUsdc: { increment: new Prisma.Decimal(stake) },
      betCount: { increment: 1 },
      // Sigma's leg, and the author's and the opener's together. The market
      // was read in this same serializable transaction.
      ...(legs && {
        feePlatformRaw: (market.feePlatformRaw ?? 0n) + legs.sigma,
        feeCreatorRaw: (market.feeCreatorRaw ?? 0n) + legs.author + legs.creator,
      }),
    },
    select: { volumeUsdc: true, betCount: true },
  });

  return {
    kind: "ok",
    bet: { id: bet.id, stakeUsdc: stake, priceAtBet: priceNum, shares, feeUsdc: cut ? Number(cut.fee) / 1e6 : 0 },
    capturedAt,
    market: {
      volumeUsdc: updatedMarket.volumeUsdc.toString(),
      betCount: updatedMarket.betCount,
      outcomes: updatedOutcomes.map((o) => ({
        id: o.id,
        label: o.label,
        currentPrice: o.currentPrice.toString(),
        volumeUsdc: o.volumeUsdc.toString(),
      })),
    },
  };
}
