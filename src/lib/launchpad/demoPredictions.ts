// demoPredictions — demo stand-in for the Sigma Terminal's Predictions
// tab (and the cue-card Prediction Markets grid).
//
// WHY: PredictionMarket is empty in this environment (frozen database), so
// getOpenPredictionMarkets() returns [] and the whole Predictions tab renders
// "No open markets yet. Suggested markets appear here once an admin approves
// them." — one of the seven Terminal tabs, blank.
//
// COHERENCE:
//   • Traders and market authors are the CANONICAL cohort from
//     src/lib/mock-content.ts — the same eight @handles the feed, the callout
//     board and the points leaderboard use. No parallel cast.
//   • Token markets reference tickers that actually exist on the board
//     (src/lib/launchpad/demoLaunches.ts), and their thresholds are stated
//     against that token's real fixture market cap — so "Will $POPCAT reclaim
//     $1B?" sits above the $940M the board prints, not below it.
//   • `demoCalloutLeaders()` in mock-content.ts publishes ONE market call for
//     @ariascout: "Will BTC hit $150K before 2026?" at 6×. That market is the
//     first row here so the board's claim can be opened and read.
//
// EMPTY unless the caller passes `demo` — the viewer's switch (getDemoMode()
// on the server, useDemoMode() on the client). Every consumer additionally
// only reaches this when its own query came back empty, so one real market
// beats the whole fixture.

import { PERSONAS, getPersonaByHandle } from "@/lib/mock-content";
import type {
  CardActivityPreview,
  CardChartSeries,
  CardTraderPreview,
  LivePredictionCardData,
} from "@/components/prediction-markets/LivePredictionCard";

/** One clock for the whole fixture so closesAt / createdAt / activity
 *  timestamps are internally consistent within a render. */
const NOW = Date.now();
const HOUR = 3_600_000;
const DAY = 24 * HOUR;

interface Spec {
  slug: string;
  question: string;
  category: string;
  /** YES price, 0..1. NO is 1 − this. */
  yes: number;
  /** Total matched volume, USDC. */
  volume: number;
  /** Days until close. */
  closesInDays: number;
  /** Age in days. */
  ageDays: number;
  /** Author handle — one of the canonical PERSONAS. */
  by: string;
  /** Diamond reward chip (PTS). */
  reward: number;
}

