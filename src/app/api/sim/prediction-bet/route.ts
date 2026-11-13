// POST /api/sim/prediction-bet
//
// Simulator endpoint — places a synthetic bet on a random OPEN
// market for a random seeded sim user, with a random stake drawn
// from a realistic distribution (mostly small with occasional
// whale spikes). Drives the chart, activity stream, and trader
// leaderboard visually without real users on the platform.
//
// Reuses the exact same transaction logic as the real bet route
// (POST /api/prediction-markets/bet) — same AMM math, same
// snapshot writes, same volume + betCount aggregates. The only
// difference is the picker that chooses market / user / outcome /
// stake on the server's behalf.
//
// Auth: admin-only (founder gate via isAdminUser). Sim activity
// shouldn't be triggerable by random users. The dev-mode default
// is admin = founder + any user with isAdmin=true.

import { NextResponse } from "next/server";
import { Prisma } from "@prisma/client";
import { getCurrentUser } from "@/lib/auth";
import { isAdminUser } from "@/lib/admin";
import { prisma } from "@/lib/prisma";

const VIRTUAL_LIQUIDITY = 500;
const PRICE_MIN = 0.01;
const PRICE_MAX = 0.99;
// How many times a sim bet may be replayed after a serialization conflict.
const MAX_BET_ATTEMPTS = 3;

const SIM_USERNAMES = [
  "nightshade",
  "stormrider",
  "calypsa",
  "voltage",
  "junipr",
  "rookwave",
  "marina_q",
];

/**
 * Run `fn` as one SERIALIZABLE transaction, replaying it when Postgres
 * aborts it with a serialization conflict (Prisma P2034). Mirrors the
 * real bet route's helper (prediction-markets/bet) — kept local rather
 * than imported so this simulator never pulls a route module in.
 *
 * The AMM below read-modify-writes each outcome: it reads volumeUsdc,
 * adds the stake in JS and writes the absolute result back. Prisma's
 * interactive transactions run at READ COMMITTED unless told otherwise,
 * so a sim tick racing a real user's paper bet on the same market would
 * clobber that bet's volume and price movement. SERIALIZABLE turns that
 * lost update into an abort instead; replay against committed state.
 */
