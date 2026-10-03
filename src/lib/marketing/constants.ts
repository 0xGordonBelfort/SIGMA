// Marketing allocation + X engagement — shared constants.
//
// ISOMORPHIC. Imported by the create form (slider bounds, helper copy), the
// leaderboard panel (refresh line, threshold copy), the poll route, the sell
// path's tax quote and the on-chain encoders, so nothing here may pull in
// Prisma, node:crypto or anything server-only.
//
// The program-side numbers mirror programs/sigma-marketing/src/constants.rs and
// programs/sigma-paperhands/src/constants.rs. The programs are the authority:
// they refuse out-of-range arguments and out-of-window transfers on chain, and
// these copies exist so the client can refuse — or quote a tax — BEFORE asking
// the user to sign (a rejected simulation is a worse UX than a disabled button
// or a stated fee). Move both sides in the same commit.

/**
 * Engagement tier weights. The brief ranks "comments highest, replies second,
 * reposts third, likes lowest". X exposes no separate comment metric, so:
 *   comments = quote posts (quote_count), replies = reply_count,
 *   reposts  = retweet_count,             likes   = like_count.
 * Recorded as open decision §11.5 in docs/MARKETING_ALLOCATION_SPEC.md.
 */
export const X_TIER_WEIGHTS = { quote: 4, reply: 3, repost: 2, like: 1 } as const;

/** Points are decimals off chain (even splits across tickers); the merkle leaf
 *  carries `Math.round(points × SCORE_SCALE)` as a u64 so the chain never sees
 *  a fraction. 1000 keeps three decimals, more than the split ever produces. */
export const SCORE_SCALE = 1000;

/** mirrors sigma_marketing::MAX_ALLOCATION_BPS — the founder's slider stops at 20%. */
export const MAX_ALLOCATION_BPS = 2000;
/** mirrors sigma_marketing::BPS_DENOMINATOR (and sigma_paperhands::BPS). */
export const BPS_DENOMINATOR = 10_000;

// Program CONSTANTS in v2, not create-time arguments: the launchpad's
// `create_launch_marketing` CPIs `init_allocation` with only the bps, and the
// program stamps these defaults. A campaign that wants different numbers needs
// a program change, which is deliberate — the leaderboard copy quotes them.
/** mirrors sigma_marketing::DEFAULT_WALLET_CAP_BPS — no wallet takes more than 5% of the bucket. */
export const DEFAULT_WALLET_CAP_BPS = 500;
/** mirrors sigma_marketing::DEFAULT_THRESHOLD_WALLETS — unique wallets with points before claims open. */
export const DEFAULT_THRESHOLD_WALLETS = 100;

/** mirrors sigma_marketing::CLAIM_WINDOW_SECONDS — the threshold must be met
 *  before `launch_at + this`; publish_snapshot is refused after it. */
export const CLAIM_WINDOW_SECS = 7 * 86_400;
/** mirrors sigma_marketing::CLAIM_GRACE_SECONDS — with the threshold met,
 *  claims stay payable this long after claim_end; then sweep may run. */
export const CLAIM_GRACE_SECS = 7 * 86_400;

// ── Paper-hands tax (programs/sigma-paperhands) ──
/** mirrors TAX_PERIOD_SECONDS in BOTH crates — the hook measures outflows only
 *  until `launch_at + this` (inclusive end: `now == tax_end` is free). */
export const TAX_PERIOD_SECS = 7 * 86_400;
/** mirrors sigma_paperhands::WINDOW_SECONDS — rolling, re-anchored by every
 *  outflow; a window with no outflow for this long resets. */
export const PAPERHANDS_WINDOW_SECS = 86_400;
/** mirrors sigma_paperhands::FREE_BPS — 20% of the wallet's CLAIMED amount
 *  may leave per window untaxed. Curve and AMM buys never count. */
export const PAPERHANDS_FREE_BPS = 2000;
/** mirrors sigma_paperhands::TAX_BPS — 33% of the excess, rounded UP, paid in
 *  the launch token to the founder. */
export const PAPERHANDS_TAX_BPS = 3300;

/** Merkle domain separators (§2.5). A leaf hash and a node hash can never
 *  collide because their first byte differs. Same bytes on both chains. */
export const MERKLE_LEAF_PREFIX = 0x00;
export const MERKLE_NODE_PREFIX = 0x01;

/** The daily poll STARTS at 7 PM Eastern — wall-clock, so DST moves the UTC hour. */
export const POLL_HOUR_EASTERN = 19;
/** …and CONTINUES hourly through the 11 PM hour while any eligible account is
 *  still unread since that day's 7 PM start (settled 2026-10-02, spec §11.5).
 *  Five runs × MAX_ACCOUNTS_PER_RUN (200) = up to ≈1,000 accounts a day on
 *  the existing cron route and its 300 s budget — no worker, no new
 *  infrastructure. An upper bound, not a measurement: a run with long
 *  timelines stops at its time budget short of 200. Past the ceiling the
 *  day's snapshot is never published (a partial pie is worse than a late
 *  one), and the 11 PM run's `accountsRemaining` is the honest shortfall —
 *  the real number — that says a worker is due. */
export const POLL_LAST_HOUR_EASTERN = 23;

/** Ceiling on ONE X request — a timeline page or a token refresh — in wall
 *  clock. The poll's account phase ends at a deadline checked between
 *  accounts and between pages, but a request already in flight cannot see
 *  it, and Node's fetch waits 300 s for headers that never come: longer than
 *  the cron route lives, so one hung call would take the recount and the
 *  snapshot step down with it. With this bound the phase overruns its
 *  deadline by one request at most (two, when a 401's refresh is behind
 *  it), and the route's guard budgets for exactly that. X answers in well
 *  under two seconds; a call this slow is held for the next hour like a 5xx. */
export const X_REQUEST_TIMEOUT_MS = 15_000;

/** Read-only. `offline.access` is what yields a refresh token so the daily
 *  poll keeps working after the 2-hour access token expires. */
export const X_OAUTH_SCOPES = ["tweet.read", "users.read", "offline.access"] as const;