const SPECS: Spec[] = [
  // Referenced BY NAME on the callout leaderboard (@ariascout, 6×) — keep
  // this question string byte-identical to CALLOUT_RECORD in mock-content.ts.
  { slug: "btc-150k-before-2026",     question: "Will BTC hit $150K before 2026?",                         category: "Crypto",      yes: 0.62, volume: 412_800, closesInDays: 61,  ageDays: 24, by: "ariascout",     reward: 2_500 },
  { slug: "sol-500-q4",               question: "Will SOL close above $500 in Q4?",                        category: "Crypto",      yes: 0.41, volume: 288_400, closesInDays: 47,  ageDays: 19, by: "junodelta",     reward: 1_800 },
  { slug: "popcat-reclaims-1b",       question: "Will $POPCAT reclaim a $1B market cap this quarter?",     category: "Crypto",      yes: 0.34, volume: 164_200, closesInDays: 38,  ageDays: 12, by: "kirawave",      reward: 1_400 },
  { slug: "wif-new-ath",              question: "Will $WIF print a new all-time high before December?",    category: "Crypto",      yes: 0.28, volume: 201_600, closesInDays: 52,  ageDays: 16, by: "tobimakes",     reward: 1_600 },
  { slug: "sigma-100k-users",         question: "Will Sigma pass 100K daily active users this year?",      category: "Sigma",       yes: 0.71, volume: 96_400,  closesInDays: 88,  ageDays: 31, by: "shippingdaily", reward: 3_000 },
  { slug: "presale-nebl-fills",       question: "Will the $NEBL pre-sale fill its 1,000 SOL target?",      category: "Sigma",       yes: 0.83, volume: 74_900,  closesInDays: 4,   ageDays: 3,  by: "leofounder",    reward: 900 },
  { slug: "eth-flips-2t",             question: "Will ETH market cap cross $2T before year end?",          category: "Crypto",      yes: 0.19, volume: 338_100, closesInDays: 74,  ageDays: 41, by: "junodelta",     reward: 2_100 },
  { slug: "fed-cuts-september",       question: "Will the Fed cut rates at the September meeting?",        category: "Economics",   yes: 0.57, volume: 522_700, closesInDays: 29,  ageDays: 22, by: "ariascout",     reward: 2_800 },
  { slug: "spx-new-high-oct",         question: "Will the S&P 500 set a new record close in October?",     category: "Economics",   yes: 0.66, volume: 187_300, closesInDays: 34,  ageDays: 14, by: "ronanmint",     reward: 1_200 },
  { slug: "openai-ships-agent-os",    question: "Will a major lab ship a consumer agent OS this year?",    category: "Technology",  yes: 0.45, volume: 143_800, closesInDays: 96,  ageDays: 27, by: "ashbuilds",     reward: 1_500 },
  { slug: "solana-etf-approved",      question: "Will a spot SOL ETF be approved before January?",         category: "Crypto",      yes: 0.52, volume: 604_200, closesInDays: 118, ageDays: 44, by: "kirawave",      reward: 3_400 },
  { slug: "goat-flips-bonk",          question: "Will $GOAT flip $BONK on market cap?",                    category: "Crypto",      yes: 0.23, volume: 128_500, closesInDays: 26,  ageDays: 9,  by: "tobimakes",     reward: 1_100 },
  { slug: "live-space-10k",           question: "Will a Sigma live space break 10K concurrent listeners?", category: "Sigma",       yes: 0.38, volume: 61_400,  closesInDays: 57,  ageDays: 18, by: "shippingdaily", reward: 800 },
  { slug: "memecoin-supercycle",      question: "Will total memecoin cap top $150B this cycle?",           category: "Crypto",      yes: 0.49, volume: 246_900, closesInDays: 82,  ageDays: 36, by: "leofounder",    reward: 1_900 },
  { slug: "sports-title-favorite",    question: "Will the preseason favorite win the title this season?",  category: "Sports",      yes: 0.31, volume: 158_700, closesInDays: 140, ageDays: 21, by: "ronanmint",     reward: 1_000 },
  { slug: "election-turnout-record",  question: "Will voter turnout set a modern record this cycle?",      category: "Geopolitics", yes: 0.44, volume: 273_500, closesInDays: 105, ageDays: 39, by: "ariascout",     reward: 2_200 },
];

/* ── Deterministic seeding (no Math.random, no per-render drift) ───── */

function seed(s: string, salt: number): number {
  let h = 2166136261 ^ salt;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0) / 0xffffffff;
}

function pick<T>(arr: readonly T[], s: string, salt: number): T {
  return arr[Math.floor(seed(s, salt) * arr.length) % arr.length];
}

const usd = (n: number) => n.toFixed(2);

/** A 24-point YES price walk that LANDS on the card's stated price, so the
 *  sparkline's last point and the odds LCD can never disagree. */
function series(slug: string, yes: number): CardChartSeries {
  const n = 24;
  const points = Array.from({ length: n }, (_, i) => {
    const drift = (i / (n - 1)) ** 1.4;
    const start = Math.max(0.06, Math.min(0.94, yes + (seed(slug, 3) - 0.5) * 0.34));
    const noise = (seed(slug, 40 + i) - 0.5) * 0.05;
    const p = i === n - 1 ? yes : start + (yes - start) * drift + noise;
    return {
      t: new Date(NOW - (n - 1 - i) * HOUR).toISOString(),
      price: Math.max(0.02, Math.min(0.98, p)).toFixed(4),
    };
  });
  return { outcomeId: `${slug}-yes`, label: "Yes", order: 0, points };
}