async function serializableTransaction<T>(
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

export async function POST() {
  const me = await getCurrentUser();
  if (!isAdminUser(me)) {
    return NextResponse.json({ error: "FORBIDDEN" }, { status: 403 });
  }

  // Pick a random OPEN market with at least two outcomes.
  // PAPER MARKETS ONLY — mirrors the real bet route's
  // NOT_A_PAPER_MARKET guard (prediction-markets/bet): escrow-backed
  // (PARIMUTUEL) markets settle real money on-chain, so the simulator
  // must never overwrite their prices, inflate their volume, or write
  // synthetic bets into them. Also skip markets past their close
  // (the real route's MARKET_PAST_CLOSE check).
  //
  // This read only picks WHICH market/outcome to bet on — the volumes
  // and prices it returns are deliberately unused. Everything the AMM
  // math depends on is re-read inside the transaction below, because a
  // snapshot taken out here goes stale the moment a real user bets on
  // the same market and writing it back would erase their stake.
  const markets = await prisma.predictionMarket.findMany({
    where: {
      status: "OPEN",
      escrowAddress: null,
      engine: { not: "PARIMUTUEL" },
      closesAt: { gt: new Date() },
      // Never a THESIS market: those are real users' token-conviction bets,
      // and synthetic volume would move their odds.
      tokenMint: null,
    },
    select: { id: true, outcomes: { select: { id: true } } },
  });
  const eligible = markets.filter((m) => m.outcomes.length >= 2);
  if (eligible.length === 0) {
    return NextResponse.json(
      { error: "NO_OPEN_MARKETS" },
      { status: 404 }
    );
  }
  const picked = eligible[Math.floor(Math.random() * eligible.length)];
  const pickedMarketId = picked.id;
  const pickedOutcomeId =
    picked.outcomes[Math.floor(Math.random() * picked.outcomes.length)].id;

  // Pick a random sim user. Load the rows that actually exist and draw
  // from those — a `skip` over SIM_USERNAMES.length overshoots whenever
  // the seed is partial (or a sim account was renamed) and returns null,
  // reporting SIM_USER_MISSING while sim users are sitting right there.
  // Selected by the reserved `@sim.local` email AS WELL AS the username: a
  // real user can hold a name like "voltage", and a username match alone
  // wrote synthetic bets under their account. The email suffix is the same
  // marker simBetExclusion hides sim bets by, so the two agree.
  const simUsers = await prisma.user.findMany({
    where: {
      username: {
        in: SIM_USERNAMES,
      },
      email: { endsWith: "@sim.local" },
    },
    orderBy: { id: "asc" },
    select: { id: true, username: true },
  });
  if (simUsers.length === 0) {
    return NextResponse.json(
      { error: "SIM_USER_MISSING", message: "Run `npx prisma db seed`." },
      { status: 500 }
    );
  }
  const simUser = simUsers[Math.floor(Math.random() * simUsers.length)];

  // Realistic stake distribution: 80% tiny ($5-$50), 15% medium
  // ($50-$500), 5% whale ($500-$3K). Skews the activity stream to
  // look like a real market — lots of small bets with occasional
  // bigger ones that move the line meaningfully.
  const r = Math.random();
  let stake: number;
  if (r < 0.8) stake = 5 + Math.random() * 45;
  else if (r < 0.95) stake = 50 + Math.random() * 450;
  else stake = 500 + Math.random() * 2500;
  stake = Math.round(stake);

  // ── Same transaction shape as the real bet route ──────────
  try {
    const result = await serializableTransaction(async (tx) => {
      // Re-read inside the transaction and re-check the eligibility
      // guards: the picker's snapshot is only a choice, never the state
      // the writes below are derived from.
      const market = await tx.predictionMarket.findUnique({
        where: { id: pickedMarketId },
        include: { outcomes: true },
      });
      if (
        !market ||
        market.status !== "OPEN" ||
        market.escrowAddress !== null ||
        market.engine === "PARIMUTUEL" ||
        market.closesAt.getTime() <= Date.now()
      ) {
        return { ok: false as const, reason: "MARKET_UNAVAILABLE" };
      }
      const outcome = market.outcomes.find((o) => o.id === pickedOutcomeId);
      if (!outcome) {
        return { ok: false as const, reason: "OUTCOME_NOT_FOUND" };
      }

      const priceAtBet = Number(outcome.currentPrice);
      if (!Number.isFinite(priceAtBet) || priceAtBet <= 0) {
        return { ok: false as const, reason: "PRICE_INVALID" };
      }
      const shares = stake / priceAtBet;

      const newVolumes = market.outcomes.map((o) => ({
        id: o.id,
        volume: Number(o.volumeUsdc) + (o.id === outcome.id ? stake : 0),
      }));
      const denom = newVolumes.reduce(
        (sum, o) => sum + o.volume + VIRTUAL_LIQUIDITY,
        0
      );

      const capturedAt = new Date();
      for (const o of newVolumes) {
        const rawPrice = (o.volume + VIRTUAL_LIQUIDITY) / denom;
        const clamped = Math.max(PRICE_MIN, Math.min(PRICE_MAX, rawPrice));
        await tx.predictionOutcome.update({
          where: { id: o.id },
          data: {
            volumeUsdc: new Prisma.Decimal(o.volume),
            currentPrice: new Prisma.Decimal(clamped),
          },
        });
        await tx.predictionPriceSnapshot.create({
          data: {
            marketId: market.id,
            outcomeId: o.id,
            price: new Prisma.Decimal(clamped),
            volumeUsdc: new Prisma.Decimal(o.volume),
            capturedAt,
          },
        });
      }

      await tx.predictionBet.create({
        data: {
          marketId: market.id,
          outcomeId: outcome.id,
          userId: simUser.id,
          stakeUsdc: new Prisma.Decimal(stake),
          priceAtBet: outcome.currentPrice,
          shares: new Prisma.Decimal(shares),
          status: "OPEN",
        },
      });

      await tx.predictionMarket.update({
        where: { id: market.id },
        data: {
          volumeUsdc: { increment: new Prisma.Decimal(stake) },
          betCount: { increment: 1 },
        },
      });

      return {
        ok: true as const,
        marketSlug: market.slug,
        outcomeLabel: outcome.label,
        username: simUser.username,
        stake,
      };
    });

    if (!result.ok) {
      // The two race reasons mean the picked market/outcome stopped
      // qualifying between the picker read and the transaction — a
      // conflict, not a server fault; the next tick just picks again.
      const statusMap: Record<string, number> = {
        MARKET_UNAVAILABLE: 409,
        OUTCOME_NOT_FOUND: 409,
        PRICE_INVALID: 500,
      };
      return NextResponse.json(
        { error: result.reason },
        { status: statusMap[result.reason] ?? 500 }
      );
    }
    return NextResponse.json(result);
  } catch (err) {
    console.error(
      "[sim/prediction-bet] tx failed:",
      err instanceof Error ? err.message : err
    );
    return NextResponse.json({ error: "INTERNAL" }, { status: 500 });
  }
}
