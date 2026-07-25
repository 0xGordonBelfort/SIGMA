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

const SIM_USERNAMES = [
  "nightshade",
  "stormrider",
  "calypsa",
  "voltage",
  "junipr",
  "rookwave",
  "marina_q",
];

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
  const markets = await prisma.predictionMarket.findMany({
    where: {
      status: "OPEN",
      escrowAddress: null,
      engine: { not: "PARIMUTUEL" },
      closesAt: { gt: new Date() },
    },
    include: { outcomes: true },
  });
  const eligible = markets.filter((m) => m.outcomes.length >= 2);
  if (eligible.length === 0) {
    return NextResponse.json(
      { error: "NO_OPEN_MARKETS" },
      { status: 404 }
    );
  }
  const market = eligible[Math.floor(Math.random() * eligible.length)];
  const outcome =
    market.outcomes[Math.floor(Math.random() * market.outcomes.length)];

  // Pick a random sim user.
  const simUser = await prisma.user.findFirst({
    where: {
      username: {
        in: SIM_USERNAMES,
      },
    },
    orderBy: { id: "asc" },
    skip: Math.floor(Math.random() * SIM_USERNAMES.length),
  });
  if (!simUser) {
    return NextResponse.json(
      { error: "SIM_USER_MISSING", message: "Run `npx prisma db seed`." },
      { status: 500 }
    );
  }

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
    const result = await prisma.$transaction(async (tx) => {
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
      return NextResponse.json(
        { error: result.reason },
        { status: 500 }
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
