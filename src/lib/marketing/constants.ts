// Pre-launch marketing (the allocation) + X engagement — shared constants.
//
// ISOMORPHIC. Imported by the create form (slider bounds, helper copy), the
// leaderboard panel (refresh line, threshold copy), the poll route, the sell
// path's tax quote and the on-chain encoders, so nothing here may pull in
// Prisma, node:crypto or anything server-only.
//
// The program-side numbers mirror programs/sigma-launchpad/src/marketing
// (the allocation, launchpad-owned since the fee-split pivot) and
// programs/sigma-gold/src/paperhands.rs (the composite hook's paper-hands
// rule). sigma-marketing and sigma-paperhands are RETIRED. The programs are
// the authority:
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

/** The founder's slider stops at 20% (MarketingBpsOutOfRange above 2000). */
export const MAX_ALLOCATION_BPS = 2000;
/** Whole percents only: 1% steps of 100 bps, from 1% (P2). */
export const MIN_ALLOCATION_BPS = 100;
export const ALLOCATION_BPS_STEP = 100;
export const BPS_DENOMINATOR = 10_000;

/** wallet_cap_bps — no wallet takes more than 5% of the bucket (a program
 *  constant stamped at init; the leaderboard copy quotes it). */
export const DEFAULT_WALLET_CAP_BPS = 500;
/** Five real wallets per percent of the allocation (P3): the threshold is
 *  `(bps / 100) × 5`, computed at init — 1% → 5 … 20% → 100. */
export const THRESHOLD_WALLETS_PER_PERCENT = 5;
/** LEGACY: the flat 100 the retired program stamped (= the 20% case). Only
 *  the MarketingCampaign column default still carries it; every live reader
 *  derives the figure from the bps (`thresholdWalletsForBps`). */
export const DEFAULT_THRESHOLD_WALLETS = 100;
export function thresholdWalletsForBps(allocationBps: number): number {
  if (!Number.isInteger(allocationBps) || allocationBps <= 0) return 0;
  return Math.floor(allocationBps / ALLOCATION_BPS_STEP) * THRESHOLD_WALLETS_PER_PERCENT;
}

/** The airdrop window is CREATOR-CHOSEN now (P4): 24 hours to 21 days, default
 *  7 days — `MarketingAllocation.window_seconds`, `claim_end = launch_at +
 *  window`. MarketingWindowOutOfRange outside the bounds. */
export const CLAIM_WINDOW_MIN_SECS = 86_400;
export const CLAIM_WINDOW_MAX_SECS = 21 * 86_400;
export const CLAIM_WINDOW_DEFAULT_SECS = 7 * 86_400;
/** LEGACY name for the default window, kept for the one DB column default
 *  (`MarketingCampaign.claimWindowSecs`) that still spells it this way. */
export const CLAIM_WINDOW_SECS = CLAIM_WINDOW_DEFAULT_SECS;
/** The gate's names for the window bounds (mirrors sigma-launchpad::MARKETING_MIN/MAX_WINDOW_SECONDS). */
export const MARKETING_MIN_WINDOW_SECS = CLAIM_WINDOW_MIN_SECS;
export const MARKETING_MAX_WINDOW_SECS = CLAIM_WINDOW_MAX_SECS;
/** CLAIM_GRACE_SECONDS — with the threshold met, claims stay payable this
 *  long after claim_end; then anyone may settle (burn the remainder). */
export const CLAIM_GRACE_SECS = 7 * 86_400;

// ── Paper-hands tax (programs/sigma-gold/src/paperhands.rs — the composite hook) ──
/** TAX_PERIOD_SECONDS — the hook measures a claimant's outflows for this long
 *  after the wallet's FIRST CLAIM (`PaperHandsRow.first_claim_at`, O11);
 *  inclusive end: `now == first_claim_at + this` is free. */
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

// ── Pre-launch marketing's modes (founder, 2026-10-17;
//    docs/pre-launch-marketing-2026-10-17.md §3.3) — mirrors of
//    programs/sigma-launchpad/src/constants.rs, pinned by verify-marketing §6 ──

/** create_launch_split_v2's `marketing_mode` byte (mirrors
 *  sigma-launchpad::MARKETING_MODE_FARMED / MARKETING_MODE_CURATED). Open and
 *  Whitelist are both FARMED on chain; the gate decides which is enforced. */