function traders(slug: string): CardTraderPreview[] {
  // Two distinct canonical personas per market, seeded off the slug.
  const a = pick(PERSONAS, slug, 11);
  const rest = PERSONAS.filter((p) => p.username !== a.username);
  const b = pick(rest, slug, 23);
  return [a, b].map((p, i) => ({
    username: p.username,
    avatarUrl: p.avatarUrl,
    side: (seed(slug, 31 + i) > 0.42 ? "YES" : "NO") as "YES" | "NO",
    stakeUsdc: usd(400 + seed(slug, 51 + i) * 7_600),
    pnlPct: Number(((seed(slug, 71 + i) - 0.35) * 180).toFixed(1)),
  }));
}

function activity(slug: string): CardActivityPreview[] {
  return [0, 1, 2].map((i) => {
    const p = pick(PERSONAS, slug, 101 + i * 7);
    return {
      username: p.username,
      avatarUrl: p.avatarUrl,
      side: (seed(slug, 131 + i) > 0.5 ? "YES" : "NO") as "YES" | "NO",
      stakeUsdc: usd(25 + seed(slug, 151 + i) * 940),
      createdAt: new Date(
        NOW - Math.round(4 + seed(slug, 171 + i) * 600) * 60_000
      ).toISOString(),
    };
  });
}

function toCard(spec: Spec, index: number): LivePredictionCardData {
  const author = getPersonaByHandle(spec.by);
  const yes = spec.yes;
  return {
    id: `demo-market-${spec.slug}`,
    slug: spec.slug,
    question: spec.question,
    imageUrl: null,
    category: spec.category,
    displayNumber: `#${1000 + index}`,
    diamondReward: spec.reward,
    heartCount: Math.round(60 + seed(spec.slug, 5) * 2_400),
    replyCount: Math.round(4 + seed(spec.slug, 6) * 180),
    repostCount: Math.round(2 + seed(spec.slug, 7) * 90),
    bookmarkCount: Math.round(1 + seed(spec.slug, 8) * 140),
    shareCount: Math.round(1 + seed(spec.slug, 9) * 70),
    createdBy: author
      ? {
          username: author.username,
          displayName: author.displayName,
          avatarUrl: author.avatarUrl,
        }
      : null,
    createdAt: new Date(NOW - spec.ageDays * DAY).toISOString(),
    marketType: "BINARY",
    closesAt: new Date(NOW + spec.closesInDays * DAY).toISOString(),
    volumeUsdc: usd(spec.volume),
    liquidityUsdc: usd(Math.round(spec.volume * (0.18 + seed(spec.slug, 13) * 0.22))),
    outcomes: [
      { id: `${spec.slug}-yes`, label: "Yes", currentPrice: yes.toFixed(4) },
      { id: `${spec.slug}-no`, label: "No", currentPrice: (1 - yes).toFixed(4) },
    ],
    topTraders: traders(spec.slug),
    recentActivity: activity(spec.slug),
    chartSeries: [series(spec.slug, yes)],
    // AMM markets — the parimutuel fields stay null so the cards route to the
    // existing bet modal rather than a wallet-signed on-chain sheet.
    engine: "AMM",
    currency: "USDC",
    escrowAddress: null,
    winningSide: null,
    voided: false,
  };
}

/** The demo market board, biggest volume first (the real feed's own order).
 *  EMPTY unless `demo`. */
export function demoPredictionMarkets(demo: boolean): LivePredictionCardData[] {
  if (!demo) return [];
  return SPECS.map(toCard).sort(
    (a, b) => Number(b.volumeUsdc) - Number(a.volumeUsdc)
  );
}

/** Real markets win, always. */
export function withDemoPredictionMarkets(
  real: LivePredictionCardData[],
  demo: boolean
): LivePredictionCardData[] {
  return real.length > 0 ? real : demoPredictionMarkets(demo);
}
