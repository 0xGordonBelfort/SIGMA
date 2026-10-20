// Phase 2 rendering fixture — HOW A REPOSTED TOKEN / MARKET LOOKS.
//
// ⚠️ THESE ARE INVENTED POSTS BY INVENTED USERS ("Caller 1" / @caller_1 …).
// They exist only so the Q-card rendering can be SEEN. They are not, and must
// never become, feed content.
//
// GATING (2026-08-01). This file used to export the fixture array raw, with no
// reference to DEMO_MODE anywhere in it — the gate lived only at one call site
// (FeedTabs' `seededForYou`), and a second call site (the /preview dev route)
// spread it unconditionally. An ungated export is one careless import away
// from putting "Caller 1" into the real timeline, so the gate now lives HERE,
// on the export the app is allowed to touch:
//
//   demoQCards(demo)    — app-facing. EMPTY unless the viewer's demo switch
//                         (`demo`, REQUIRED) is on. Import this anywhere;
//                         with the switch off it can only ever contribute
//                         nothing, whether or not the call site remembers
//                         its own gate.
//   DEV_PREVIEW_QCARDS  — the rows themselves, for the two DEV-ONLY routes
//                         that `notFound()` outside `next dev`
//                         (/preview?view=foryou and /cue-card-review). The
//                         name is the warning: if you are importing this from
//                         a route a user can reach, you are doing it wrong.
//
// With the switch off the real For You timeline therefore shows
// ONLY real posts — and a token Q-card renders its callout header only when a
// real Callout row backs it. No callouts, no header, no filler.
//
// REMOVE this file entirely once the DB-backed path lands: a real Post carries
// a token mint / market slug and `shapePosts` hydrates quotedLaunch /
// quotedMarket server-side.

import type { PostCardData } from "@/components/post/PostCard";
import type { LivePredictionCardData } from "@/components/prediction-markets/LivePredictionCard";
import { FAKE_SIGMA_LAUNCHES } from "@/components/launchpad/fakeLaunches";
import { getPersonaByHandle } from "@/lib/mock-content";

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
const TS_4 = "2026-05-21T16:24:00.000Z";
const MARKET_CLOSES_AT = "2026-08-20T12:00:00.000Z";

// AUTHORS ARE THE SHARED PERSONAS, not "Caller 1"/"Caller 2".
//
// Two reasons, and the second one is functional rather than cosmetic:
//
//  1. Coherence. These same eight people are the feed posts, the live
//     spaces, the clips, the leaderboards and the callout board. A demo
//     that introduces a second, nameless cast on its very first screen
//     reads as broken.
//  2. The callout header only renders when the POST AUTHOR has a Callout
//     row on THIS mint — useTimelineCallout joins post.author.username to
//     the caller's handle (there is no Post→Callout key in the schema, and
//     the database is frozen). "@caller_2" is not a caller of anything, so
//     with placeholder authors the header could never appear. The handles
//     below are the FIRST caller seeded for each mint in mock-content's
//     MINT_CALLOUTS — change one and you must change the other.
const demoAuthor = (handle: string): PostCardData["author"] => {
  const p = getPersonaByHandle(handle);
  return {
    id: p?.id ?? `demo-user-${handle}`,
    username: p?.username ?? handle,
    displayName: p?.displayName ?? handle,
    avatarUrl: p?.avatarUrl ?? null,
    badges: p?.badges ?? [],
  };
};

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

// Order: quote-post of a token, plain repost of a token, a second token
// quote-post, quote-post of a prediction market.
//
// WHICH LAUNCHES, AND WHY IT MATTERS FOR THE CALLOUT HEADER: the header reads
// GET /api/callouts/by-mint, whose ?mint= must be base58 (32–44 chars, no
// 0 O I l), and the client skips the request for anything that isn't. Of the
// ten fixture launches only two carry mints that satisfy that — index 1
// (wif3…sigma) and index 2 (BoNk…sigma) — so those are the two rows that can
// ever demonstrate a callout header. Index 0 (GOAT, 45 chars) is kept exactly
// as it was and stands for the other half of the behaviour: a Q-card with no
// resolvable call, which correctly keeps the plain byline.
const DEMO_QCARD_ROWS: PostCardData[] = [
  {
    id: "demo-qcard-token-quote",
    body: "This one's about to run 🚀 calling it.",
    type: "TEXT",
    createdAt: TS_1,
    // GOAT: mint is 45 chars, so MINT_RE rejects it and no callout request
    // ever fires — this row stays the PLAIN-BYLINE half of the behaviour.
    author: demoAuthor("shippingdaily"),
    media: [],
    quotedLaunch: FAKE_SIGMA_LAUNCHES[0] ?? null,
  },
  {
    id: "demo-qcard-token-repost",
    // No body → a plain repost (just the Q-card, no quoter text).
    body: null,
    type: "TEXT",
    createdAt: TS_2,
    // WIF — @tobimakes is the first seeded caller on this mint, so this row
    // demonstrates the CALLOUT HEADER (called at $575M, now $1.84B → 3.2×).
    author: demoAuthor("tobimakes"),
    media: [],
    quotedLaunch: FAKE_SIGMA_LAUNCHES[1] ?? null,
  },
  {
    id: "demo-qcard-token-quote-2",
    body: "Still early. Size accordingly.",
    type: "TEXT",
    createdAt: TS_3,
    // BONK — @kirawave is the first seeded caller on this mint (called at
    // $455M, now $1.82B → 4.0×).
    author: demoAuthor("kirawave"),
    media: [],
    quotedLaunch: FAKE_SIGMA_LAUNCHES[2] ?? null,
  },
  {
    id: "demo-qcard-market-quote",
    body: "Locking in my position before this closes.",
    type: "TEXT",
    createdAt: TS_4,
    // The same market @ariascout's callout-board best call is on.
    author: demoAuthor("ariascout"),
    media: [],
    quotedMarket: DEMO_MARKET,
  },
];

/** DEV-ONLY. For the routes that hard-404 outside `next dev`. Never import
 *  this from anything a user can reach — use demoQCards(demo). */
export const DEV_PREVIEW_QCARDS: PostCardData[] = DEMO_QCARD_ROWS;

/** App-facing export — EMPTY unless the viewer's demo switch is on. See
 *  the gating note above. */
export function demoQCards(demo: boolean): PostCardData[] {
  return demo ? DEMO_QCARD_ROWS : [];
}