export const MARKETING_MODE_FARMED = 0;
export const MARKETING_MODE_CURATED = 1;
/** A curated allocation's wallet cap — the whole bucket, so a slice is paid
 *  in full (mirrors sigma-launchpad::MARKETING_CURATED_WALLET_CAP_BPS). */
export const CURATED_WALLET_CAP_BPS = 10_000;
/** MarketingGate.mode (mirrors sigma-launchpad::MARKETING_GATE_OPEN / _WHITELIST). */
export const GATE_MODE_OPEN = 0;
export const GATE_MODE_WHITELIST = 1;
/** MarketingMember.status (mirrors sigma-launchpad::MARKETING_MEMBER_*). */
export const MEMBER_STATUS_CLEARED = 0;
export const MEMBER_STATUS_APPROVED = 1;
export const MEMBER_STATUS_REMOVED = 2;
/** The dashboard's (and the DB enum's) words for the member status, to the
 *  on-chain byte. */
export const MEMBER_STATUS_CODE = {
  CLEARED: MEMBER_STATUS_CLEARED,
  APPROVED: MEMBER_STATUS_APPROVED,
  REMOVED: MEMBER_STATUS_REMOVED,
} as const;

/** THE DEEPEST SNAPSHOT TREE THE SERVER PUBLISHES (§3.3 "Size"): depth 11 →
 *  2,048 leaves. A claim_marketing_v2 at this depth, with every account it
 *  carries (fourteen named, the composite hook's six) and the two
 *  compute-budget instructions the claim path adds, is the largest claim a
 *  wallet sends — verify-marketing §6d serialises exactly that transaction:
 *  1,222 of 1,232 bytes, so depth 12 (1,254) cannot be claimed at all. A
 *  deeper tree would publish leaves no wallet could claim, so the poll
 *  publishes the top MAX_SNAPSHOT_LEAVES by points (deterministic ties) and
 *  logs the cut. */
export const MAX_SNAPSHOT_PROOF_DEPTH = 11;
export const MAX_SNAPSHOT_LEAVES = 2 ** MAX_SNAPSHOT_PROOF_DEPTH;

/** set_marketing_member instructions per founder-signed transaction — the most
 *  that fit the 1,232-byte packet at the WORST case useSigma's send produces
 *  (the priority-fee instruction AND a sniper preset's tip transfer). Each
 *  write adds one 32-byte member key and a ~49-byte instruction; the
 *  allocation, the gate, the founder and the programs are shared. Measured
 *  and pinned by verify-marketing §6d, which serialises a chunk of exactly
 *  this many (1,165 bytes) and asserts one more would not fit (1,246). */
export const MEMBER_WRITES_PER_TX = 10;

/** Compute units for a claim: a sigma-gold CPI (the row is created on a first
 *  claim) plus a hooked transfer, two init_if_needed accounts and, since v2,
 *  two seed checks on the gate and the member. Set explicitly so a claim does
 *  not fail on the 200k default after the wallet prompt — the same ceiling the
 *  launch and useSigma's claim already use (MARKETING_LAUNCH_COMPUTE_UNITS).
 *  Not a measurement of the v2 path: the localnet suite runs it under 1,000,000. */
export const CLAIM_COMPUTE_UNITS = 600_000;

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

/** The grind pull's daily UTC hour (vercel.json `/api/grind/cron/pull`,
 *  pinned to this by verify-marketing §10b). OUTSIDE the poll's 23:00–04:00
 *  UTC window on both DST faces, so a hashtag snapshot never reads a board
 *  the pull is recomputing (2026-10-17; it ran at 03:00 UTC, the 11 PM EDT
 *  poll hour). 20:00 UTC is 4 PM EDT / 3 PM EST — the pull (≤ 300 s) is
 *  done hours before the first poll slot, and the day's posts up to then are
 *  in the snapshot. */
export const GRIND_PULL_UTC_HOUR = 20;

// ── What counts for a hashtag campaign (lib/grind/fairPlay.ts applies them,
//    the boards say them). Mild on purpose: an ordinary person on X meets all
//    three. ──

/** An X account counts once it is this many days old… */
export const MIN_ACCOUNT_AGE_DAYS = 30;
/** …and has this many followers. */
export const MIN_ACCOUNT_FOLLOWERS = 10;
/** A person's posts that count for one coin on one (UTC) day: the best ones. */
export const MAX_POSTS_A_DAY = 10;
