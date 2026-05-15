// Prisma seed entry point.
//
// Run via `npx prisma db seed` (uses the `prisma.seed` config in
// package.json). Currently provisions the singleton Max AI system
// user. Add more idempotent seed calls below as the platform grows
// system-identity needs (e.g. a "founder" placeholder, a treasury
// wallet user, moderation bots).
//
// Every seed step MUST be idempotent — `prisma db seed` runs on
// fresh DBs, on every CI test setup, and ad-hoc by operators
// recovering a drifted DB. Failing seeds break the dev loop, and
// non-idempotent ones corrupt data. Stick to upserts.

import { PrismaClient, type PredictionCategory } from "@prisma/client";
import { ensureMaxAIUser } from "../src/lib/max/bootstrap";

const prisma = new PrismaClient();

async function main() {
  console.log("[seed] ensuring Max AI user row…");
  const maxAI = await ensureMaxAIUser(prisma);
  console.log(
    `[seed] Max AI row OK: id=${maxAI.id} username=${maxAI.username}`
  );

  await seedPredictionMarkets(maxAI.id);
}

/**
 * Seeds a handful of OPEN prediction markets so the feed at
 * /prediction-markets and the in-room Predictions tab have content
 * to render against. All four markets are owned by Max AI so the
 * FK on createdBy is always satisfied after ensureMaxAIUser ran.
 *
 * Idempotency:
 *   - Markets are upserted by their stable slug.
 *   - Outcomes are upserted by the (marketId, order) unique key.
 *   - Dates are recomputed relative to Date.now() on every run so
 *     re-seeding always lands markets "in the future" and keeps
 *     them in the OPEN bucket regardless of how long ago the last
 *     seed ran.
 *
 * Volumes + per-outcome prices are seeded to non-default values so
 * cards look populated (not all "50% / 50%, $0 volume") for design
 * review — the bet route's AMM will move them off these seeds on
 * the first real wager.
 */
