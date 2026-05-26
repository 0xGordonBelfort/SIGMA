// TEMPORARY — Phase 2 rendering demo.
//
// These are throwaway in-memory feed items so we can SEE how a
// reposted / quote-posted token or prediction market renders as a
// cue-card "Q-card" on the timeline (with MarketEngagementRow + its
// 📣 Call button). They are prepended to the For-You feed on the
// client only — nothing is persisted.
//
// REMOVE this file (and its import in ForYouFeed) once Phase 2's
// DB-backed path lands: a real Post will carry a token mint /
// market slug, and `shapePosts` will hydrate `quotedLaunch` /
// `quotedMarket` server-side.

import type { PostCardData } from "@/components/post/PostCard";
import type { LivePredictionCardData } from "@/components/prediction-markets/LivePredictionCard";
import { FAKE_SIGMA_LAUNCHES } from "@/components/launchpad/fakeLaunches";

// STATIC timestamps only — never Date.now()/new Date() here. This
// module is evaluated separately on the server and the client, so a
// runtime clock would freeze at different moments in each and the
// rendered relative-time strings ("2m" vs "4m") would diverge,
// causing a hydration mismatch. Hardcoded ISO literals render the
// exact same HTML on both sides. The values sit ~1 day in the past
// so formatRelative lands in a wide ("1d") bucket that can't flip
// between server render and client hydration.
const TS_1 = "2026-05-21T16:30:00.000Z";
const TS_2 = "2026-05-21T16:28:00.000Z";
const TS_3 = "2026-05-21T16:26:00.000Z";
const MARKET_CLOSES_AT = "2026-08-20T12:00:00.000Z";

const demoAuthor = (n: number) => ({
  id: `demo-user-${n}`,
  username: `caller_${n}`,
  displayName: `Caller ${n}`,
  avatarUrl: null,
  badges: [],
});

// A minimal BINARY prediction market so the market Q-card has data
// to render without a DB round-trip.
const DEMO_MARKET: LivePredictionCardData = {
  id: "demo-market-1",
  slug: "demo-btc-150k-before-2026",
  question: "Will BTC hit $150K before 2026?",
  imageUrl: null,
  category: "CRYPTO",
  displayNumber: "#1042",
  diamondReward: 250,
  heartCount: 1280,
  replyCount: 0,
  repostCount: 0,
  bookmarkCount: 0,
  shareCount: 0,
  marketType: "BINARY",
  closesAt: MARKET_CLOSES_AT,
  volumeUsdc: "284500",
  liquidityUsdc: "50000",
  outcomes: [
    { id: "yes", label: "Yes", currentPrice: "0.62" },
    { id: "no", label: "No", currentPrice: "0.38" },
  ],
  topTraders: [],
  recentActivity: [],
  chartSeries: [],
};

/** Prepended to the For-You feed so the Phase 2 Q-card rendering is
 *  visible. Order: quote-post of a token, plain repost of a token,
 *  quote-post of a prediction market. */
export const PHASE2_DEMO_QCARDS: PostCardData[] = [
  {
    id: "demo-qcard-token-quote",
    body: "This one's about to run 🚀 calling it.",
    type: "TEXT",
    createdAt: TS_1,
    author: demoAuthor(1),
    media: [],
    quotedLaunch: FAKE_SIGMA_LAUNCHES[0] ?? null,
  },
  {
    id: "demo-qcard-token-repost",
    // No body → a plain repost (just the Q-card, no quoter text).
    body: null,
    type: "TEXT",
    createdAt: TS_2,
    author: demoAuthor(2),
    media: [],
    quotedLaunch: FAKE_SIGMA_LAUNCHES[1] ?? null,
  },
  {
    id: "demo-qcard-market-quote",
    body: "Locking in my position before this closes.",
    type: "TEXT",
    createdAt: TS_3,
    author: demoAuthor(3),
    media: [],
    quotedMarket: DEMO_MARKET,
  },
];
