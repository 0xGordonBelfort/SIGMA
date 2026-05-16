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

import {
  PrismaClient,
  type PredictionCategory,
  type PredictionMarketType,
} from "@prisma/client";
import { ensureMaxAIUser } from "../src/lib/max/bootstrap";

const prisma = new PrismaClient();

async function main() {
  console.log("[seed] ensuring Max AI user row…");
  const maxAI = await ensureMaxAIUser(prisma);
  console.log(
    `[seed] Max AI row OK: id=${maxAI.id} username=${maxAI.username}`
  );

  await seedPredictionMarkets(maxAI.id);
  await seedSimulatedTraders();
}

/**
 * Seeds a handful of low-key simulated user rows. Used by the
 * /api/sim/prediction-bet endpoint as the betting identities for
 * the simulator. Names sound human enough that the activity stream
 * + leaderboard look populated during design review without real
 * users on the platform.
 *
 * isSystemAI is left FALSE so these users don't trip the Max AI
 * orb-avatar branch elsewhere — they're plain user rows with
 * recognizable usernames and no avatars. Once real users sign up
 * they'll out-rank the sim accounts on volume anyway.
 *
 * Idempotent: upsert by username.
 */
async function seedSimulatedTraders(): Promise<void> {
  const sims = [
    { username: "nightshade", displayName: "Nightshade" },
    { username: "stormrider", displayName: "Storm Rider" },
    { username: "calypsa", displayName: "Calypsa" },
    { username: "voltage", displayName: "Voltage" },
    { username: "junipr", displayName: "Junipr" },
    { username: "rookwave", displayName: "Rook Wave" },
    { username: "marina_q", displayName: "Marina Q" },
  ];
  for (const s of sims) {
    await prisma.user.upsert({
      where: { username: s.username },
      // Sim accounts need an email (User.email is unique-non-null);
      // the @sim.local TLD is reserved-style so it can't collide
      // with a real signup.
      create: {
        username: s.username,
        displayName: s.displayName,
        email: `${s.username}@sim.local`,
      },
      update: {
        displayName: s.displayName,
      },
    });
  }
  console.log(`[seed] simulated traders OK: ${sims.length} users`);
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
    // Sports-only metadata. Ignored unless the parent market's
    // marketType is SPORTS.
    sportsTeamName?: string;
    sportsTeamLogoUrl?: string | null;
    sportsTeamColorHex?: string;
  };
  type SeedMarket = {
    slug: string;
    question: string;
    description: string;
    imageUrl: string | null;
    category: PredictionCategory;
    marketType: PredictionMarketType;
    closesInDays: number;
    resolvesInDays: number;
    volumeUsdc: number;
    betCount: number;
    liquidityUsdc: number | null;
    outcomes: SeedOutcome[];
  };

  const markets: SeedMarket[] = [
    {
      slug: "doge2-1b-fdv-friday",
      question: "Will $DOGE2 hit $1B FDV by Friday?",
      description:
        "Resolves YES if $DOGE2 reaches a fully-diluted valuation of $1,000,000,000 USDC at any point before market close on the upcoming Friday. Resolution source: Birdeye on-chain market-cap snapshot at 23:59 UTC Friday.",
      imageUrl: null,
      category: "CRYPTO",
      marketType: "BINARY",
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
      marketType: "BINARY",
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
      marketType: "BINARY",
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
      marketType: "BINARY",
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
    // ── Type examples for slice 2E ─────────────────────────────
    {
      slug: "nba-champion-2026",
      question: "2026 NBA Champion",
      description:
        "Resolves to whichever team wins the 2026 NBA Finals. Tracking the four favorites; other teams can be added on request.",
      imageUrl: null,
      category: "SPORTS",
      marketType: "MULTI_OUTCOME",
      closesInDays: 40,
      resolvesInDays: 45,
      volumeUsdc: 18_400,
      betCount: 92,
      liquidityUsdc: 25_000,
      outcomes: [
        { label: "Thunder", order: 0, currentPrice: 0.32, volumeUsdc: 6200 },
        { label: "Celtics", order: 1, currentPrice: 0.26, volumeUsdc: 4800 },
        { label: "Nuggets", order: 2, currentPrice: 0.21, volumeUsdc: 3900 },
        { label: "Bucks", order: 3, currentPrice: 0.13, volumeUsdc: 2400 },
        { label: "Field", order: 4, currentPrice: 0.08, volumeUsdc: 1100 },
      ],
    },
    {
      slug: "pistons-cavaliers-2026-05-15",
      question: "Pistons vs Cavaliers — May 15",
      description:
        "Resolves to the winner of the May 15, 2026 regular-season matchup at Rocket Mortgage FieldHouse. Tip-off 7:00 PM ET.",
      imageUrl: null,
      category: "SPORTS",
      marketType: "SPORTS",
      closesInDays: 1,
      resolvesInDays: 1,
      volumeUsdc: 2050,
      betCount: 31,
      liquidityUsdc: 4000,
      outcomes: [
        {
          label: "Pistons",
          order: 0,
          currentPrice: 0.39,
          volumeUsdc: 820,
          sportsTeamName: "Detroit Pistons",
          sportsTeamLogoUrl: null,
          sportsTeamColorHex: "#C8102E",
        },
        {
          label: "Cavaliers",
          order: 1,
          currentPrice: 0.61,
          volumeUsdc: 1230,
          sportsTeamName: "Cleveland Cavaliers",
          sportsTeamLogoUrl: null,
          sportsTeamColorHex: "#860038",
        },
      ],
    },
    {
      slug: "fed-cut-by-q3",
      question: "Will the Fed cut rates by end of Q3 2026?",
      description:
        "Resolves YES if the Federal Reserve announces at least one rate cut to the federal funds target range at any FOMC meeting on or before September 30, 2026. Resolution source: the official FOMC statement.",
      imageUrl: null,
      category: "FINANCE",
      marketType: "BINARY",
      closesInDays: 135,
      resolvesInDays: 140,
      volumeUsdc: 14_200,
      betCount: 76,
      liquidityUsdc: 22_000,
      outcomes: [
        { label: "Yes", order: 0, currentPrice: 0.57, volumeUsdc: 8_100 },
        { label: "No", order: 1, currentPrice: 0.43, volumeUsdc: 6_100 },
      ],
    },
    {
      slug: "sol-up-5m-demo",
      question: "Will SOL be UP in the next 5 minutes?",
      description:
        "Crypto micro market. Resolves UP if the spot SOL price 5 minutes from market open exceeds the recorded entry price. Resolves DOWN otherwise. Pyth price feed; real auto-resolution lands in slice 2F.",
      imageUrl: null,
      category: "CRYPTO",
      marketType: "CRYPTO_MICRO",
      closesInDays: 0, // window-based; the real lifecycle ships with slice 2F
      resolvesInDays: 0,
      volumeUsdc: 410,
      betCount: 7,
      liquidityUsdc: 1500,
      outcomes: [
        { label: "Up", order: 0, currentPrice: 0.54, volumeUsdc: 230 },
        { label: "Down", order: 1, currentPrice: 0.46, volumeUsdc: 180 },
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
        marketType: m.marketType,
        status: "OPEN",
        closesAt,
        resolvesAt,
        volumeUsdc: m.volumeUsdc,
        betCount: m.betCount,
        liquidityUsdc: m.liquidityUsdc ?? undefined,
        createdById: creatorId,
      },
      update: {
        question: m.question,
        description: m.description,
        imageUrl: m.imageUrl,
        category: m.category,
        marketType: m.marketType,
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
          sportsTeamName: o.sportsTeamName,
          sportsTeamLogoUrl: o.sportsTeamLogoUrl ?? null,
          sportsTeamColorHex: o.sportsTeamColorHex,
        },
        update: {
          label: o.label,
          currentPrice: o.currentPrice,
          volumeUsdc: o.volumeUsdc,
          sportsTeamName: o.sportsTeamName,
          sportsTeamLogoUrl: o.sportsTeamLogoUrl ?? null,
          sportsTeamColorHex: o.sportsTeamColorHex,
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