async function seedPredictionMarkets(creatorId: string): Promise<void> {
  type SeedOutcome = {
    label: string;
    order: number;
    currentPrice: number;
    volumeUsdc: number;
  };
  type SeedMarket = {
    slug: string;
    question: string;
    description: string;
    imageUrl: string | null;
    category: PredictionCategory;
    closesInDays: number;
    resolvesInDays: number;
    volumeUsdc: number;
    betCount: number;
    liquidityUsdc: number | null;
    outcomes: [SeedOutcome, SeedOutcome];
  };

  const markets: SeedMarket[] = [
    {
      slug: "doge2-1b-fdv-friday",
      question: "Will $DOGE2 hit $1B FDV by Friday?",
      description:
        "Resolves YES if $DOGE2 reaches a fully-diluted valuation of $1,000,000,000 USDC at any point before market close on the upcoming Friday. Resolution source: Birdeye on-chain market-cap snapshot at 23:59 UTC Friday.",
      imageUrl: null,
      category: "CRYPTO",
      closesInDays: 5,
      resolvesInDays: 6,
      volumeUsdc: 8500,
      betCount: 47,
      liquidityUsdc: 12_000,
      outcomes: [
        { label: "Yes", order: 0, currentPrice: 0.62, volumeUsdc: 5200 },
        { label: "No", order: 1, currentPrice: 0.38, volumeUsdc: 3300 },
      ],
    },
    {
      slug: "midterm-turnout-2026",
      question: "Will US 2026 midterm turnout exceed 50%?",
      description:
        "Resolves YES if certified national turnout in the 2026 US midterm elections (eligible-voter denominator) exceeds 50.0% per the United States Elections Project's final report. Resolves NO at or below 50.0%.",
      imageUrl: null,
      category: "POLITICS",
      closesInDays: 180,
      resolvesInDays: 210,
      volumeUsdc: 24_300,
      betCount: 138,
      liquidityUsdc: 38_000,
      outcomes: [
        { label: "Yes", order: 0, currentPrice: 0.41, volumeUsdc: 9950 },
        { label: "No", order: 1, currentPrice: 0.59, volumeUsdc: 14_350 },
      ],
    },
    {
      slug: "nba-finals-seven-games-2026",
      question: "Will the 2026 NBA Finals go to seven games?",
      description:
        "Resolves YES if Game 7 of the 2026 NBA Finals is played. Resolves NO if the series ends in 4, 5, or 6 games. Source of truth: NBA.com official series record.",
      imageUrl: null,
      category: "SPORTS",
      closesInDays: 10,
      resolvesInDays: 35,
      volumeUsdc: 1240,
      betCount: 18,
      liquidityUsdc: 3000,
      outcomes: [
        { label: "Yes", order: 0, currentPrice: 0.32, volumeUsdc: 420 },
        { label: "No", order: 1, currentPrice: 0.68, volumeUsdc: 820 },
      ],
    },
    {
      slug: "pump-max-token-top-50-2026",
      question:
        "Will a Pump.Max-launched token crack the CoinGecko top 50 this year?",
      description:
        "Resolves YES if any token whose initial liquidity event was a Pump.Max presale reaches a position in the top 50 of CoinGecko's all-coins ranking at any point during calendar year 2026. CoinGecko ranking snapshots are checked daily by the resolver bot.",
      imageUrl: null,
      category: "ENTERTAINMENT",
      closesInDays: 230,
      resolvesInDays: 231,
      volumeUsdc: 250,
      betCount: 4,
      liquidityUsdc: 800,
      outcomes: [
        { label: "Yes", order: 0, currentPrice: 0.18, volumeUsdc: 45 },
        { label: "No", order: 1, currentPrice: 0.82, volumeUsdc: 205 },
      ],
    },
  ];

  for (const m of markets) {
    const closesAt = new Date(Date.now() + m.closesInDays * 86_400_000);
    const resolvesAt = new Date(
      Date.now() + m.resolvesInDays * 86_400_000
    );

    const market = await prisma.predictionMarket.upsert({
      where: { slug: m.slug },
      create: {
        slug: m.slug,
        question: m.question,
        description: m.description,
        imageUrl: m.imageUrl,
        category: m.category,
        status: "OPEN",
        closesAt,
        resolvesAt,
        volumeUsdc: m.volumeUsdc,
        betCount: m.betCount,
        liquidityUsdc: m.liquidityUsdc ?? undefined,
        createdById: creatorId,
      },
      update: {
        // Don't overwrite createdById on re-seed — preserves the
        // original author even if seeding gets re-run later with
        // a different creator id.
        question: m.question,
        description: m.description,
        imageUrl: m.imageUrl,
        category: m.category,
        status: "OPEN",
        closesAt,
        resolvesAt,
        volumeUsdc: m.volumeUsdc,
        betCount: m.betCount,
        liquidityUsdc: m.liquidityUsdc ?? undefined,
      },
      select: { id: true },
    });

    // Outcomes — unique on (marketId, order) so re-runs update in
    // place rather than appending duplicate rows.
    for (const o of m.outcomes) {
      const outcome = await prisma.predictionOutcome.upsert({
        where: {
          marketId_order: { marketId: market.id, order: o.order },
        },
        create: {
          marketId: market.id,
          label: o.label,
          order: o.order,
          currentPrice: o.currentPrice,
          volumeUsdc: o.volumeUsdc,
        },
        update: {
          label: o.label,
          currentPrice: o.currentPrice,
          volumeUsdc: o.volumeUsdc,
        },
        select: { id: true },
      });

      // Seed a single t0 PredictionPriceSnapshot per outcome so the
      // chart has at least one point to anchor against before any
      // bets land. Idempotent guard: only insert if no snapshot
      // exists for this outcome yet (otherwise re-seeds would pile
      // up identical t0 rows).
      const existingSnapshots = await prisma.predictionPriceSnapshot.count(
        { where: { outcomeId: outcome.id } }
      );
      if (existingSnapshots === 0) {
        await prisma.predictionPriceSnapshot.create({
          data: {
            marketId: market.id,
            outcomeId: outcome.id,
            price: o.currentPrice,
            volumeUsdc: o.volumeUsdc,
          },
        });
      }
    }

    console.log(
      `[seed] prediction market OK: ${m.slug} (${m.category}, vol=$${m.volumeUsdc})`
    );
  }
}

main()
  .catch((err) => {
    console.error("[seed] failed:", err);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
