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
 * Generates a procedural price-history walk for an outcome.
 *
 * Produces `points` evenly-spaced snapshots spanning `hoursBack`
 * hours, ending at `currentPrice`. The walk uses three ingredients
 * that together make the curve feel organic rather than the
 * straight-line interpolation we had before:
 *
 *   1. Momentum: each step's drift is a weighted blend of the prior
 *      step (decay 0.6) plus fresh noise — so direction persists for
 *      a few ticks before flipping, the way a real order book does.
 *   2. Shock events: ~5% of ticks fire a larger jump (news / big
 *      fill / liquidation cascade). Gives the curve the occasional
 *      visible spike instead of pure brown noise.
 *   3. Brownian bridge: the raw walk is linearly de-trended so the
 *      LAST point lands exactly on `currentPrice` and the FIRST
 *      point lands near a randomized opener within ±15% of current.
 *      This is what lets every market reach the same "now" price
 *      while having a unique-looking history behind it.
 *
 * Prices are clamped to [0.02, 0.98] so they stay valid Polymarket-
 * style probabilities and the chart never paints outside the band.
 */
function generateRealisticPriceHistory(
  currentPrice: number,
  hoursBack: number,
  points: number
): Array<{ capturedAt: Date; price: number }> {
  // Step 1 — raw random walk anchored at 0.
  const raw: number[] = [0];
  let momentum = 0;
  for (let i = 1; i < points; i++) {
    const noise = (Math.random() - 0.5) * 0.04; // sigma ~0.02
    const shockFire = Math.random() < 0.05;
    const shock = shockFire ? (Math.random() - 0.5) * 0.16 : 0; // sigma ~0.08
    momentum = momentum * 0.6 + noise + shock;
    raw.push(raw[i - 1] + momentum);
  }

  // Step 2 — Brownian bridge correction so start ≈ startTarget and
  // end = currentPrice. The randomized startTarget gives each outcome
  // its own distinct opener so the feed doesn't look templated.
  const startTarget = Math.max(
    0.05,
    Math.min(0.95, currentPrice + (Math.random() - 0.5) * 0.3)
  );
  const endTarget = currentPrice;
  const drift = raw[raw.length - 1] - raw[0];
  const corrected = raw.map((v, i) => {
    const t = i / (points - 1);
    const deTrended = v - drift * t; // now starts and ends at 0
    return startTarget + (endTarget - startTarget) * t + deTrended;
  });

  // Step 3 — clamp, timestamp, and emit in chronological order.
  const now = Date.now();
  const interval = (hoursBack * 3_600_000) / (points - 1);
  return corrected.map((price, idx) => ({
    capturedAt: new Date(now - (points - 1 - idx) * interval),
    price: Math.max(0.02, Math.min(0.98, price)),
  }));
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

  // Test background images sourced from real Sigma user avatars
  // so the cue card's full-bleed hero treatment (image + dual dark
  // gradient overlays defined in LivePredictionCard.tsx lines
  // ~252-278) can be seen with realistic profile content before
  // any admin-uploaded backgrounds exist.
  //
  // Note on Max AI:
  //   The system Max AI user (id "max-ai") has `avatarUrl: null`
  //   on purpose — Max's identity is the canvas-driven MaxOrb,
  //   not a static image (see src/components/max/MaxAvatar.tsx).
  //   For the imageUrl background test we use the avatar of the
  //   human "max" user (the closest real-image stand-in). Real
  //   Max-orb-style backgrounds would need a separate static
  //   render uploaded to S3 — out of scope for this slice.
  const MAX_TEST_AVATAR =
    "https://sigmastudios.s3.us-east-2.amazonaws.com/avatars/cmohmfwo80000k25wvsqidt2i/1777368497730.jpeg";
  const ZEROG_TEST_AVATAR =
    "https://sigmastudios.s3.us-east-2.amazonaws.com/avatars/cmotgil5s01umsxd10c6y2w4x/1778035803309.jpeg";

  const markets: SeedMarket[] = [
    {
      slug: "doge2-1b-fdv-friday",
      question: "Will $DOGE2 hit $1B FDV by Friday?",
      description:
        "Resolves YES if $DOGE2 reaches a fully-diluted valuation of $1,000,000,000 USDC at any point before market close on the upcoming Friday. Resolution source: Birdeye on-chain market-cap snapshot at 23:59 UTC Friday.",
      imageUrl: ZEROG_TEST_AVATAR,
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
      imageUrl: MAX_TEST_AVATAR,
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
      imageUrl: ZEROG_TEST_AVATAR,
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
      imageUrl: MAX_TEST_AVATAR,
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
      imageUrl: ZEROG_TEST_AVATAR,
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
    // ── Slice 4A — additional markets across categories so the
    // feed feels populated. Mix of BINARY / MULTI_OUTCOME / SPORTS
    // / CRYPTO_MICRO and varying volumes/dates.
    {
      slug: "ukraine-peace-deal-q3",
      question: "Will a major Ukraine peace deal be announced by end of Q3 2026?",
      description: "Resolves YES if either a permanent ceasefire or a formal framework agreement is publicly announced by US, EU, or UN before 23:59 UTC on September 30, 2026.",
      imageUrl: null,
      category: "POLITICS",
      marketType: "BINARY",
      closesInDays: 135,
      resolvesInDays: 140,
      volumeUsdc: 31_400,
      betCount: 198,
      liquidityUsdc: 48_000,
      outcomes: [
        { label: "Yes", order: 0, currentPrice: 0.28, volumeUsdc: 8_800 },
        { label: "No", order: 1, currentPrice: 0.72, volumeUsdc: 22_600 },
      ],
    },
    {
      slug: "sol-flip-eth-dex-monthly",
      question: "Will Solana flip Ethereum on monthly DEX volume in 2026?",
      description: "Resolves YES if any single calendar month in 2026 records higher aggregate DEX volume on Solana than on Ethereum (per DeFiLlama monthly summary).",
      imageUrl: null,
      category: "CRYPTO",
      marketType: "BINARY",
      closesInDays: 230,
      resolvesInDays: 230,
      volumeUsdc: 18_900,
      betCount: 142,
      liquidityUsdc: 26_000,
      outcomes: [
        { label: "Yes", order: 0, currentPrice: 0.58, volumeUsdc: 10_900 },
        { label: "No", order: 1, currentPrice: 0.42, volumeUsdc: 8_000 },
      ],
    },
    {
      slug: "btc-150k-by-q3",
      question: "Will Bitcoin trade above $150K USD at any point by Q3 2026?",
      description: "Resolves YES if BTC/USD trades at or above $150,000 on any major exchange (Coinbase, Binance, Kraken) at any moment before 23:59 UTC on September 30, 2026. Resolution source: highest of the three exchange highs.",
      imageUrl: null,
      category: "CRYPTO",
      marketType: "BINARY",
      closesInDays: 135,
      resolvesInDays: 135,
      volumeUsdc: 52_800,
      betCount: 312,
      liquidityUsdc: 71_000,
      outcomes: [
        { label: "Yes", order: 0, currentPrice: 0.47, volumeUsdc: 24_800 },
        { label: "No", order: 1, currentPrice: 0.53, volumeUsdc: 28_000 },
      ],
    },
    {
      slug: "sp500-close-6000-eoy",
      question: "Will the S&P 500 close above 6,000 by end of 2026?",
      description: "Resolves YES if the S&P 500 cash index closes at or above 6,000.00 on any trading day on or before December 31, 2026.",
      imageUrl: null,
      category: "FINANCE",
      marketType: "BINARY",
      closesInDays: 225,
      resolvesInDays: 225,
      volumeUsdc: 28_700,
      betCount: 167,
      liquidityUsdc: 41_000,
      outcomes: [
        { label: "Yes", order: 0, currentPrice: 0.66, volumeUsdc: 19_100 },
        { label: "No", order: 1, currentPrice: 0.34, volumeUsdc: 9_600 },
      ],
    },
    {
      slug: "f1-driver-champion-2026",
      question: "2026 F1 World Drivers' Champion",
      description: "Resolves to whichever driver wins the 2026 F1 World Drivers' Championship per the FIA's final standings. Tracking the four favorites; 'Field' covers everyone else.",
      imageUrl: null,
      category: "SPORTS",
      marketType: "MULTI_OUTCOME",
      closesInDays: 195,
      resolvesInDays: 198,
      volumeUsdc: 9_400,
      betCount: 78,
      liquidityUsdc: 14_000,
      outcomes: [
        { label: "Verstappen", order: 0, currentPrice: 0.39, volumeUsdc: 3_500 },
        { label: "Norris", order: 1, currentPrice: 0.24, volumeUsdc: 2_200 },
        { label: "Leclerc", order: 2, currentPrice: 0.18, volumeUsdc: 1_700 },
        { label: "Hamilton", order: 3, currentPrice: 0.11, volumeUsdc: 1_000 },
        { label: "Field", order: 4, currentPrice: 0.08, volumeUsdc: 1_000 },
      ],
    },
    {
      slug: "mahomes-mvp-2026",
      question: "Will Patrick Mahomes win the 2026 NFL MVP?",
      description: "Resolves YES if Patrick Mahomes is named the 2026 NFL Most Valuable Player by the Associated Press. Resolution source: AP NFL MVP press release.",
      imageUrl: null,
      category: "SPORTS",
      marketType: "BINARY",
      closesInDays: 160,
      resolvesInDays: 162,
      volumeUsdc: 7_200,
      betCount: 84,
      liquidityUsdc: 10_500,
      outcomes: [
        { label: "Yes", order: 0, currentPrice: 0.22, volumeUsdc: 1_600 },
        { label: "No", order: 1, currentPrice: 0.78, volumeUsdc: 5_600 },
      ],
    },
    {
      slug: "gpt5-released-by-q3",
      question: "Will OpenAI publicly release GPT-5 by end of Q3 2026?",
      description: "Resolves YES if OpenAI publicly releases a model under the GPT-5 (or larger major version) name with general API availability before 23:59 UTC on September 30, 2026.",
      imageUrl: MAX_TEST_AVATAR,
      category: "TECH",
      marketType: "BINARY",
      closesInDays: 135,
      resolvesInDays: 135,
      volumeUsdc: 21_400,
      betCount: 158,
      liquidityUsdc: 32_000,
      outcomes: [
        { label: "Yes", order: 0, currentPrice: 0.61, volumeUsdc: 13_300 },
        { label: "No", order: 1, currentPrice: 0.39, volumeUsdc: 8_100 },
      ],
    },
    {
      slug: "apple-ar-glasses-2026",
      question: "Will Apple ship AR glasses (consumer SKU) in 2026?",
      description: "Resolves YES if Apple ships any consumer AR/MR glasses product to retail customers (sold in the Apple Store) before 23:59 UTC on December 31, 2026. Vision Pro generations do not count — must be glasses-form-factor.",
      imageUrl: null,
      category: "TECH",
      marketType: "BINARY",
      closesInDays: 220,
      resolvesInDays: 225,
      volumeUsdc: 4_900,
      betCount: 42,
      liquidityUsdc: 8_000,
      outcomes: [
        { label: "Yes", order: 0, currentPrice: 0.14, volumeUsdc: 690 },
        { label: "No", order: 1, currentPrice: 0.86, volumeUsdc: 4_210 },
      ],
    },
    {
      slug: "beyonce-tour-highest-grossing-2026",
      question: "Will Beyoncé's 2026 tour finish as highest-grossing of the year?",
      description: "Resolves YES if Beyoncé's 2026 tour records the year's highest gross box-office per Pollstar's year-end Top 100 Worldwide Tours summary.",
      imageUrl: null,
      category: "ENTERTAINMENT",
      marketType: "BINARY",
      closesInDays: 215,
      resolvesInDays: 230,
      volumeUsdc: 3_100,
      betCount: 36,
      liquidityUsdc: 5_500,
      outcomes: [
        { label: "Yes", order: 0, currentPrice: 0.51, volumeUsdc: 1_550 },
        { label: "No", order: 1, currentPrice: 0.49, volumeUsdc: 1_550 },
      ],
    },
    {
      slug: "indie-best-picture-2027",
      question: "Will an indie / sub-$10M-budget film win Best Picture at the 2027 Oscars?",
      description: "Resolves YES if the film that wins Best Picture at the 2027 Academy Awards had a production budget under $10M USD (per IMDb / Variety budget reporting).",
      imageUrl: null,
      category: "ENTERTAINMENT",
      marketType: "BINARY",
      closesInDays: 270,
      resolvesInDays: 295,
      volumeUsdc: 870,
      betCount: 11,
      liquidityUsdc: 2_400,
      outcomes: [
        { label: "Yes", order: 0, currentPrice: 0.31, volumeUsdc: 270 },
        { label: "No", order: 1, currentPrice: 0.69, volumeUsdc: 600 },
      ],
    },
    {
      slug: "lakers-make-playoffs-2026",
      question: "Will the LA Lakers make the 2026 NBA Playoffs?",
      description: "Resolves YES if the Los Angeles Lakers qualify for the 2026 NBA Playoffs (top-8 in the Western Conference + Play-In tournament winners count).",
      imageUrl: null,
      category: "SPORTS",
      marketType: "BINARY",
      closesInDays: 15,
      resolvesInDays: 17,
      volumeUsdc: 6_800,
      betCount: 73,
      liquidityUsdc: 9_200,
      outcomes: [
        { label: "Yes", order: 0, currentPrice: 0.74, volumeUsdc: 5_000 },
        { label: "No", order: 1, currentPrice: 0.26, volumeUsdc: 1_800 },
      ],
    },
    {
      slug: "viral-meme-coin-by-summer",
      question: "Will any new Pump.Max launch cross $500M FDV before summer?",
      description: "Resolves YES if any token launched via the Pump.Max presale machinery reaches a $500,000,000 USDC fully-diluted valuation at any time before 23:59 UTC on June 21, 2026.",
      imageUrl: null,
      category: "CRYPTO",
      marketType: "BINARY",
      closesInDays: 36,
      resolvesInDays: 36,
      volumeUsdc: 11_600,
      betCount: 89,
      liquidityUsdc: 17_500,
      outcomes: [
        { label: "Yes", order: 0, currentPrice: 0.44, volumeUsdc: 5_100 },
        { label: "No", order: 1, currentPrice: 0.56, volumeUsdc: 6_500 },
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
      // PRESENTATION FIELDS ONLY on an existing row. The lifecycle
      // (status / closesAt / resolvesAt) and the accumulated counters
      // (volumeUsdc / betCount / liquidityUsdc) are deliberately absent
      // here: this seed is also run ad-hoc against a drifted DB (see the
      // file header), where rewriting them re-OPENS markets that have
      // since CLOSED or RESOLVED — destroying settlement state — and
      // replaces accumulated bet volume with demo numbers. Idempotent has
      // to mean data-preserving, not "reset to the fixture". A fresh DB
      // still gets every value: that is what the `create` branch is for.
      update: {
        question: m.question,
        description: m.description,
        imageUrl: m.imageUrl,
        category: m.category,
        marketType: m.marketType,
      },
      select: { id: true, status: true },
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
        // Labels/branding refresh; currentPrice and volumeUsdc do NOT —
        // they are live trading state written by the bet route, and the
        // same-run market row above no longer resets its counters either.
        update: {
          label: o.label,
          sportsTeamName: o.sportsTeamName,
          sportsTeamLogoUrl: o.sportsTeamLogoUrl ?? null,
          sportsTeamColorHex: o.sportsTeamColorHex,
        },
        select: { id: true },
      });

      // Seed a procedural price history per outcome so the card mini
      // chart has a realistic-looking line instead of a flat segment
      // anchored on a single t0 point.
      //
      // Idempotency guard: we backfill history when the outcome has
      // FEWER than HISTORY_LOW_WATERMARK snapshots — this covers two
      // cases:
      //   (a) brand-new outcome (0 snapshots) → walk fresh history.
      //   (b) outcome left over from an earlier seed run that only
      //       wrote a single t0 snapshot under the old guard → wipe
      //       the stale single point and walk fresh history. Without
      //       (b), the original 8 markets render as flat lines while
      //       the markets added in slice 4A look correctly volatile.
      //
      // Real bet snapshots accumulate to dozens within minutes (the
      // bet route writes one per fill), so a healthy market with
      // real activity is far above the watermark — we don't disturb
      // outcomes that have real history behind them.
      //
      // OPEN only. The walk ends at "now" at the fixture's price, which
      // is a lie about a market that has already CLOSED or RESOLVED —
      // and on a re-run against a drifted DB it would overwrite the tail
      // of history that settlement was decided on.
      const HISTORY_LOW_WATERMARK = 10;
      const existingSnapshots = await prisma.predictionPriceSnapshot.count({
        where: { outcomeId: outcome.id },
      });
      if (
        market.status === "OPEN" &&
        existingSnapshots < HISTORY_LOW_WATERMARK
      ) {
        if (existingSnapshots > 0) {
          await prisma.predictionPriceSnapshot.deleteMany({
            where: { outcomeId: outcome.id },
          });
        }
        const history = generateRealisticPriceHistory(
          o.currentPrice,
          /* hoursBack */ 24,
          /* points */ 60
        );
        // Approximate volume per snapshot. Total volume is divided
        // across points so the chart's optional volume axis (and the
        // /open route's bundled chartSeries) stay sane. Volume per
        // tick is tiny — the cumulative outcome volume on the
        // PredictionOutcome row remains the source of truth.
        const perTickVolume = o.volumeUsdc / history.length;
        await prisma.predictionPriceSnapshot.createMany({
          data: history.map((h) => ({
            marketId: market.id,
            outcomeId: outcome.id,
            price: h.price,
            volumeUsdc: perTickVolume,
            capturedAt: h.capturedAt,
          })),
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
