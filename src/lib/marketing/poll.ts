// The 7 PM Eastern run: X timelines → post scores → per-campaign totals →
// merkle snapshot → publish_snapshot.
//
// ONE DAY, UP TO FIVE RUNS (settled 2026-10-02, spec §11.5). The day STARTS
// at 7 PM Eastern and CONTINUES at 8, 9, 10 and 11 PM while any eligible
// account has not been read since that day's 7 PM start (`lastPolledAt IS
// NULL OR lastPolledAt < todaysPollStart(now)`). Each run reads at most
// MAX_ACCOUNTS_PER_RUN inside the route's budget, so a day covers ≈1,000
// linked accounts on the cron we already have. A continuation hour with
// nothing left answers POLL_COMPLETE after ONE count; any other hour answers
// NOT_7PM_ET with no database read at all. `accountsRemaining` is re-counted
// from the database after the account phase, and the snapshot step runs ONLY
// when it is zero: `claim` pays the whole entitlement at once, so a pie cut
// before every account was read would overstate the shares of those already
// in it, and the larger snapshot that follows cannot claw anything back. A
// recount that FAILS is not a zero: the step defers on that too
// (`recountFailed`), because this run's own arithmetic cannot see a held
// row. A partial day is therefore never published; the 11 PM run's
// remaining count is the honest shortfall and the signal to move the poll
// to a worker. The one thing the 11 PM run decides differently (HOLDS ARE
// FOR THE CONTINUATION HOURS ONLY, below): an account a retry might still
// read is held at 8, 9 and 10 PM and MARKED at 11, so one account that
// fails every hour cannot keep every campaign's snapshot waiting past the
// day.
//
// SERVER-ONLY. Structured as PURE PLANNING + THIN IO on purpose:
//   • planAccountFetches / planPostScores / planSnapshotLeaves / decideSnapshot
//     take plain data and return plain data. scripts/verify-marketing.ts pins
//     them without a network or a database.
//   • `PollIo` is every side effect the run performs, as an interface.
//     `defaultPollIo()` is the Prisma + X API + RPC implementation and is
//     dynamically imported, so importing this module loads no Prisma client;
//     the gate runs `runMarketingPoll` end to end against a stub.
//
// FAILURE BUDGET — one bad account or campaign must not cost the others:
// every per-row step is wrapped, the error lands on the row (lastPollError)
// and in the summary, and the loop continues. Whether the row is also MARKED
// read depends on whether a retry could change the answer
// (isTransientPollFailure): a 5xx from X or a dropped connection holds the
// account for the next continuation hour, exactly like a 429 with nothing
// fetched; a 4xx (re-link, suspended, gone) marks it, because no hour will
// read it until a person acts. The one thing that DOES throw is the first
// database read — the continuation hour's count, or loadCampaigns: an
// unreachable database must surface as the route's 500, never as a 200 with
// zero accounts (scripts/verify-cron-db-honesty.ts).
//
// HOLDS ARE FOR THE CONTINUATION HOURS ONLY (settled 2026-10-02). A hold is
// a bet that a later hour of the SAME day will read the account. At 8, 9
// and 10 PM the bet is cheap: the next hour retries, the snapshot waits an
// hour. At 11 PM there is no next hour, and a hold becomes a veto: one
// account that fails every hour — a timeline X 5xxs persistently, a Prisma
// write that rejects that one account's posts, a user token whose bucket is
// empty all evening — would keep `accountsRemaining` above zero at every
// 11 PM, and NO campaign would publish a snapshot again. One poison account
// must not hold every campaign hostage. So at the day's last hour
// (isLastPollHour) a transient failure and a 429 with nothing fetched MARK
// the account read-with-error instead: lastPolledAt = now, lastPollError
// says it was marked at the last hour, the day completes, the snapshot step
// runs. The partiality this admits is bounded and self-healing — one
// account's one day of posts, and its since_id cursor did not move, so
// tomorrow's read catches them up: delayed, never lost. It is NOT the
// ceiling rule: an account the budget never reached, or the deadline cut
// mid-walk, stays unread at 11 PM and the day's snapshot is deferred — that
// shortfall is the worker signal, and it is meant to show. Decided on the
// hour of `now`, never on `force`: a forced run at 11 PM marks the same.
//
// HONESTY RULES BAKED IN
//   • A post counts toward a campaign only from the campaign's registration
//     onward — "registration is what makes pre-launch posts count" (§1.1), so
//     a post from before anyone registered the ticker does not.
//   • A snapshot whose root equals the one already on chain is not re-written
//     and not re-published: nothing moved, and a tx would only bump the
//     on-chain version for no reason.
//   • No authority key → snapshot rows are written, `publishedTx` stays null,
//     the summary says so. Nothing ever claims a publish that did not happen.
//   • The since_id cursor always advances (the new-post stream never stalls),
//     but a walk cut short by a 429, the page cap or the account deadline
//     leaves a HOLE below page 1's oldest post. The hole is recorded on the
//     row (pollGapSinceId / pollGapUntilId) and backfilled with until_id on
//     later runs — never silently skipped. A deadline cut also HOLDS the row
//     (mark withheld): the day has not read it, so the next hour resumes it
//     and the snapshot waits — at 11 PM too, unlike a failure a retry could
//     fix (HOLDS ARE FOR THE CONTINUATION HOURS ONLY): the budget's
//     shortfall is the worker signal and must stay visible.
//   • A post that is no longer on the timeline (deleted at X) stops scoring:
//     once a refresh pass has walked a window, stored posts inside it that the
//     refetch did not return are removed. A post still present but no longer
//     naming an eligible ticker (edited) loses its active-campaign scores.
//   • A CLOSED campaign is frozen, not forgotten: it stays in the divisor of a
//     post that named it inside its window, so a neighbour closing never
//     inflates the campaigns still running, and its own XPostScore rows are
//     never rewritten or deleted.
//   • An allocation on chain whose founder is not one of the registered
//     creator's wallets, or whose bps differ from the registration, is NOT
//     adopted: no FUNDED status, no leaves, no publish — an error names it.
//     In v2 the launchpad stamps founder = creator and the bps it was given,
//     so this cannot trip for a Sigma launch; it stays as defense, because
//     the rule is cheap and the failure it guards (sweeping a stranger's
//     bucket to the wrong wallet) is not.
//   • Publishing stops at claim_end (the program refuses SnapshotClosed); the
//     campaign is CLOSED once swept or once claim_end + grace has passed.
//     Between the two the poll only reconciles — claims are still being paid
//     against the last root, and a new root would be refused anyway.
//   • Robinhood campaigns are skipped as EVM_DEFERRED (spec §3): no contract
//     exists, so "not funded" would be the wrong word.
//   • A snapshot row whose root the chain already holds but whose publish was
//     never recorded (confirmation timeout, DB error after the send) is
//     reconciled from the chain's own history, with the real signature only.
//
// PRE-LAUNCH MARKETING (founder, 2026-10-17; docs/pre-launch-marketing-
// 2026-10-17.md §3.5, revision 2 — THE CHAIN IS THE AUTHORITY ON MEMBERSHIP
// AND MODE). Three kinds of campaign now share this run:
//   • LEGACY TICKER rows (no hashtag): everything above, unchanged — scored by
//     whole-word ticker match from the linked accounts' timelines, and their
//     snapshot waits on the account recount (the partial-pie rule).
//   • HASHTAG campaigns (Open / Whitelist): scored from GrindScore, which the
//     grind pull (/api/grind/cron/pull) recomputes per tag. They do NOT wait
//     on the account recount — that says nothing about GrindScore — but on
//     the grind pull being COMPLETE for the tag (lastPulledAt at or after the
//     latest scheduled pull start, lastCursor null): a board cut mid-pull is
//     the same partial pie, and claims cannot be clawed back.
//   • FOUNDER-CURATED: never published by the server — the program refuses
//     the authority's publish (MarketingCuratedFounderPublish, 6100); the
//     founder signs its own slices. The run still discovers, and settles.
// For the farmed modes `MarketingCampaign.mode` is the founder's INTENT and
// the allocation's MarketingGate is the ENFORCED mode; a snapshot is
// published only when they agree (else GATE_NOT_ON_CHAIN / GATE_MODE_DRIFT,
// named in the summary). planModeLeaves turns scores into leaves per mode —
// the founder set excluded (allocation.founder ∪ every wallet of the
// creator), members REMOVED on chain excluded in Open, only members APPROVED
// on chain paid in Whitelist — and caps the tree at MAX_SNAPSHOT_LEAVES (a
// deeper proof cannot fit a claim transaction). The published total_points
// never shrinks (the program's snapshot_monotonic): max(Σ leaves, on-chain
// total), so a share pruned after a publish burns at settle. And the SETTLE
// KEEPER sends settle_marketing for every adopted allocation the program
// would let burn, so "that allocation burns and supply reverts to one
// billion" happens without anyone pressing a button.
//
// THE PULL PUBLISHES TOO (review [2], 2026-10-17). The grind pull runs once a
// day at GRIND_PULL_UTC_HOUR (X_AUTHORIZATION_SPEC §5.3 — "Answer 1 fixes the
// cadence at 24h", a founder decision), and this poll at 7 PM Eastern. A 24 h
// window registered between the two contained a pull of its tag only at its
// very end and a poll only after it closed, so it was never snapshotted and
// always burned. So the pull walks the tags whose run it is the LAST CHANCE
// for first (grindPullOrder; the rest round-robin), lands each tag's board as
// soon as its own walk ends, and for a last-chance tag runs THIS FILE's
// snapshot step for that one campaign right then (runTagSnapshot —
// snapshotCampaign itself: the same adoption, gate, completeness, planner,
// floor, cap and settle keeper, never a second implementation); every other
// finished tag is published after the walk phase while the run has time,
// and the 7 PM run is its second chance. Every window then holds its
// last-chance pull followed by its publish. lastGrindPullBefore and
// scripts/verify-marketing.ts §10 carry the arithmetic, including the one
// gap a daily cadence cannot close; planGrindWalk / settleGrindWalk carry
// what "complete" means for a tag and the per-tag daily ceiling.
//
// FOUNDER-CURATED RECORDS (review [6]). The founder's own publish is recorded
// by creator-authenticated requests; one that lagged the chain left published
// slices with no proof to serve. So every run reconciles every adopted
// curated allocation (io.reconcileCurated — preLaunchServer's reconcileCurated,
// the same rule the dashboard's GET runs).

import "server-only";
import {
  CLAIM_GRACE_SECS,
  CURATED_WALLET_CAP_BPS,
  DEFAULT_WALLET_CAP_BPS,
  MAX_SNAPSHOT_LEAVES,
  POLL_LAST_HOUR_EASTERN,
  thresholdWalletsForBps,
} from "@/lib/marketing/constants";
import { easternHour, isPollHourEastern, isSevenPmEastern, todaysPollStart } from "@/lib/marketing/eastern";
import { findTickers } from "@/lib/marketing/tickerMatch";
import { millipointsFromDecimalString, postPoints, splitAcross } from "@/lib/marketing/scoring";
import { buildTree, leafEvm, leafSolana, toHex } from "@/lib/marketing/merkle";
import type {
  MarketingCampaignStatus,
  MarketingChain,
  MarketingGateMode,
  MarketingMemberStatus,
  MerkleLeaf,
  XPostKind,
} from "@/lib/marketing/types";
// Type-only: launchSplit's runtime imports (fees, the quote registry) must not
// enter this module's static graph — the gate imports the planners bare.
import type { MarketingMode } from "@/lib/solana/launchSplit";
import type { EngagementMetrics } from "@/lib/marketing/types";
import { XApiError } from "@/lib/marketing/x/api";
import type { FetchUserPostsArgs, FetchUserPostsResult, XFetchedPost } from "@/lib/marketing/x/api";

/* ── Tunables ────────────────────────────────────────────────────────── */

/** Accounts per run. Ordered lastPolledAt ASC NULLS FIRST, so the ones left
 *  over go first in the next hour's continuation run (and, past 11 PM, first
 *  tomorrow) — the cap bounds the route's runtime (maxDuration 300 s)
 *  without starving anyone permanently. Five runs a day × this = the ≈1,000
 *  daily ceiling (POLL_LAST_HOUR_EASTERN). */
export const MAX_ACCOUNTS_PER_RUN = 200;
/** New-post fetch (since_id or first-run start_time): 10 pages = 1,000 posts. */
export const MAX_PAGES_NEW = 10;
/** Metrics refresh over the trailing window: 3 pages = 300 posts (§5.9.3). */
export const MAX_PAGES_REFRESH = 3;
export const REFRESH_WINDOW_SECS = 30 * 86_400;
/** The user-timeline limit is per USER token, so one account's 429 says
 *  nothing about the next. Three distinct tokens 429-ing with nothing fetched
 *  in a row is the APP bucket, and the run stops. */
export const MAX_CONSECUTIVE_RATE_LIMITS = 3;
/** Wall-clock budget for the account phase. The route has 300 s; the recount
 *  and the snapshot step (one RPC read + at most one publish per campaign)
 *  must always get their turn, so no new account — and, inside an account,
 *  no new timeline page — is started past this point. fetchUserPosts gets
 *  the deadline and bounds every request (X_REQUEST_TIMEOUT_MS), so the
 *  phase overruns it by a request or two at most, never by a hung call. The
 *  leftovers go first in the next continuation hour (lastPolledAt ordering
 *  — they were never marked), and so does the account the deadline cut
 *  mid-walk: its pages are saved and its hole recorded, its mark withheld. */
export const ACCOUNT_PHASE_BUDGET_MS = 200_000;

/** The grind pull's daily UTC hour (vercel.json `/api/grind/cron/pull`,
 *  pinned to this by verify-marketing §10b). OUTSIDE the poll's 23:00–04:00
 *  UTC window on both DST faces, so a hashtag snapshot never reads a board
 *  the pull is recomputing (2026-10-17; it ran at 03:00 UTC, the 11 PM EDT
 *  poll hour). 20:00 UTC is 4 PM EDT / 3 PM EST — the pull (≤ 300 s) is
 *  done hours before the first poll slot, and the day's posts up to then are
 *  in the snapshot. */
export const GRIND_PULL_UTC_HOUR = 20;

/* ── Row shapes (what the IO layer hands the planners) ───────────────── */

export interface PollCampaign {
  id: string;
  ticker: string;
  /** SigmaChain slug as stored; only "solana" | "robinhood" can snapshot. */
  chain: string;
  mint: string | null;
  status: MarketingCampaignStatus;
  registeredAt: Date;
  /** What the founder registered; the on-chain allocation must match it. */
  allocationBps: number;
  /** The registering user, whose wallets the on-chain founder must be one
   *  of. Null for a campaign registered outside a founder session (Sigma's
   *  own), which only the publish authority may fund. */
  createdById: string | null;
  onchainAddress: string | null;
  launchAt: Date | null;
  /** Allocation.claim_end — the threshold deadline and the publish cutoff. */
  claimEnd: Date | null;
  /** Allocation.tax_end — informational here; the hook enforces it. */
  taxEnd: Date | null;
  lastSnapshotVersion: number;
  /** The campaign's hashtag (Open / Whitelist since 2026-10-17); null for a
   *  founder-curated campaign and for a legacy ticker row. */
  hashtag: string | null;
  /** The founder's INTENT (§3.5) — never the enforced mode, which is the
   *  allocation's gate on chain. A legacy row reads OPEN (the column's
   *  default), which is what it is. */
  mode: MarketingMode;
}

export interface PollAccount {
  id: string;
  userId: string;
  xUserId: string;
  handle: string;
  /** ENCRYPTED envelopes as stored; the IO layer decrypts. */
  accessToken: string;
  refreshToken: string | null;
  pollSinceId: string | null;
  /** The unwalked hole below the cursor — see planAccountFetches. */
  pollGapSinceId: string | null;
  pollGapUntilId: string | null;
  lastPolledAt: Date | null;
}

/** One post the run will persist, with its per-campaign split. */
export interface PlannedPost {
  id: string;
  kind: XPostKind;
  text: string;
  postedAt: Date;
  metrics: EngagementMetrics;
  tickers: string[];
  scores: Array<{ campaignId: string; points: number }>;
}

/** XEngagementScore row as the snapshot builder reads it. */
export interface ScoreRow {
  userId: string;
  /** Decimal(20,6) in its exact string form. */
  points: string;
}

export interface PlannedLeaf {
  wallet: string;
  userId: string | null;
  /** Millipoints. */
  points: bigint;
}

/** The chain-neutral subset of an allocation the snapshot step decides on
 *  (spec §2.2.2 names; a full AllocationAccount satisfies it). */
export interface AllocationView {
  founder: string;
  allocationBps: number;
  launchAt: bigint;
  claimEnd: bigint;
  taxEnd: bigint;
  /** Latched by a qualifying publish; the program pays claims only when set. */
  thresholdMet: boolean;
  /** Wallets in the last published snapshot. */
  participantCount: number;
  /** 64 hex chars, all zeros before the first publish. */
  snapshotRoot: string;
  snapshotVersion: number;
  swept: boolean;
  /** The last published denominator — the publish floor (snapshot_monotonic
   *  refuses a smaller one after the first publish). 0 before it. */
  totalPoints: bigint;
  /** (bps / 100) × 5 on a farmed allocation; 0 on a founder-curated one. */
  thresholdWallets: number;
  /** 500 on a farmed allocation; 10 000 on a founder-curated one. */
  walletCapBps: number;
  /** The program's own signal: threshold_wallets == 0. */
  curated: boolean;
  /** The vault's remainder was burned (settle_marketing). `swept` is its
   *  legacy alias; the two never diverge. */
  settled: boolean;
}

export interface AllocationRead {
  /** What MarketingCampaign.onchainAddress stores: the PDA (Solana) or the
   *  contract (EVM). */
  address: string;
  allocation: AllocationView;
}

/* ── Pure planning ───────────────────────────────────────────────────── */

export interface FetchPlan {
  sinceId: string | null;
  startTime: Date | null;
  maxPages: number;
  /** Only on the backfill plan: the exclusive upper bound of the hole. */
  untilId?: string | null;
}

/**
 * What to ask X for, per account:
 *  • first run (no cursor): everything since the earliest registration, so
 *    pre-launch posts are credited;
 *  • later runs: new posts since the cursor, PLUS a metrics refresh over the
 *    trailing 30 days with no since_id (engagement keeps accruing on old
 *    posts; the split is recomputed from fresh counts every day);
 *  • when a previous walk was cut short (pollGapUntilId set): a BACKFILL of
 *    the hole with until_id — bounded below by the gap's since_id, or by the
 *    earliest registration when the hole reaches the first run's floor.
 * The refresh never reaches before the earliest registration — posts from
 * before it can never score, so fetching them is wasted quota.
 */
export function planAccountFetches(
  account: Pick<PollAccount, "pollSinceId"> & Partial<Pick<PollAccount, "pollGapSinceId" | "pollGapUntilId">>,
  campaigns: ReadonlyArray<Pick<PollCampaign, "registeredAt">>,
  now: Date
): { primary: FetchPlan; refresh: FetchPlan | null; backfill: FetchPlan | null } {
  const earliest = campaigns.reduce<Date | null>(
    (min, c) => (min === null || c.registeredAt < min ? c.registeredAt : min),
    null
  );
  const backfill: FetchPlan | null = account.pollGapUntilId
    ? {
        sinceId: account.pollGapSinceId ?? null,
        startTime: account.pollGapSinceId ? null : earliest ?? now,
        untilId: account.pollGapUntilId,
        maxPages: MAX_PAGES_NEW,
      }
    : null;
  if (!account.pollSinceId) {
    return { primary: { sinceId: null, startTime: earliest ?? now, maxPages: MAX_PAGES_NEW }, refresh: null, backfill };
  }
  const windowStart = new Date(now.getTime() - REFRESH_WINDOW_SECS * 1000);
  const refreshStart = earliest && earliest > windowStart ? earliest : windowStart;
  return {
    primary: { sinceId: account.pollSinceId, startTime: null, maxPages: MAX_PAGES_NEW },
    refresh: { sinceId: null, startTime: refreshStart, maxPages: MAX_PAGES_REFRESH },
    backfill,
  };
}

type ScoringCampaign = Pick<PollCampaign, "id" | "ticker" | "registeredAt" | "status" | "claimEnd">;

/**
 * Posts → the rows to write. Takes ALL campaigns, closed ones included.
 *
 * A ticker counts in a post's DIVISOR when the post fell inside that
 * campaign's window: registered before the post went out, and (once the
 * allocation is known) before its claim_end — no snapshot can publish after
 * it, so a later post could never be paid. The divisor is therefore fixed at
 * post time and never
 * moves when a neighbour closes later — "listing every ticker is not a
 * multiplier" must not become "a neighbour closing is one". Score rows are
 * emitted only for divisor campaigns that are not CLOSED; a closed campaign's
 * rows are frozen by savePosts, never rewritten. A post whose divisor holds
 * only closed campaigns, or names nothing, is not persisted — the table holds
 * live campaign mentions, not a copy of every linked user's timeline.
 */
export function planPostScores(posts: ReadonlyArray<XFetchedPost>, campaigns: ReadonlyArray<ScoringCampaign>): PlannedPost[] {
  const byTicker = new Map<string, ScoringCampaign>();
  for (const c of campaigns) if (!byTicker.has(c.ticker)) byTicker.set(c.ticker, c);
  const tickers = [...byTicker.keys()];
  const out: PlannedPost[] = [];
  for (const p of posts) {
    const at = p.postedAt.getTime();
    const divisor = findTickers(p.text, tickers).filter((t) => {
      const c = byTicker.get(t);
      return !!c && at >= c.registeredAt.getTime() && (c.claimEnd === null || at < c.claimEnd.getTime());
    });
    const scored = divisor.filter((t) => byTicker.get(t)!.status !== "CLOSED");
    if (scored.length === 0) continue;
    const total = postPoints(p.metrics);
    const each = splitAcross(total, divisor.length);
    out.push({
      id: p.id,
      kind: p.kind,
      text: p.text,
      postedAt: p.postedAt,
      metrics: p.metrics,
      tickers: divisor,
      scores: scored.map((t) => ({ campaignId: byTicker.get(t)!.id, points: each })),
    });
  }
  return out;
}

/** Newer fetch wins on a duplicate id; order is irrelevant to the planner. */
export function mergeFetchedPosts(...batches: ReadonlyArray<ReadonlyArray<XFetchedPost>>): XFetchedPost[] {
  const byId = new Map<string, XFetchedPost>();
  for (const batch of batches) for (const p of batch) byId.set(p.id, p);
  return [...byId.values()];
}

/**
 * Score rows → leaves. Points become millipoints; a user with no wallet on
 * the chain has no leaf; a wallet shared by two users (one person, two Sigma
 * accounts) gets ONE leaf with the sum, because the tree refuses duplicate
 * wallets and the program pays per wallet anyway; zero-millipoint wallets
 * are dropped — the program refuses `points == 0` and a 0 leaf would be a
 * participant who can never claim.
 */
export function planSnapshotLeaves(
  scores: ReadonlyArray<ScoreRow>,
  wallets: ReadonlyMap<string, string>
): { leaves: PlannedLeaf[]; skippedNoWallet: number; skippedZero: number } {
  const byWallet = new Map<string, PlannedLeaf>();
  let skippedNoWallet = 0;
  let skippedZero = 0;
  for (const s of scores) {
    const wallet = wallets.get(s.userId);
    if (!wallet) {
      skippedNoWallet++;
      continue;
    }
    const mp = millipointsFromDecimalString(s.points);
    if (mp === 0n) {
      skippedZero++;
      continue;
    }
    const prev = byWallet.get(wallet);
    if (prev) {
      prev.points += mp;
      prev.userId = null; // shared wallet: no single owner to name
    } else {
      byWallet.set(wallet, { wallet, userId: s.userId, points: mp });
    }
  }
  return { leaves: [...byWallet.values()], skippedNoWallet, skippedZero };
}

/**
 * The number the next `publish_snapshot` would carry as `participant_count`:
 * one per payable wallet, after the planner drops wallet-less users and
 * merges users who share a wallet. The leaderboard counts THIS, not score
 * rows — the threshold the program latches is per wallet (spec §1), and a
 * board that counted users could say "100 / 100 wallets" while the chain
 * saw 96 and kept claims shut.
 */
export function countPayableWallets(
  scores: ReadonlyArray<ScoreRow>,
  wallets: ReadonlyMap<string, string>
): number {
  return planSnapshotLeaves(scores, wallets).leaves.length;
}

/* ── Pre-launch marketing: the mode planner (§3.5) ───────────────────── */

/** One member account as the chain holds it (readMarketingMembers). */
export interface ChainMember {
  wallet: string;
  status: MarketingMemberStatus;
}

export interface ModeLeavesInput {
  /** The ENFORCED mode, already checked against the intent (gateDrift). */
  mode: "OPEN" | "WHITELIST";
  scores: ReadonlyArray<ScoreRow>;
  /** userId → EVERY wallet of the user on the chain, in payout order (the
   *  first entry is the one resolveWalletForUser pays — campaigns.ts
   *  resolveWalletListsForUsers). */
  wallets: ReadonlyMap<string, readonly string[]>;
  /** The allocation's member accounts, read from chain. */
  members: ReadonlyArray<ChainMember>;
  /** The FOUNDER SET: allocation.founder ∪ every wallet of the creator. */
  founderWallets: ReadonlyArray<string>;
  chain: MarketingChain;
  /** The tree cap; MAX_SNAPSHOT_LEAVES unless a gate says otherwise. */
  maxLeaves?: number;
}

export interface ModeLeavesPlan {
  /** What the next publish carries — at most `maxLeaves`, top by points. */
  leaves: PlannedLeaf[];
  /** Payable wallets BEFORE the cap. `leaves.length` is the would-be
   *  participant_count; this is how many earned a leaf. */
  eligible: number;
  /** Payable wallets past the cap — earned, not published (§3.10 #12). */
  cut: number;
  /** Score rows (users) dropped, by why. */
  skipped: { noWallet: number; zero: number; removed: number; notApproved: number; founder: number };
}

function canonWallet(chain: MarketingChain, w: string): string {
  return chain === "solana" ? w.trim() : w.trim().toLowerCase();
}

/**
 * The 2,048-leaf cap (§3.3 "Size"): a claim_marketing_v2 at proof depth 12
 * does not fit Solana's 1,232-byte packet, so a deeper tree would publish
 * leaves nobody could claim. The top `max` by points are kept; ties break on
 * the wallet's canonical string, ascending, so the same scores always cut the
 * same wallets. Pure.
 */
export function capSnapshotLeaves(
  leaves: ReadonlyArray<PlannedLeaf>,
  max: number = MAX_SNAPSHOT_LEAVES
): { leaves: PlannedLeaf[]; cut: number } {
  if (leaves.length <= max) return { leaves: [...leaves], cut: 0 };
  const ranked = [...leaves].sort((a, b) =>
    a.points === b.points ? (a.wallet < b.wallet ? -1 : a.wallet > b.wallet ? 1 : 0) : a.points > b.points ? -1 : 1
  );
  return { leaves: ranked.slice(0, max), cut: ranked.length - max };
}

/**
 * Score rows → the leaves a FARMED snapshot pays, per mode (§3.5). Pure: the
 * poll, the board's participant count and the pre-launch dashboard's
 * would-be count all run this, so the three can never disagree with the
 * `participant_count` the chain latches the threshold on.
 *
 *   • OPEN — every scored user at their payout wallet, minus a user ANY of
 *     whose wallets is REMOVED on chain (the founder's prune; matching by any
 *     wallet means a primary changed after the removal cannot escape it),
 *     minus the founder set.
 *   • WHITELIST — only a user one of whose wallets is APPROVED on chain, paid
 *     at that wallet (the primary when it is approved, else the first
 *     approved in payout order); the founder set never. A member CLEARED or
 *     REMOVED is not approved. Whitelisted wallets still earn by posting —
 *     the list decides who CAN be paid, the board decides how much.
 *   • Either: a user who shares any wallet with the founder set is the
 *     founder's — O11 keeps the founder out of participant_count, and the
 *     program refuses only allocation.founder's claim, so the creator's other
 *     wallets are excluded here.
 * Then planSnapshotLeaves (millipoints, shared wallets merged, zeros dropped)
 * and the cap. Founder-curated never comes here: its leaves are the founder's
 * slices and the founder publishes them.
 */
export function planModeLeaves(input: ModeLeavesInput): ModeLeavesPlan {
  const canon = (w: string) => canonWallet(input.chain, w);
  const removed = new Set<string>();
  const approved = new Set<string>();
  for (const m of input.members) {
    if (m.status === "REMOVED") removed.add(canon(m.wallet));
    else if (m.status === "APPROVED") approved.add(canon(m.wallet));
  }
  const founder = new Set(input.founderWallets.map(canon));
  const skipped = { noWallet: 0, zero: 0, removed: 0, notApproved: 0, founder: 0 };
  const chosen = new Map<string, string>();
  const kept: ScoreRow[] = [];
  for (const s of input.scores) {
    const list = input.wallets.get(s.userId) ?? [];
    if (list.length === 0) {
      skipped.noWallet++;
      continue;
    }
    if (list.some((w) => founder.has(canon(w)))) {
      skipped.founder++;
      continue;
    }
    let payout: string | undefined;
    if (input.mode === "OPEN") {
      if (list.some((w) => removed.has(canon(w)))) {
        skipped.removed++;
        continue;
      }
      payout = list[0];
    } else {
      payout = list.find((w) => approved.has(canon(w)));
      if (!payout) {
        skipped.notApproved++;
        continue;
      }
    }
    chosen.set(s.userId, payout!);
    kept.push(s);
  }
  const planned = planSnapshotLeaves(kept, chosen);
  skipped.zero = planned.skippedZero;
  const capped = capSnapshotLeaves(planned.leaves, input.maxLeaves ?? MAX_SNAPSHOT_LEAVES);
  return { leaves: capped.leaves, eligible: planned.leaves.length, cut: capped.cut, skipped };
}

/** Intent vs enforced (§3.5): null when they agree, else why the publish
 *  waits. GATE_NOT_ON_CHAIN — the founder chose Whitelist but the chain still
 *  enforces Open (the list was never saved and switched on chain), so Open
 *  leaves would pay wallets the founder meant to exclude; GATE_MODE_DRIFT —
 *  the founder chose Open but the chain enforces a whitelist, so Open leaves
 *  would fail every unlisted claim and burn their shares into a floored
 *  denominator. A gate that is absent is OPEN at version 0. */
export function gateDrift(
  intent: MarketingMode,
  gate: { mode: MarketingGateMode } | null
): null | "GATE_NOT_ON_CHAIN" | "GATE_MODE_DRIFT" {
  if (intent === "CURATED") return null;
  const enforced: MarketingGateMode = gate?.mode ?? "OPEN";
  if (intent === "WHITELIST" && enforced !== "WHITELIST") return "GATE_NOT_ON_CHAIN";
  if (intent === "OPEN" && enforced !== "OPEN") return "GATE_MODE_DRIFT";
  return null;
}

/** The program's settle_allowed, mirrored (math.rs): the vault may burn at
 *  claim_end when the threshold was never met, or once the grace after it
 *  has passed when it was — and only once. */
export function settleDue(
  a: Pick<AllocationView, "claimEnd" | "thresholdMet" | "settled" | "swept">,
  now: Date
): boolean {
  if (a.settled || a.swept) return false;
  const nowSecs = BigInt(Math.floor(now.getTime() / 1000));
  return (nowSecs >= a.claimEnd && !a.thresholdMet) || nowSecs >= a.claimEnd + BigInt(CLAIM_GRACE_SECS);
}

/** The most recent scheduled grind-pull start at or before `now`
 *  (GRIND_PULL_UTC_HOUR:00 UTC, daily). */
export function latestGrindPullStart(now: Date): Date {
  const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), GRIND_PULL_UTC_HOUR));
  if (d.getTime() > now.getTime()) d.setUTCDate(d.getUTCDate() - 1);
  return d;
}

/** Is the grind pull COMPLETE for a tag (§3.5)? The latest scheduled pull
 *  read it (lastPulledAt at or after that run's start — the pull stamps it
 *  only once the tag's board is recomputed) AND nothing of the tag's history
 *  is left unread (lastCursor null — the pull writes the intervals it could
 *  not read there, settleGrindWalk, and the next run walks them). A tag with
 *  no registry row, or never pulled, is not complete. */
export function grindPullComplete(
  row: { lastPulledAt: Date | null; lastCursor: string | null } | null,
  now: Date
): boolean {
  if (!row || !row.lastPulledAt || row.lastCursor !== null) return false;
  return row.lastPulledAt.getTime() >= latestGrindPullStart(now).getTime();
}

/** The last scheduled grind-pull start STRICTLY BEFORE `closesAt` — a tag's
 *  last chance to be walked and published, because the program refuses a
 *  publish from claim_end on (MarketingSnapshotClosed). For a window that
 *  opens at T and closes at T + W with W ≥ 24 h this is always at or after
 *  T, and `closesAt − lastGrindPullBefore(closesAt)` is the time that pull
 *  has to reach the tag, walk it, land its board and publish
 *  (verify-marketing §10 pins the arithmetic). */
export function lastGrindPullBefore(closesAt: Date): Date {
  return latestGrindPullStart(new Date(closesAt.getTime() - 1));
}

/** The scheduled grind-pull start after the one at or before `now` — the
 *  line between a run's last-chance tags and the rest (the route's two SQL
 *  reads split on it). */
export function nextGrindPullStart(now: Date): Date {
  return new Date(latestGrindPullStart(now).getTime() + 86_400_000);
}

/** Is the run at `now` a tag's LAST CHANCE? Its window closes at or before
 *  the next scheduled pull starts, so this run is the last one that can
 *  walk it, land its board and publish before claim_end. Exactly
 *  `lastGrindPullBefore(activeUntil)` being this run's start — for a due tag
 *  (activeUntil > now), the same as `activeUntil ≤ nextGrindPullStart(now)`. */
export function isLastChancePull(activeUntil: Date, now: Date): boolean {
  return lastGrindPullBefore(activeUntil).getTime() <= latestGrindPullStart(now).getTime();
}

type GrindPullOrderRow = { activeUntil: Date; lastPulledAt: Date | null };

/** Never-pulled first, then the one pulled longest ago. */
function pulledLongestAgo(a: Date | null, b: Date | null): number {
  if (a === null || b === null) return a === b ? 0 : a === null ? -1 : 1;
  return a.getTime() - b.getTime();
}

/**
 * The order the grind pull walks its due tags at `now` (review [2] and its
 * follow-up, 2026-10-17):
 *   1. LAST-CHANCE tags first (isLastChancePull), closing soonest first; on a
 *      tie a never-pulled tag (it has never had a publish at all), then the
 *      one pulled longest ago. The run is these tags' last chance to publish,
 *      so they are never behind a tag that still has another run;
 *   2. then every other tag ROUND-ROBIN — pulled longest ago first, a
 *      never-pulled tag before any (the order before review [2]); closing
 *      soonest only breaks a tie. Closing-soonest for these starved the
 *      later-closing tags under load: a run that could not reach every tag
 *      reached the same soonest-closing ones every day, so a later-closing
 *      tag's board stood frozen until its own last days.
 * The route's two SQL reads select the same two classes (which 500 rows a
 * run takes); this comparator is the order the loop walks, and the one the
 * gate exercises.
 */
export function grindPullOrder(now: Date): (a: GrindPullOrderRow, b: GrindPullOrderRow) => number {
  return (a, b) => {
    const lastA = isLastChancePull(a.activeUntil, now);
    const lastB = isLastChancePull(b.activeUntil, now);
    if (lastA !== lastB) return lastA ? -1 : 1;
    const byClose = a.activeUntil.getTime() - b.activeUntil.getTime();
    const byPull = pulledLongestAgo(a.lastPulledAt, b.lastPulledAt);
    return lastA ? byClose || byPull : byPull || byClose;
  };
}

/* ── The grind pull's walk: the head, then the unread intervals ──────── */
//
// Review [10]'s follow-up (2026-10-17). A walk stopped at the page cap used
// to carry X's next_token to the next run, and a run that resumed it walked
// ONLY that old query's older pages — never the posts made since. So such a
// walk could not be stamped complete (a pie missing a day), and a tag whose
// fresh 3-day walk always hit the cap (more than ~670 posts a day) then
// alternated capped / resumed forever: GRIND_PULL_INCOMPLETE on every run,
// and the allocation burned. The cure closes the gap the rule guarded
// instead of dropping the rule:
//   • lastCursor holds the INTERVALS of the tag's history not yet read
//     (encodeGrindGaps), never an opaque token, so every run knows exactly
//     what is missing;
//   • every run walks the HEAD first — from now back to the previous stamp
//     minus §5.4's 1 h overlap — so the posts made since the last run are
//     always read; with nothing carried, the head reaches on to the 3-day
//     freeze window (§6.4) to refresh metrics, and that refresh is NOT
//     needed for completeness (those posts were read already), so a cap
//     inside it leaves no gap;
//   • then the carried intervals, oldest first (the one nearest to leaving
//     recent search's 7-day reach), inside the same page budget;
//   • whatever was not reached is written back as intervals; none left ⇔
//     complete. The stamp is written every run — it is the head mark.
// The per-tag ceiling this leaves (GRIND_TAG_DAILY_CEILING) is arithmetic,
// not ordering: a run must read the posts since the previous run plus the
// overlap inside its pages.

/** Freeze horizon, X_AUTHORIZATION_SPEC §6.4 (Decision 4): a post older than
 *  this keeps its last metrics. Doubles as the no-gap head's re-read window
 *  — without it a 21-day window re-reads its whole history daily. */
export const GRIND_FREEZE_DAYS = 3;
/** Search pages per tag per run (§5.4, "bound each hashtag per run (suggest
 *  20 pages)"): one runaway tag must not eat the month's credits or the
 *  run's 300 s. Raising it is the founder's read-budget call (§8). */
export const GRIND_MAX_PAGES_PER_TAG = 20;
/** Posts per recent-search page (max_results, §5.4). */
export const GRIND_RECENT_PAGE_POSTS = 100;
/** §5.4's overlap: the head starts this long before the previous stamp, so a
 *  post indexed late, or made while the previous walk ran, is read. */
export const GRIND_PULL_OVERLAP_MS = 3_600_000;
/** Recent search's reach (§1) less an hour of margin: a query starting
 *  further back is sent to full-archive, so a start that crosses the 7-day
 *  line between the plan and the request is never refused. */
export const GRIND_RECENT_REACH_MS = 7 * 86_400_000 - 3_600_000;
/** Unread intervals kept per tag; past it the two closest merge — a
 *  superset, so the cost is re-reads, never a missed post. */
export const GRIND_MAX_GAPS = 16;
/** THE PER-TAG DAILY CEILING: the most tagged posts a day one tag can carry
 *  and still be complete after every daily run — each run must read the 24 h
 *  since the previous one plus the 1 h overlap inside GRIND_MAX_PAGES_PER_TAG
 *  pages: ⌊20 × 100 × 24 / 25⌋ = 1,920. Above it no order of head and tail
 *  can finish (the head alone is bigger than a run), the unread intervals
 *  grow every day and the allocation burns; only more pages per run or a
 *  second daily pull lifts it — the founder's read-budget decision
 *  (X_AUTHORIZATION_SPEC §8, §5.3). verify-marketing §10 models it. */
export const GRIND_TAG_DAILY_CEILING = Math.floor(
  (GRIND_MAX_PAGES_PER_TAG * GRIND_RECENT_PAGE_POSTS * 86_400_000) / (86_400_000 + GRIND_PULL_OVERLAP_MS)
);

/** An interval of a tag's history not yet read: [start, end), as the
 *  search's start_time / end_time. */
export interface GrindGap {
  start: Date;
  end: Date;
}

export interface GrindWalkRow {
  activeFrom: Date;
  lastPulledAt: Date | null;
  lastCursor: string | null;
}

/** One search the run makes, newest first, paginated within the run. */
export interface GrindSegment {
  kind: "head" | "gap";
  /** The query's start_time. */
  start: Date;
  /** The query's end_time; null for the head (X's "now"). */
  end: Date | null;
  /** Every post from here to `end` must be read for the board to be
   *  complete. For the head, [start, coverFrom) is the freeze-window
   *  refresh: posts already read, re-read only for their metrics. */
  coverFrom: Date;
  /** Starts beyond recent search's reach: full-archive (§1). */
  archive: boolean;
}

export interface GrindWalkPlan {
  /** The run's instant: the head's newest edge. */
  at: Date;
  firstPull: boolean;
  /** The head first, then the carried intervals, oldest first. */
  segments: GrindSegment[];
}

/** What the route saw on one segment. */
export interface GrindSegmentOutcome {
  /** Pages read (0: the tag's page budget was spent before it started). */
  pages: number;
  /** The search ran out of pages (no next_token): the segment is read. */
  finished: boolean;
  /** The oldest postedAt read on it, at or after its start; null if none. */
  oldestRead: Date | null;
}

export interface GrindWalkSettlement {
  gaps: GrindGap[];
  /** What the route writes to GrindHashtag.lastCursor: null ⇔ complete. */
  lastCursor: string | null;
  complete: boolean;
  /** The head's metrics refresh stopped at the cap (not a gap: those posts
   *  were read before) — reported, never silent. */
  refreshCut: boolean;
}

const GAPS_PREFIX = "gaps:";

/** Sorted, overlapping and touching intervals merged, empty ones dropped,
 *  at most GRIND_MAX_GAPS (the two closest merged until it fits). */
export function mergeGrindGaps(gaps: ReadonlyArray<GrindGap>): GrindGap[] {
  const sorted = gaps
    .filter((g) => g.end.getTime() > g.start.getTime())
    .map((g) => ({ start: new Date(g.start.getTime()), end: new Date(g.end.getTime()) }))
    .sort((a, b) => a.start.getTime() - b.start.getTime());
  const out: GrindGap[] = [];
  for (const g of sorted) {
    const last = out[out.length - 1];
    if (last && g.start.getTime() <= last.end.getTime()) {
      if (g.end.getTime() > last.end.getTime()) last.end = g.end;
    } else {
      out.push(g);
    }
  }
  while (out.length > GRIND_MAX_GAPS) {
    let k = 0;
    for (let i = 1; i < out.length - 1; i++) {
      if (out[i + 1]!.start.getTime() - out[i]!.end.getTime() < out[k + 1]!.start.getTime() - out[k]!.end.getTime()) k = i;
    }
    out.splice(k, 2, { start: out[k]!.start, end: out[k + 1]!.end });
  }
  return out;
}

/** lastCursor's form: null when nothing is unread. */
export function encodeGrindGaps(gaps: ReadonlyArray<GrindGap>): string | null {
  if (gaps.length === 0) return null;
  return GAPS_PREFIX + JSON.stringify(gaps.map((g) => [g.start.toISOString(), g.end.toISOString()]));
}

/** lastCursor → the unread intervals, clamped to the window's start. A value
 *  this file did not write — a raw next_token from before 2026-10-17, or a
 *  damaged one — says nothing about which posts it skipped, so the whole
 *  history up to the last stamp counts as unread: re-reads, never a hole. */
export function decodeGrindGaps(row: GrindWalkRow, now: Date): GrindGap[] {
  if (row.lastCursor === null) return [];
  const from = row.activeFrom.getTime();
  const clamp = (gs: GrindGap[]) =>
    mergeGrindGaps(gs.map((g) => ({ start: new Date(Math.max(from, g.start.getTime())), end: g.end })));
  if (row.lastCursor.startsWith(GAPS_PREFIX)) {
    try {
      const raw: unknown = JSON.parse(row.lastCursor.slice(GAPS_PREFIX.length));
      if (Array.isArray(raw)) {
        const gs = raw.flatMap((p): GrindGap[] => {
          if (!Array.isArray(p) || p.length !== 2 || typeof p[0] !== "string" || typeof p[1] !== "string") return [];
          const start = new Date(p[0]);
          const end = new Date(p[1]);
          return Number.isFinite(start.getTime()) && Number.isFinite(end.getTime()) ? [{ start, end }] : [];
        });
        if (gs.length === raw.length) return clamp(gs);
      }
    } catch {
      // not ours — below
    }
  }
  const end = row.lastPulledAt && row.lastPulledAt.getTime() > from ? row.lastPulledAt : now;
  return clamp([{ start: row.activeFrom, end }]);
}

/**
 * The run's searches for one tag (block comment above). The head starts at
 * the previous stamp minus the overlap (the window's start on a first pull);
 * with nothing carried it reaches on to the freeze window for the metrics
 * refresh. A carried interval the head's required span already covers is
 * clipped to end where that span begins.
 */
export function planGrindWalk(row: GrindWalkRow, now: Date): GrindWalkPlan {
  const at = now.getTime();
  // X's start_time / end_time have second granularity: every edge is moved
  // OUTWARD to a whole second (a start down, an end up), so an interval only
  // ever widens — a re-read, never a post lost to rounding — and is never
  // narrower than a second.
  const down = (ms: number) => Math.floor(ms / 1000) * 1000;
  const up = (ms: number) => Math.ceil(ms / 1000) * 1000;
  const from = down(row.activeFrom.getTime());
  const firstPull = row.lastPulledAt === null;
  const coverFrom = firstPull ? from : Math.max(from, down(row.lastPulledAt!.getTime() - GRIND_PULL_OVERLAP_MS));
  const carried = mergeGrindGaps(
    decodeGrindGaps(row, now).map((g) => ({
      start: new Date(down(g.start.getTime())),
      end: new Date(Math.min(up(g.end.getTime()), coverFrom)),
    }))
  );
  const refreshFrom = Math.max(from, down(at - GRIND_FREEZE_DAYS * 86_400_000));
  const headStart = carried.length === 0 ? Math.min(coverFrom, refreshFrom) : coverFrom;
  const segments: GrindSegment[] = [
    { kind: "head", start: new Date(headStart), end: null, coverFrom: new Date(coverFrom), archive: at - headStart > GRIND_RECENT_REACH_MS },
    ...carried.map((g) => ({
      kind: "gap" as const,
      start: g.start,
      end: g.end,
      coverFrom: g.start,
      archive: at - g.start.getTime() > GRIND_RECENT_REACH_MS,
    })),
  ];
  return { at: now, firstPull, segments };
}

/**
 * What a walk leaves unread. A segment that finished, or whose oldest post
 * read reached its coverFrom, leaves nothing; one stopped at the cap above
 * it leaves [coverFrom, that post's second + 1 s) — X's end_time is
 * exclusive at second granularity, so a post sharing the second is read
 * again (an upsert), never skipped; one the budget never reached stays
 * whole. (A capped interval whose newest second alone held a run's 2,000
 * posts could not shrink — far past any volume §8 contemplates.)
 */
export function settleGrindWalk(
  plan: GrindWalkPlan,
  outcomes: ReadonlyArray<GrindSegmentOutcome>
): GrindWalkSettlement {
  const left: GrindGap[] = [];
  let refreshCut = false;
  plan.segments.forEach((seg, i) => {
    const o = outcomes[i];
    if (o?.finished) return;
    const cover = seg.coverFrom.getTime();
    const segEnd = (seg.end ?? plan.at).getTime();
    if (!o || o.pages === 0) {
      left.push({ start: seg.coverFrom, end: new Date(Math.ceil(segEnd / 1000) * 1000) });
      return;
    }
    const oldest = o.oldestRead?.getTime() ?? null;
    if (oldest !== null && oldest <= cover) {
      if (seg.start.getTime() < cover) refreshCut = true;
      return;
    }
    const end = oldest === null ? Math.ceil(segEnd / 1000) * 1000 : Math.min(Math.ceil(segEnd / 1000) * 1000, Math.floor(oldest / 1000) * 1000 + 1000);
    left.push({ start: seg.coverFrom, end: new Date(end) });
  });
  const gaps = mergeGrindGaps(left);
  return { gaps, lastCursor: encodeGrindGaps(gaps), complete: gaps.length === 0, refreshCut };
}

export type SnapshotDecision =
  | { kind: "snapshot" }
  | { kind: "close"; reason: "SWEPT" | "GRACE_OVER" }
  | {
      kind: "skip";
      reason: "CLAIM_WINDOW_CLOSED" | "NO_MINT" | "UNSUPPORTED_CHAIN" | "EVM_DEFERRED" | "NOT_FUNDED" | "FOREIGN_ALLOCATION";
    };

/**
 * Does the allocation on chain belong to THIS registration? In v2 only the
 * launchpad's `create_launch_marketing` can create one, and it stamps
 * `founder = creator` and the bps the creator chose, so for a Sigma launch
 * this always passes. It is kept because the registration row is written by
 * an API route from client-supplied numbers and the allocation by a
 * transaction the same client built: if the two ever disagreed (a stale
 * client, a replayed request against a different mint), adopting the chain's
 * figure would display the registered percentage over a bucket of a
 * different size and sweep to a wallet the creator never named. So the poll
 * adopts only an allocation whose bps equal the registration AND whose
 * founder is one of `founderCandidates`: the creator's wallets on that chain,
 * or — for a campaign with no creator (Sigma's own) — the publish authority.
 */
export function allocationMatchesRegistration(
  campaign: Pick<PollCampaign, "allocationBps"> & Partial<Pick<PollCampaign, "mode">>,
  allocation: Pick<AllocationView, "founder" | "allocationBps"> &
    Partial<Pick<AllocationView, "thresholdWallets" | "walletCapBps">>,
  founderCandidates: ReadonlyArray<string>,
  chain: MarketingChain
): { ok: true } | { ok: false; reason: "BPS_MISMATCH" | "FOUNDER_MISMATCH" | "MODE_MISMATCH" } {
  if (allocation.allocationBps !== campaign.allocationBps) return { ok: false, reason: "BPS_MISMATCH" };
  const eq = (a: string, b: string) =>
    chain === "solana" ? a.trim() === b.trim() : a.trim().toLowerCase() === b.trim().toLowerCase();
  if (!founderCandidates.some((w) => eq(w, allocation.founder))) return { ok: false, reason: "FOUNDER_MISMATCH" };
  // The allocation's SHAPE must be the registered mode's (2026-10-17, §3.5).
  // Founder-curated is fixed at creation — threshold 0, cap 10 000 — and a
  // farmed allocation carries the derived threshold and the 5 % cap. Adopting
  // across the two would publish farmed leaves the program refuses (6100), or
  // read a curated registration over a vault that burns unless (bps/100)×5
  // wallets show up. Judged only when both sides carry the fields (a caller
  // from before the modes passes neither).
  if (campaign.mode !== undefined && allocation.thresholdWallets !== undefined && allocation.walletCapBps !== undefined) {
    const shapeCurated = allocation.thresholdWallets === 0 && allocation.walletCapBps === CURATED_WALLET_CAP_BPS;
    const shapeFarmed =
      allocation.thresholdWallets === thresholdWalletsForBps(allocation.allocationBps) &&
      allocation.walletCapBps === DEFAULT_WALLET_CAP_BPS;
    if (campaign.mode === "CURATED" ? !shapeCurated : !shapeFarmed) return { ok: false, reason: "MODE_MISMATCH" };
  }
  return { ok: true };
}

/**
 * Whether a campaign gets a snapshot this run. Mirrors the program's own
 * gates so the poll never builds a tx the chain will refuse: publish is
 * closed at claim_end (SnapshotClosed), and the campaign is CLOSED for good
 * once swept or once claim_end + grace has passed. Between claim_end and the
 * close the campaign is left open but unsnapshotted: with the threshold met,
 * claims are still being paid against the last root; without it, the sweep
 * is permitted and the next run after it sees `swept`. `foreign` is
 * allocationMatchesRegistration's verdict: a foreign allocation is skipped
 * before any of the chain gates, and is never closed by this poll either —
 * it is not ours to account for. Robinhood is skipped before the read: the
 * EVM twin is deferred (spec §3) and there is nothing to read.
 */
export function decideSnapshot(
  campaign: Pick<PollCampaign, "mint" | "chain">,
  read: AllocationRead | null,
  now: Date,
  foreign = false
): SnapshotDecision {
  if (!campaign.mint) return { kind: "skip", reason: "NO_MINT" };
  if (campaign.chain === "robinhood") return { kind: "skip", reason: "EVM_DEFERRED" };
  if (campaign.chain !== "solana") return { kind: "skip", reason: "UNSUPPORTED_CHAIN" };
  if (!read) return { kind: "skip", reason: "NOT_FUNDED" };
  if (foreign) return { kind: "skip", reason: "FOREIGN_ALLOCATION" };
  const a = read.allocation;
  if (a.swept) return { kind: "close", reason: "SWEPT" };
  const nowSecs = BigInt(Math.floor(now.getTime() / 1000));
  if (nowSecs >= a.claimEnd + BigInt(CLAIM_GRACE_SECS)) return { kind: "close", reason: "GRACE_OVER" };
  if (nowSecs >= a.claimEnd) return { kind: "skip", reason: "CLAIM_WINDOW_CLOSED" };
  return { kind: "snapshot" };
}

export interface BuiltSnapshot {
  root: Uint8Array;
  rootHex: string;
  /** What publish carries as total_points: max(Σ leaves, the floor). */
  totalPoints: bigint;
  /** Σ leaves — below totalPoints only when the floor held it up. */
  leafPoints: bigint;
  participantCount: number;
  /** Sorted tree order — `index` is what the proof route looks up by. */
  leaves: Array<PlannedLeaf & { index: number }>;
}

/** Hash + sort + build. Chain picks the leaf byte layout (§2.5).
 *
 *  `floorTotalPoints` is the PUBLISH FLOOR (§3.3 "Monotonic denominator"):
 *  the program refuses a total_points smaller than the one it holds after
 *  the first publish (snapshot_monotonic), so a farmed publish carries
 *  max(Σ leaves, the on-chain total) — a wallet pruned after a publish has
 *  its share burned at settle, never redistributed. Defaults to 0n, which
 *  leaves every pre-floor caller (and the gate's fixture root) unchanged:
 *  the floor moves the denominator, never the root. */
export function buildSnapshot(
  leaves: ReadonlyArray<PlannedLeaf>,
  chain: MarketingChain,
  floorTotalPoints: bigint = 0n
): BuiltSnapshot {
  const hashed: Array<{ leaf: MerkleLeaf; planned: PlannedLeaf }> = leaves.map((l) => ({
    leaf: chain === "solana" ? leafSolana(l.wallet, l.points) : leafEvm(l.wallet, l.points),
    planned: l,
  }));
  const tree = buildTree(hashed.map((h) => h.leaf));
  const byHash = new Map(hashed.map((h) => [toHex(h.leaf.hash), h.planned]));
  const ordered = tree.leaves.map((leaf, index) => ({ ...byHash.get(toHex(leaf.hash))!, index }));
  const leafPoints = ordered.reduce((s, l) => s + l.points, 0n);
  const totalPoints = leafPoints > floorTotalPoints ? leafPoints : floorTotalPoints;
  return { root: tree.root, rootHex: toHex(tree.root), totalPoints, leafPoints, participantCount: ordered.length, leaves: ordered };
}

/* ── IO surface ──────────────────────────────────────────────────────── */

export interface CampaignPatch {
  onchainAddress?: string;
  onchainDiscoveredAt?: Date;
  launchAt?: Date;
  claimEnd?: Date;
  taxEnd?: Date;
  status?: MarketingCampaignStatus;
  lastSnapshotVersion?: number;
}

export interface AccountPatch {
  /** Omitted when NOTHING was fetched because of a 429, when the read
   *  failed in a way a retry could fix (isTransientPollFailure), and when
   *  the account deadline cut the walk between pages: the account keeps its
   *  place at the front of the next run's queue (the next continuation hour
   *  — it still counts as unread since the day's start) instead of going to
   *  the back for a run that read none, or only some, of its posts. The
   *  first two are withheld at the continuation hours ONLY: at the day's
   *  last hour (isLastPollHour) they are set, so one account that fails
   *  every hour cannot keep the day from completing (top of file). The
   *  deadline cut is withheld at every hour — that is the budget, not the
   *  account, and the shortfall it leaves is meant to show. */
  lastPolledAt?: Date;
  lastPollError: string | null;
  pollSinceId?: string;
  /** Explicit null clears the hole; undefined leaves it as it was. */
  pollGapSinceId?: string | null;
  pollGapUntilId?: string | null;
}

export interface PollIo {
  /** ALL campaigns, CLOSED included — the planner needs closed ones in the
   *  divisor (planPostScores); runMarketingPoll filters to active for
   *  everything else. THROWS when the database is unreachable. */
  loadCampaigns(): Promise<PollCampaign[]>;
  /** Eligible accounts not yet read since `notPolledSince` (the day's 7 PM
   *  start): `revokedAt IS NULL AND (lastPolledAt IS NULL OR lastPolledAt < since)`,
   *  ordered lastPolledAt ASC NULLS FIRST, at most `limit`. The filter is
   *  what makes an 8 PM run pick up where 7 PM stopped instead of re-reading
   *  the same 200 accounts. */
  loadAccounts(limit: number, notPolledSince: Date): Promise<PollAccount[]>;
  /** How many accounts are eligible in total, so an unread backlog shows in
   *  the summary instead of vanishing behind the per-run cap. */
  countAccounts(): Promise<number>;
  /** How many eligible accounts the `loadAccounts` filter would still admit
   *  — the continuation gate (zero → POLL_COMPLETE, nothing else read) and
   *  the end-of-run recount that decides whether the snapshot step may run.
   *  THROWS when the database is unreachable (the gate's one read). */
  countAccountsUnpolledSince(since: Date): Promise<number>;
  /** Envelope → token, or null when unreadable (re-link required). */
  decryptToken(stored: string | null): string | null;
  /** Refresh at X AND persist the rotated pair; the new access token, or null. */
  refreshTokens(account: PollAccount, refreshToken: string): Promise<string | null>;
  fetchPosts(args: FetchUserPostsArgs): Promise<FetchUserPostsResult>;
  /** Upsert posts + scores. Score rows for ACTIVE campaigns the post no
   *  longer credits are deleted; rows for closed campaigns are left frozen. */
  savePosts(account: PollAccount, posts: PlannedPost[], now: Date, activeCampaignIds: string[]): Promise<void>;
  /** Drop the active-campaign score rows of posts that came back from X but
   *  no longer plan a score (ticker edited out, window passed). */
  clearScores(postIds: string[], activeCampaignIds: string[]): Promise<void>;
  /** Delete this account's stored posts newer than `coveredFrom` whose ids
   *  are not in `keepIds` — they were inside a window the refetch walked and
   *  X did not return them. Returns the count removed. */
  deleteMissingPosts(accountId: string, coveredFrom: Date, keepIds: string[]): Promise<number>;
  markAccount(accountId: string, patch: AccountPatch): Promise<void>;
  recomputeScores(campaignIds: string[]): Promise<void>;
  /** XEngagementScore rows — the LEGACY ticker scorer's (no hashtag). */
  loadScores(campaignId: string): Promise<ScoreRow[]>;
  /** GrindScore rows for a hashtag campaign — attributed authors only
   *  (userId set: the X account is bound to a Sigma account); an author who
   *  never connected X has no wallet and is never a leaf. */
  loadGrindScores(tag: string): Promise<ScoreRow[]>;
  /** The campaign's GrindHashtag, kept in step with the chain: created from
   *  the adopted allocation when the registration could not write it (an
   *  unverified first save), its activeUntil corrected to claim_end. Returns
   *  the pull's progress for the completeness gate, or null when the tag is
   *  in the registry for ANOTHER mint (never re-pointed — logged). */
  syncGrindHashtag(
    campaign: PollCampaign,
    clock: { activeFrom: Date; activeUntil: Date }
  ): Promise<{ lastPulledAt: Date | null; lastCursor: string | null } | null>;
  /** userId → every wallet on the chain, payout order (campaigns.ts
   *  resolveWalletListsForUsers): the first is the one a user is paid at. */
  resolveWalletLists(userIds: string[], chain: MarketingChain): Promise<Map<string, string[]>>;
  /** EVERY wallet the user has on the chain (membership test, not payout). */
  resolveAllWalletsForUser(userId: string, chain: MarketingChain): Promise<string[]>;
  /** The publish authority's address on the chain, or null when unset. */
  authorityAddress(chain: MarketingChain): string | null;
  /** Null when the mint has no allocation / the program is not configured;
   *  THROWS on an RPC failure. */
  readAllocation(campaign: PollCampaign): Promise<AllocationRead | null>;
  /** Writes ONLY the patch's own columns and selects nothing back (review
   *  [3]): a row read back would name every column, the 2026-10-17 ones
   *  included, and fail before the SQL is applied. */
  updateCampaign(campaignId: string, patch: CampaignPatch): Promise<void>;
  /** The snapshot row + its leaves AND the campaign's lastSnapshotVersion =
   *  `version`, in ONE transaction (review [3]): a bump that failed after
   *  its row landed left an orphan version every later run recomputed and
   *  collided with (P2002 on (campaignId, version)), so the campaign never
   *  published again. Either both land or neither does. The row's id. */
  writeSnapshot(campaignId: string, snapshot: BuiltSnapshot, version: number, now: Date): Promise<string>;
  /** FOUNDER-CURATED (review [6]): record the founder's own publish when the
   *  chain's root is the tree of the APPROVED slices — preLaunchServer's
   *  reconcileCurated, idempotent, the rule the dashboard's GET and the
   *  record route run. `recorded` is true when this call wrote the rows. A
   *  refusal (NOT_PUBLISHED, CURATED_ROOT_MISMATCH, …) comes back by name and
   *  writes nothing; THROWS on a database or RPC failure. */
  reconcileCurated(
    campaign: PollCampaign,
    allocation: AllocationView
  ): Promise<{ ok: true; recorded: boolean; version: number } | { ok: false; code: string }>;
  /** The allocation's gate (the ENFORCED mode), null when absent (open,
   *  version 0). THROWS on an RPC failure or bytes that do not decode — a
   *  gate that cannot be read is never read as open. */
  readGate(campaign: PollCampaign): Promise<{ mode: MarketingGateMode; version: number; approvedCount: number } | null>;
  /** Every member account of the allocation. THROWS on an RPC failure —
   *  "could not read the list" is not "nobody is removed". */
  readMembers(campaign: PollCampaign): Promise<ChainMember[]>;
  /** The tx signature/hash, or null when no authority key is configured. */
  publish(campaign: PollCampaign, snapshot: BuiltSnapshot): Promise<string | null>;
  /** THE SETTLE KEEPER's send: settle_marketing (permissionless — it burns
   *  the vault's remainder and moves nothing to anyone). The fee payer is an
   *  ops choice, never contract policy: the publish authority's key pays,
   *  like the daily publish. The confirmed signature, or null when no key is
   *  configured; THROWS on a rejected or unconfirmed transaction. */
  settle(campaign: PollCampaign): Promise<string | null>;
  markSnapshotPublished(snapshotId: string, tx: string, at: Date): Promise<void>;
  /** The newest snapshot row for this campaign with exactly this root. */
  latestSnapshotForRoot(
    campaignId: string,
    rootHex: string
  ): Promise<{ id: string; version: number; publishedTx: string | null } | null>;
  /** The newest publish tx for the campaign's allocation, read from the
   *  chain's own history; null when none is found. Never invented. */
  findPublishTx(campaign: PollCampaign): Promise<string | null>;
  log(line: string): void;
}

/* ── Summary ─────────────────────────────────────────────────────────── */

export interface PollSummary {
  ok: true;
  ranAt: string;
  /** Accounts this run actually visited. */
  accounts: number;
  /** Eligible accounts in total (revokedAt null). */
  accountsEligible: number;
  /** Eligible accounts still not read since the day's 7 PM start, RE-COUNTED
   *  from the database after the account phase (not eligible − visited): an
   *  account that kept its lastPolledAt because a retry could still read it
   *  (a 429 with nothing fetched, a 5xx, a dropped connection) is still here
   *  — at the continuation hours; at 11 PM those are marked too
   *  (markedAtLastHour); one marked because no retry can (TOKEN_UNREADABLE,
   *  a 4xx from X) is not. Non-zero means the snapshot step was deferred to
   *  the next continuation hour; non-zero at 11 PM is the day's shortfall,
   *  and by then only the budget's: accounts never reached, or cut mid-walk.
   *  With `recountFailed` set it is only this run's estimate (eligible −
   *  visited), which counts a held or unmarked account as read — read it
   *  with that flag. */
  accountsRemaining: number;
  /** Accounts a continuation hour would have HELD — a transient failure
   *  (isTransientPollFailure) or a 429 with nothing fetched — that this run
   *  MARKED read-with-error instead, because it ran in the day's last hour
   *  (isLastPollHour; the rule is at the top of the file). Each one's
   *  lastPollError says so, and each one's posts for the day are caught up
   *  tomorrow from a since_id that did not move. Zero at every other hour. */
  markedAtLastHour: number;
  /** The recount threw. accountsRemaining is then an estimate, not the
   *  database's answer, and the snapshot step is deferred as if it were
   *  non-zero: a count that did not happen is not a zero. */
  recountFailed: boolean;
  postsSeen: number;
  postsScored: number;
  /** Deleted-at-X posts removed this run. */
  postsRemoved: number;
  campaigns: number;
  snapshotsWritten: number;
  snapshotsPublished: number;
  /** Rows marked published from the chain's history rather than this run's
   *  own send (see reconcilePublished). */
  snapshotsReconciled: number;
  /** Publishes that did not happen: snapshots written with no authority key
   *  configured, plus one per active campaign whose snapshot step was
   *  deferred (counted again in snapshotsDeferred) — so a reader that only
   *  knows this field still sees that nothing reached the chain. */
  publishSkipped: number;
  /** Active campaigns whose snapshot step did not run this hour because
   *  accountsRemaining > 0 or the recount failed (recountFailed) — read,
   *  discovery, reconcile and build all wait for the hour that reads the
   *  last account. Zero on a complete run. */
  snapshotsDeferred: number;
  rateLimited: boolean;
  rateLimitedUntil: string | null;
  /** settle_marketing transactions the keeper sent this run (each burned an
   *  allocation's remainder — supply back toward one billion). */
  settlesSent: number;
  /** Payable wallets left out of this run's snapshots by the 2,048-leaf cap
   *  (earned, not published — each one named in the log). */
  leavesCut: number;
  /** Founder-curated publishes this run recorded from the chain (review
   *  [6]): slices the founder published whose record request never landed,
   *  so their proofs can now be served. */
  curatedRecorded: number;
  /** Campaigns whose snapshot waited this run for a reason of their own —
   *  NOT the account recount (that is snapshotsDeferred): the founder's
   *  intent and the chain's gate disagree, or the grind pull has not
   *  finished the tag. Each one named, so the dashboard and an operator can
   *  tell "nothing to publish" from "not allowed to yet". */
  deferrals: Array<{ campaign: string; reason: "GATE_NOT_ON_CHAIN" | "GATE_MODE_DRIFT" | "GRIND_PULL_INCOMPLETE" }>;
  errors: string[];
}

export interface PollSkipped {
  ok: true;
  /** NOT_7PM_ET: outside the 7–11 PM Eastern hours, nothing read.
   *  POLL_COMPLETE: a continuation hour with every eligible account already
   *  read since today's 7 PM start — one count, nothing else touched. */
  skipped: "NOT_7PM_ET" | "POLL_COMPLETE";
  easternHour: number;
}

export interface RunMarketingPollOptions {
  now?: Date;
  /** Bypass both Eastern gates (the route's `?force=1`): run at any hour and
   *  ignore POLL_COMPLETE. The day's start is still todaysPollStart(now), so
   *  a forced run BEFORE 7 PM reads accounts whose marks then predate the
   *  day's start — its recount reports them all remaining and the snapshot
   *  step is deferred to the real day. The partial-pie rule has no bypass. */
  force?: boolean;
  io?: PollIo;
  /** No NEW account — and no new timeline page inside one — is started
   *  after this instant; defaults to ACCOUNT_PHASE_BUDGET_MS from the run's
   *  start. The route passes one derived from its maxDuration so the two
   *  cannot drift apart. */
  deadline?: Date;
}

function errMsg(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

/**
 * Would reading this account again next hour change anything? That is the
 * whole question behind hold-or-mark. The partial-pie rule (top of file)
 * says an account the day has not read must stay REMAINING so the snapshot
 * waits for it — and a 5xx from X or a connection that never answered is
 * exactly an account the day has not read: the host failed, not the row.
 * Marking it would let the recount reach zero and publish a pie without its
 * posts, which the next, larger snapshot can never claw back. A 4xx is the
 * other case: X looked at this account and refused it (401 after the one
 * refresh, 403, 404 — re-link, suspended, gone), and no hour will read it
 * until a person acts, so holding it would hold every campaign's snapshot
 * hostage to one dead row. 429 never reaches here (fetchUserPosts returns it
 * quietly), and TOKEN_UNREADABLE is marked before any fetch is attempted.
 *
 * "Transient" is the account's half of the answer; the hour is the other
 * half (isLastPollHour). A transient failure holds at 8, 9 and 10 PM and is
 * marked at 11, because a hold is only worth taking while a later hour of
 * the same day can still read the account.
 */
export function isTransientPollFailure(e: unknown): boolean {
  if (e instanceof XApiError) return e.status >= 500;
  return true;
}

/**
 * Is `now` inside the day's LAST poll hour — 11 PM in New York? The hour at
 * which hold-or-mark changes its answer for a failure a retry could fix (the
 * rule is at the top of the file): a hold is a bet on a later hour of the
 * same day, and at 11 PM there is none, so holding would turn one account's
 * bad day into every campaign's missing snapshot. Decided on the run's clock
 * alone — a forced run at 11 PM marks the same — and wall-clock like every
 * other gate here, so DST moves the UTC hour (03:xxZ in summer, 04:xxZ in
 * winter), not the rule.
 */
export function isLastPollHour(now: Date): boolean {
  return easternHour(now) === POLL_LAST_HOUR_EASTERN;
}

/* ── The run ─────────────────────────────────────────────────────────── */

export async function runMarketingPoll(opts: RunMarketingPollOptions = {}): Promise<PollSummary | PollSkipped> {
  const now = opts.now ?? new Date();
  // Outer gate, before the IO is even imported: outside 7–11 PM Eastern the
  // slot is the other DST face of a real one, and it must cost nothing.
  if (!opts.force && !isPollHourEastern(now)) {
    return { ok: true, skipped: "NOT_7PM_ET", easternHour: easternHour(now) };
  }
  const io = opts.io ?? (await defaultPollIo());
  // The day's start, from the New York calendar day — the same instant for
  // every run of the day, so "read since the start" means the same thing at
  // 7 PM and at 11 PM. With `force` it is still the day's 7 PM (see the option).
  const start = todaysPollStart(now);
  // Inner gate, continuation hours only: one count and out when the day is
  // already complete. Not wrapped — an unreachable database throws here and
  // the route answers 500, exactly as it does for loadCampaigns below.
  if (!opts.force && !isSevenPmEastern(now)) {
    const left = await io.countAccountsUnpolledSince(start);
    if (left === 0) {
      return { ok: true, skipped: "POLL_COMPLETE", easternHour: easternHour(now) };
    }
  }
  const deadline = opts.deadline ?? new Date(Date.now() + ACCOUNT_PHASE_BUDGET_MS);
  // Hold-or-mark changes its answer at the day's last hour (isLastPollHour,
  // and the rule at the top of the file). Read from the run's clock once,
  // here, so the account loop's catch and pollAccount's 429 arm cannot
  // disagree about which hour it is.
  const lastHour = isLastPollHour(now);
  const summary = emptySummary(now);
  const errors = summary.errors;

  // Not wrapped: an unreachable database must throw out of here.
  const campaigns = await io.loadCampaigns();
  // Closed campaigns stay in the planner's divisor only (see planPostScores);
  // every other step — fetch floor, totals, snapshots — is about live ones.
  const active = campaigns.filter((c) => c.status !== "CLOSED");
  summary.campaigns = active.length;
  // Only LEGACY ticker rows are scored from the linked accounts' timelines
  // (2026-10-17, §3.5): a hashtag campaign is scored by the grind pull and a
  // curated one is not scored at all, so neither is in the ticker divisor,
  // the fetch floor, the recount's deferral or the XEngagementScore roll-up.
  const tickerCampaigns = campaigns.filter(scoredByTicker);
  const tickerActive = tickerCampaigns.filter((c) => c.status !== "CLOSED");
  const activeIds = tickerActive.map((c) => c.id);

  // ── Accounts ──
  if (tickerActive.length === 0) {
    io.log("[marketing-poll] no active campaigns scored by ticker — timelines not fetched");
    // Nothing is fetched, but the counts are facts about the accounts, not
    // the campaigns: a continuation hour reached this line because the gate
    // found unread accounts, and the summary must not then say zero. The
    // recount below runs for the same reason.
    summary.accountsEligible = await io.countAccounts();
  } else {
    const accounts = await io.loadAccounts(MAX_ACCOUNTS_PER_RUN, start);
    summary.accountsEligible = await io.countAccounts();
    let consecutiveRateLimits = 0;
    for (const account of accounts) {
      if (Date.now() >= deadline.getTime()) {
        io.log(`[marketing-poll] account budget spent after ${summary.accounts} account(s) — the rest go first in the next run`);
        break;
      }
      summary.accounts++;
      try {
        const outcome = await pollAccount(account, tickerCampaigns, tickerActive, activeIds, now, io, summary, deadline, lastHour);
        if (outcome === "rate-limited-nothing-fetched") {
          consecutiveRateLimits++;
          if (consecutiveRateLimits >= MAX_CONSECUTIVE_RATE_LIMITS) {
            io.log(
              `[marketing-poll] ${consecutiveRateLimits} distinct tokens rate-limited in a row — that is the app bucket, run stopped`
            );
            break;
          }
        } else {
          consecutiveRateLimits = 0;
        }
      } catch (e) {
        const msg = errMsg(e);
        // Hold or mark — see isTransientPollFailure. A held row keeps its
        // lastPolledAt, so the recount below still owes it and the snapshot
        // step waits for the hour that reads it: the same hold the
        // 429-with-nothing-fetched arm of pollAccount takes, for the same
        // reason. The error is recorded either way, so the row says why.
        //
        // THE DECISION POINT. A transient failure holds at the continuation
        // hours only. At the day's last hour there is no later hour for the
        // hold to wait for, and an account that fails every hour would keep
        // accountsRemaining above zero at every 11 PM — no campaign would
        // ever publish again. So at 11 PM it is MARKED read-with-error: the
        // day completes without this account's day of posts, its since_id
        // did not move (nothing was saved), and tomorrow's read catches them
        // up. One account's day, bounded and self-healing, against every
        // campaign's snapshot. The row and the summary both say which arm
        // was taken, so an operator can tell a last-hour mark from a read.
        const transient = isTransientPollFailure(e);
        const held = transient && !lastHour;
        const markedAtLastHour = transient && lastHour;
        if (markedAtLastHour) summary.markedAtLastHour++;
        errors.push(
          `account @${account.handle}: ${msg}` +
            (held
              ? " — not read, keeps its place in the queue"
              : markedAtLastHour
                ? " — not read; marked at the day's last hour so the day can complete, its posts are caught up tomorrow"
                : "")
        );
        // The prefix leads so the 500-char cut can never hide it behind a
        // long message.
        const rowError = markedAtLastHour
          ? `LAST_HOUR_MARK (not read today; marked at the day's last hour so the day could complete, caught up tomorrow): ${msg}`
          : msg;
        const patch: AccountPatch = { lastPollError: rowError.slice(0, 500) };
        if (!held) patch.lastPolledAt = now;
        await io.markAccount(account.id, patch).catch((e2) => {
          errors.push(`account @${account.handle}: could not record error: ${errMsg(e2)}`);
        });
      }
    }
  }
  // The honest recount: what the database says is still unread since the
  // day's start, not eligible − visited. An account that kept its
  // lastPolledAt — a 429 with nothing fetched, or a failure a retry could
  // fix, at a continuation hour — is still remaining; one marked because no
  // retry can is not, and neither is one of those two marked at the day's
  // last hour (HOLDS ARE FOR THE CONTINUATION HOURS ONLY, top of file); an
  // account another run read meanwhile is not. This number decides whether
  // the snapshot step may run, so it must come from the rows, not from this
  // run's arithmetic. When the count itself fails, eligible − visited is
  // reported as an ESTIMATE and decides nothing: `accounts` counts an
  // account the loop started, and a 429-held account — or one whose error
  // mark did not write — was started but never read, so the estimate calls
  // it read. Land on zero that way and the step would cut a pie without
  // the held account's posts, the one outcome the rule exists to prevent.
  // A count that did not happen is not a zero: recountFailed defers the
  // snapshot step, and the failure is recorded, never hidden.
  // Every run that gets this far makes the recount, timelines fetched or
  // not: with no active campaign no account is read, so every eligible
  // account is still owed, and the summary has to say so — the 11 PM value
  // is how an operator sizes the backlog, and an initialiser's zero would
  // call the day complete.
  try {
    summary.accountsRemaining = await io.countAccountsUnpolledSince(start);
  } catch (e) {
    summary.recountFailed = true;
    summary.accountsRemaining = Math.max(0, summary.accountsEligible - summary.accounts);
    errors.push(
      `countAccountsUnpolledSince: ${errMsg(e)} — accountsRemaining is this run's estimate (eligible − visited), snapshot step deferred`
    );
  }
  if (summary.recountFailed) {
    io.log(`[marketing-poll] recount failed — unread count since ${start.toISOString()} unknown (estimate ${summary.accountsRemaining})`);
  } else if (summary.accountsRemaining > 0) {
    io.log(`[marketing-poll] ${summary.accountsRemaining} eligible account(s) still unread since ${start.toISOString()}`);
  }

  // ── Totals ──
  // Every run, partial or not: the board reads XEngagementScore live and
  // should show what has been read so far.
  try {
    await io.recomputeScores(activeIds);
  } catch (e) {
    errors.push(`recomputeScores: ${errMsg(e)}`);
  }

  // ── Snapshots ──
  // Only when the day's read is complete. `claim` pays a wallet's whole
  // entitlement at once, so a snapshot built while accounts were still
  // unread would hand the wallets already in it a share the unread ones
  // should have diluted — and the larger snapshot that follows cannot take
  // it back (it can only raise entitlements). Nothing in the step is run on
  // a partial hour, discovery and reconcile included: the campaign is read
  // at the hour that reads the last account. A failed recount defers too:
  // the rows were never asked, so "zero unread" is not known, only estimated
  // — and the estimate cannot see a held account (see the recount above).
  // The partial-pie rule binds the TICKER campaigns only: the recount is
  // about linked accounts' timelines, which is all they are scored from. A
  // hashtag campaign has its own completeness gate (the grind pull, in
  // snapshotCampaign) and a curated one is never published by this run, so
  // a stuck account must not hold either hostage.
  const deferTicker = summary.accountsRemaining > 0 || summary.recountFailed;
  if (deferTicker && tickerActive.length > 0) {
    const unread = summary.recountFailed
      ? `recount failed, unread count since ${start.toISOString()} unknown (estimate ${summary.accountsRemaining})`
      : `${summary.accountsRemaining} account(s) unread since ${start.toISOString()}`;
    // At the last hour a failure a retry could fix was marked, not held
    // (summary.markedAtLastHour), so what is still unread here is the
    // budget's doing: accounts never reached, or cut mid-walk.
    const shortfall = summary.recountFailed
      ? "the day's shortfall is unknown"
      : "that count is the day's shortfall (accounts never reached or cut mid-walk — a failure a retry could fix is marked at this hour, not held)";
    io.log(
      `[marketing-poll] ${unread} — snapshot deferred for ${tickerActive.length} campaign(s) to ` +
        (lastHour ? `tomorrow: this was the day's last continuation hour, and ${shortfall}` : "the next continuation hour") +
        (tickerActive.length < active.length ? ` (ticker-scored only; ${active.length - tickerActive.length} hashtag or curated campaign(s) run)` : "")
    );
    summary.snapshotsDeferred = tickerActive.length;
    summary.publishSkipped += tickerActive.length;
  }
  for (const campaign of active) {
    if (deferTicker && scoredByTicker(campaign)) continue;
    try {
      await snapshotCampaign(campaign, now, io, summary);
    } catch (e) {
      errors.push(`campaign ${campaign.ticker}: ${errMsg(e)}`);
    }
  }

  return summary;
}

function emptySummary(now: Date): PollSummary {
  return {
    ok: true,
    ranAt: now.toISOString(),
    accounts: 0,
    accountsEligible: 0,
    accountsRemaining: 0,
    markedAtLastHour: 0,
    recountFailed: false,
    postsSeen: 0,
    postsScored: 0,
    postsRemoved: 0,
    campaigns: 0,
    snapshotsWritten: 0,
    snapshotsPublished: 0,
    snapshotsReconciled: 0,
    publishSkipped: 0,
    snapshotsDeferred: 0,
    rateLimited: false,
    rateLimitedUntil: null,
    settlesSent: 0,
    leavesCut: 0,
    curatedRecorded: 0,
    deferrals: [],
    errors: [],
  };
}

export interface TagSnapshotOptions {
  now?: Date;
  io?: PollIo;
  /** io.loadCampaigns()'s rows when the caller already holds them (the pull
   *  loads them once per run, not once per tag). */
  campaigns?: ReadonlyArray<PollCampaign>;
}

/**
 * THE PULL'S PUBLISH (review [2], 2026-10-17): the snapshot step for the one
 * campaign that owns `tag` (and, when given, `mint`), run by
 * /api/grind/cron/pull right after that tag's board lands. It is
 * snapshotCampaign itself — the step the 7 PM run takes for every campaign —
 * so the adoption rule, intent vs gate, the completeness gate
 * (grindPullComplete), planModeLeaves, the publish floor, the 2,048-leaf cap,
 * the settle keeper and the curated record are the same code, never a
 * second implementation. No Eastern gate (that gate is about reading linked
 * timelines, which a hashtag campaign is not scored from) and no account
 * recount (it binds ticker campaigns only). A legacy ticker row never comes
 * here: it has no tag. `campaign` is null when no active campaign holds the
 * tag — a presale or collection tag, or a closed one.
 */
export async function runTagSnapshot(
  tag: string,
  mint: string | null,
  opts: TagSnapshotOptions = {}
): Promise<{ campaign: string | null; summary: PollSummary }> {
  const now = opts.now ?? new Date();
  const summary = emptySummary(now);
  const io = opts.io ?? (await defaultPollIo());
  const all = opts.campaigns ?? (await io.loadCampaigns());
  const campaign =
    all.find((c) => c.status !== "CLOSED" && c.hashtag === tag && (mint === null || c.mint === mint)) ?? null;
  if (!campaign) return { campaign: null, summary };
  summary.campaigns = 1;
  try {
    await snapshotCampaign(campaign, now, io, summary);
  } catch (e) {
    summary.errors.push(`campaign ${labelOf(campaign)}: ${errMsg(e)}`);
  }
  return { campaign: labelOf(campaign), summary };
}

/** A LEGACY ticker campaign: registered before the hashtag re-key, scored by
 *  whole-word ticker match from linked timelines. Founder-curated rows carry
 *  no hashtag either but are not scored at all. */
function scoredByTicker(c: Pick<PollCampaign, "hashtag" | "mode">): boolean {
  return c.hashtag === null && c.mode !== "CURATED";
}

/** "$CAT" / "#cat ($CAT)" — how the log names a campaign. */
function labelOf(c: Pick<PollCampaign, "ticker" | "hashtag">): string {
  return c.hashtag ? `#${c.hashtag} ($${c.ticker})` : c.ticker;
}

async function pollAccount(
  account: PollAccount,
  campaigns: PollCampaign[],
  active: PollCampaign[],
  activeIds: string[],
  now: Date,
  io: PollIo,
  summary: PollSummary,
  deadline: Date,
  /** isLastPollHour(now), read once by the caller (see runMarketingPoll). */
  lastHour: boolean
): Promise<"done" | "rate-limited" | "rate-limited-nothing-fetched"> {
  let accessToken = io.decryptToken(account.accessToken);
  if (!accessToken) {
    await io.markAccount(account.id, {
      lastPolledAt: now,
      lastPollError: "TOKEN_UNREADABLE: stored token could not be decrypted — re-link required",
    });
    summary.errors.push(`account @${account.handle}: TOKEN_UNREADABLE`);
    return "done";
  }
  const refresh = async (): Promise<string | null> => {
    const rt = io.decryptToken(account.refreshToken);
    if (!rt) return null;
    const fresh = await io.refreshTokens(account, rt);
    if (fresh) accessToken = fresh;
    return fresh;
  };

  // The fetch floor is the earliest ACTIVE registration: a post can only ever
  // score for a live campaign, so reaching back for a closed one is quota spent
  // on posts that cannot count.
  const plan = planAccountFetches(account, active, now);
  const primary = await io.fetchPosts({
    accessToken,
    xUserId: account.xUserId,
    sinceId: plan.primary.sinceId,
    startTime: plan.primary.startTime,
    maxPages: plan.primary.maxPages,
    refresh,
    now,
    deadline,
  });
  const batches: XFetchedPost[][] = [primary.posts];
  let rateLimitedUntil = primary.rateLimitedUntil;
  let refreshedToken = primary.refreshed;
  // The account deadline passed between two pages and fetchUserPosts stopped
  // there. Nothing further is started for this account: the later passes
  // would only stop at their own first page.
  let stoppedAtDeadline = primary.stoppedAtDeadline === true;

  // Backfill of a hole an earlier run left (see planAccountFetches).
  let backfill: FetchUserPostsResult | null = null;
  if (!rateLimitedUntil && !stoppedAtDeadline && plan.backfill) {
    backfill = await io.fetchPosts({
      accessToken,
      xUserId: account.xUserId,
      sinceId: plan.backfill.sinceId,
      startTime: plan.backfill.startTime,
      untilId: plan.backfill.untilId,
      maxPages: plan.backfill.maxPages,
      refresh: refreshedToken ? null : refresh,
      now,
      deadline,
    });
    batches.push(backfill.posts);
    rateLimitedUntil = backfill.rateLimitedUntil;
    refreshedToken ||= backfill.refreshed;
    stoppedAtDeadline ||= backfill.stoppedAtDeadline === true;
  }

  let refreshed: FetchUserPostsResult | null = null;
  if (!rateLimitedUntil && !stoppedAtDeadline && plan.refresh) {
    refreshed = await io.fetchPosts({
      accessToken,
      xUserId: account.xUserId,
      sinceId: null,
      startTime: plan.refresh.startTime,
      maxPages: plan.refresh.maxPages,
      refresh: refreshedToken ? null : refresh,
      now,
      deadline,
    });
    batches.push(refreshed.posts);
    rateLimitedUntil = refreshed.rateLimitedUntil;
    stoppedAtDeadline ||= refreshed.stoppedAtDeadline === true;
  }

  const all = mergeFetchedPosts(...batches);
  const planned = planPostScores(all, campaigns);
  summary.postsSeen += all.length;
  summary.postsScored += planned.length;
  await io.savePosts(account, planned, now, activeIds);

  // Present on the timeline but planning no score any more (ticker edited
  // out, or every window it named has passed): its ACTIVE-campaign rows go.
  // Closed campaigns' rows are frozen and untouched.
  const plannedIds = new Set(planned.map((p) => p.id));
  const unplanned = all.filter((p) => !plannedIds.has(p.id)).map((p) => p.id);
  if (unplanned.length > 0) await io.clearScores(unplanned, activeIds);

  // Deleted at X: only a window the refresh pass actually walked is
  // authoritative about absence. A fully walked window covers from its
  // start_time; a truncated one only from the oldest post it returned (the
  // boundary post itself is never deleted — `gt`, not `gte`). Nothing is
  // deleted after a 429, because a short read proves nothing.
  if (refreshed && plan.refresh && !rateLimitedUntil) {
    let coveredFrom: Date | null = null;
    if (refreshed.complete) coveredFrom = plan.refresh.startTime;
    else if (refreshed.posts.length > 0) {
      coveredFrom = new Date(Math.min(...refreshed.posts.map((p) => p.postedAt.getTime())));
    }
    if (coveredFrom) {
      const removed = await io.deleteMissingPosts(account.id, coveredFrom, all.map((p) => p.id));
      if (removed > 0) {
        summary.postsRemoved += removed;
        io.log(`[marketing-poll] @${account.handle}: ${removed} stored post(s) no longer on the timeline — removed`);
      }
    }
  }

  const patch: AccountPatch = { lastPollError: null };
  // The cursor ALWAYS advances from the since_id fetch's first page (the
  // refresh window is not ordered relative to it) so the new-post stream
  // never stalls behind a backlog. A walk cut short below page 1 leaves a
  // hole, recorded for tomorrow's until_id backfill rather than skipped.
  if (primary.newestId) patch.pollSinceId = primary.newestId;
  if (!primary.complete && primary.oldestId) {
    patch.pollGapUntilId = primary.oldestId;
    // An older hole that this run's backfill did not finish merges with the
    // new one: [old lower bound, today's oldest). The middle is re-fetched —
    // harmless upsert cost — which keeps the bookkeeping to two columns.
    const olderHoleRemains = !!account.pollGapUntilId && !(backfill && backfill.complete);
    patch.pollGapSinceId = olderHoleRemains ? account.pollGapSinceId : plan.primary.sinceId ?? null;
  } else if (backfill) {
    if (backfill.complete) {
      patch.pollGapUntilId = null;
      patch.pollGapSinceId = null;
    } else if (backfill.oldestId) {
      // Walked part of the way down; resume below what was reached.
      patch.pollGapUntilId = backfill.oldestId;
    }
  }

  const nothingFetched = primary.pages === 0;
  // THE DECISION POINT, 429 arm. A 429 that fetched nothing HOLDS the row at
  // the continuation hours and MARKS it at the day's last hour — the same
  // decision the account loop's catch makes for a transient failure, for
  // the same reason (HOLDS ARE FOR THE CONTINUATION HOURS ONLY, top of
  // file): the limit is per user token, so one account's bucket can stay
  // empty every hour of the evening, and a hold at 11 PM would be every
  // campaign's missing snapshot. Marked, its since_id did not move (no page
  // came, so pollSinceId is not in the patch), and tomorrow's read starts
  // exactly where today's would have.
  const heldByRateLimit = rateLimitedUntil !== null && nothingFetched && !lastHour;
  const rateLimitMarkedAtLastHour = rateLimitedUntil !== null && nothingFetched && lastHour;
  if (rateLimitedUntil) {
    const until = rateLimitedUntil.toISOString();
    patch.lastPollError =
      `RATE_LIMITED until ${until}` +
      (rateLimitMarkedAtLastHour ? " — nothing fetched; marked at the day's last hour so the day could complete, caught up tomorrow" : "");
    summary.rateLimited = true;
    summary.rateLimitedUntil = until;
    if (rateLimitMarkedAtLastHour) summary.markedAtLastHour++;
    summary.errors.push(
      `account @${account.handle}: rate limited until ${until}` +
        (nothingFetched
          ? rateLimitMarkedAtLastHour
            ? " — nothing fetched; marked at the day's last hour so the day can complete, its posts are caught up tomorrow"
            : " — nothing fetched, keeps its place in the queue"
          : " — partial fetch, hole recorded")
    );
  }
  if (stoppedAtDeadline) {
    // The clock's verdict, not X's. The pages that arrived are saved and the
    // hole is recorded above, as after a 429 — but the row stays unread since
    // the day's start: the next hour resumes it through the hole, and the
    // snapshot waits for it (the partial-pie rule, top of file).
    const kept = primary.pages + (backfill?.pages ?? 0) + (refreshed?.pages ?? 0);
    patch.lastPollError = `TIME_BUDGET: the run's account phase ended mid-read — ${kept} page(s) kept, resumes next run`;
    summary.errors.push(
      `account @${account.handle}: account budget spent mid-read — ${kept} page(s) kept, hole recorded, keeps its place in the queue`
    );
  }
  // A run that read none of this account's posts must not send it to the
  // back of the queue (lastPolledAt ASC NULLS FIRST is the rotation) — at
  // the continuation hours; at the last hour the mark is the point. One the
  // deadline cut short has not been read for the day at all, at ANY hour:
  // that is the budget's shortfall, the worker signal, and it stays visible.
  if (!heldByRateLimit && !stoppedAtDeadline) patch.lastPolledAt = now;
  await io.markAccount(account.id, patch);
  if (!rateLimitedUntil) return "done";
  return nothingFetched ? "rate-limited-nothing-fetched" : "rate-limited";
}

async function snapshotCampaign(campaign: PollCampaign, now: Date, io: PollIo, summary: PollSummary): Promise<void> {
  if (!campaign.mint) return;
  const read = await io.readAllocation(campaign);
  const label = labelOf(campaign);

  // Whose allocation is this? (allocationMatchesRegistration explains why
  // an unmatched one is refused rather than adopted.) The creator's wallets
  // are read once: they are the adoption candidates AND, with the on-chain
  // founder, the founder set every farmed snapshot excludes.
  let foreign = false;
  let creatorWallets: string[] = [];
  if (read && campaign.chain === "solana") {
    const chain = campaign.chain;
    creatorWallets = campaign.createdById ? await io.resolveAllWalletsForUser(campaign.createdById, chain) : [];
    const candidates = campaign.createdById
      ? creatorWallets
      : [io.authorityAddress(chain)].filter((w): w is string => !!w);
    const verdict = allocationMatchesRegistration(campaign, read.allocation, candidates, chain);
    if (!verdict.ok) {
      foreign = true;
      const a = read.allocation;
      const why =
        verdict.reason === "BPS_MISMATCH"
          ? `at ${a.allocationBps} bps, registered ${campaign.allocationBps} bps`
          : verdict.reason === "MODE_MISMATCH"
            ? `${a.curated ? "founder-curated" : "farmed"} (threshold ${a.thresholdWallets}, cap ${a.walletCapBps} bps), registered ${campaign.mode} (MODE_MISMATCH)`
            : campaign.createdById
              ? `by ${a.founder}, not one of the creator's wallets`
              : `by ${a.founder}, not the publish authority${candidates.length === 0 ? " (none configured)" : ""}`;
      const line = `campaign ${label}: allocation at ${read.address} was created ${why} — not adopted`;
      summary.errors.push(line);
      io.log(`[marketing-poll] ${line}`);
    }
  }

  // Discovery: the launchpad created the allocation inside the launch
  // transaction, which no route of ours observed — the metadata route only
  // registered the campaign — so the poll is where the DB learns the clocks.
  if (read && !foreign && (!campaign.onchainAddress || !campaign.launchAt || !campaign.claimEnd)) {
    await io.updateCampaign(campaign.id, {
      onchainAddress: read.address,
      onchainDiscoveredAt: now,
      launchAt: new Date(Number(read.allocation.launchAt) * 1000),
      claimEnd: new Date(Number(read.allocation.claimEnd) * 1000),
      taxEnd: new Date(Number(read.allocation.taxEnd) * 1000),
      status: "FUNDED",
    });
    io.log(`[marketing-poll] ${label}: allocation discovered at ${read.address}`);
  }
  // The pull's registry row follows the CHAIN's clock (§3.5): activeUntil is
  // corrected to claim_end — the registration only knew creation + window —
  // and an adopted allocation is proof enough that the launch exists, so a
  // registry row an unverified first save could not write is written here.
  // Every run, not only at discovery: it is one keyed read, and it is what
  // the completeness gate below reads anyway.
  let pull: { lastPulledAt: Date | null; lastCursor: string | null } | null = null;
  if (read && !foreign && campaign.hashtag) {
    pull = await io.syncGrindHashtag(campaign, {
      activeFrom: new Date(Number(read.allocation.launchAt) * 1000),
      activeUntil: new Date(Number(read.allocation.claimEnd) * 1000),
    });
  }

  // ── The settle keeper (§3.5) ──
  // settle_marketing is permissionless and BURNS the vault's remainder (O11):
  // at claim_end when the threshold was never met, after the grace when it
  // was. Nobody else is obliged to send it, so the poll does — that is what
  // makes "the allocation burns and supply reverts to one billion" true
  // rather than a promise. Curated allocations too (unpublished slices burn
  // at claim_end; unclaimed ones after the grace). Only adopted allocations:
  // a foreign one is not ours to account for.
  if (read && !foreign && settleDue(read.allocation, now)) {
    let tx: string | null = null;
    let failed = false;
    try {
      tx = await io.settle(campaign);
    } catch (e) {
      failed = true;
      summary.errors.push(`campaign ${label}: settle failed: ${errMsg(e)} — retried next run`);
    }
    if (tx) {
      summary.settlesSent++;
      await io.updateCampaign(campaign.id, { status: "CLOSED" });
      io.log(`[marketing-poll] ${label}: settled — the allocation's remainder burned (${tx}); closed`);
      return;
    }
    // Not sent (no key, or it failed): the campaign stays open so the next
    // run tries again, even past the grace — closing it here would leave a
    // vault nobody is going to burn.
    io.log(
      `[marketing-poll] ${label}: settle due but not sent` +
        (failed ? "" : " — no authority key configured; anyone may send settle_marketing") +
        " — left open"
    );
    const pending = decideSnapshot(campaign, read, now, foreign);
    if (pending.kind === "skip" && pending.reason === "CLAIM_WINDOW_CLOSED") {
      await reconcilePublished(campaign, read.allocation, now, io, summary);
    }
    return;
  }

  const decision = decideSnapshot(campaign, read, now, foreign);
  // A publish that landed but was never recorded must be repaired whether or
  // not a new snapshot is due — during the grace window too, when the proof
  // route still serves claims against it.
  if (read && !foreign && (decision.kind === "snapshot" || (decision.kind === "skip" && decision.reason === "CLAIM_WINDOW_CLOSED"))) {
    // Founder-curated (review [6]): the founder's publish is recorded by its
    // own browser's request, which can lag the chain or never arrive; this
    // run records it from the chain — first, so the reconcile below finds
    // the row and fills a missing signature the same way as a farmed one.
    if (campaign.mode === "CURATED" && read.allocation.curated) {
      await reconcileCuratedRecord(campaign, read.allocation, io, summary);
    }
    await reconcilePublished(campaign, read.allocation, now, io, summary);
  }
  if (decision.kind === "close") {
    await io.updateCampaign(campaign.id, { status: "CLOSED" });
    io.log(`[marketing-poll] ${label}: closed (${decision.reason})`);
    return;
  }
  if (decision.kind === "skip") {
    if (decision.reason === "UNSUPPORTED_CHAIN") {
      summary.errors.push(`campaign ${label}: chain "${campaign.chain}" has no allocation program`);
    } else if (decision.reason === "EVM_DEFERRED") {
      // Not an error: the product decision is recorded in the spec, and a
      // daily red line for it would train operators to ignore the list.
      io.log(`[marketing-poll] ${label}: robinhood campaign skipped — the EVM allocation is deferred`);
    }
    return;
  }
  const chain = campaign.chain as MarketingChain;
  const allocation = read!.allocation;

  // Founder-curated: the founder signs its own slices (publish_curated_
  // snapshot); the program refuses this authority's publish on it
  // (MarketingCuratedFounderPublish, 6100). Nothing to build here.
  if (campaign.mode === "CURATED" || allocation.curated) {
    io.log(`[marketing-poll] ${label}: founder-curated — the founder publishes its slices; the server never does`);
    return;
  }

  // Intent vs enforced: publish only when the founder's chosen mode is the
  // one the chain enforces.
  const gate = await io.readGate(campaign);
  const drift = gateDrift(campaign.mode, gate);
  if (drift) {
    summary.deferrals.push({ campaign: label, reason: drift });
    io.log(
      `[marketing-poll] ${label}: snapshot deferred (${drift}) — ` +
        (drift === "GATE_NOT_ON_CHAIN"
          ? "the founder chose Whitelist but the chain still enforces Open; nothing is published until the list is saved and switched on chain"
          : "the founder chose Open but the chain enforces a whitelist; nothing is published until the two agree")
    );
    return;
  }

  // Scores: GrindScore for a hashtag campaign — only once the grind pull has
  // finished the tag (a board cut mid-pull is a partial pie) — XEngagementScore
  // for a legacy ticker row.
  let scores: ScoreRow[];
  if (campaign.hashtag) {
    if (!grindPullComplete(pull, now)) {
      summary.deferrals.push({ campaign: label, reason: "GRIND_PULL_INCOMPLETE" });
      io.log(
        `[marketing-poll] ${label}: snapshot deferred (GRIND_PULL_INCOMPLETE) — the X pull has not finished #${campaign.hashtag} ` +
          `since ${latestGrindPullStart(now).toISOString()}` +
          (pull === null ? " (no registry row for this mint)" : pull.lastCursor !== null ? " (part of its history is still unread at the page cap; the next pull reads it behind the head)" : "")
      );
      return;
    }
    scores = await io.loadGrindScores(campaign.hashtag);
  } else {
    scores = await io.loadScores(campaign.id);
  }
  const members = await io.readMembers(campaign);
  const wallets = await io.resolveWalletLists(
    scores.map((s) => s.userId),
    chain
  );
  const founderWallets = [...creatorWallets, allocation.founder];
  const planned = planModeLeaves({
    mode: gate?.mode ?? "OPEN",
    scores,
    wallets,
    members,
    founderWallets,
    chain,
  });
  if (planned.cut > 0) {
    summary.leavesCut += planned.cut;
    io.log(
      `[marketing-poll] ${label}: ${planned.eligible} wallets earned a leaf — the top ${planned.leaves.length} by points are published, ` +
        `${planned.cut} cut by the ${MAX_SNAPSHOT_LEAVES}-leaf limit (a deeper proof cannot fit a claim transaction)`
    );
  }
  if (planned.leaves.length === 0) {
    const k = planned.skipped;
    io.log(
      `[marketing-poll] ${label}: no leaves (scores=${scores.length}, no wallet=${k.noWallet}, zero=${k.zero}, ` +
        `removed=${k.removed}, not approved=${k.notApproved}, founder=${k.founder})`
    );
    return;
  }
  const built = buildSnapshot(planned.leaves, chain, allocation.totalPoints);
  if (built.rootHex === allocation.snapshotRoot) {
    io.log(`[marketing-poll] ${label}: root unchanged (${built.participantCount} wallets) — nothing to publish`);
    return;
  }

  const version = Math.max(campaign.lastSnapshotVersion, allocation.snapshotVersion) + 1;
  // The row and the lastSnapshotVersion bump land together (writeSnapshot's
  // contract, review [3]) — never a version row the campaign does not know.
  const snapshotId = await io.writeSnapshot(campaign.id, built, version, now);
  summary.snapshotsWritten++;

  const tx = await io.publish(campaign, built);
  if (!tx) {
    summary.publishSkipped++;
    io.log(
      `[marketing-poll] ${label}: snapshot v${version} written (root ${built.rootHex.slice(0, 16)}…) — ` +
        `PUBLISH SKIPPED: no authority key configured for ${chain}`
    );
    return;
  }
  await io.markSnapshotPublished(snapshotId, tx, now);
  summary.snapshotsPublished++;
  io.log(
    `[marketing-poll] ${label}: snapshot v${version} published ${tx}` +
      (built.totalPoints > built.leafPoints ? ` (total_points held at the on-chain ${built.totalPoints} — the pruned share burns at settle)` : "")
  );
}

/**
 * The chain holds root R; the newest row with root R says publishedTx null.
 * That is a publish that landed without being recorded (confirmation timed
 * out after inclusion, or the database write after the send failed). Left
 * alone, "root unchanged" would skip it forever and /api/marketing/proof
 * would keep serving the PREVIOUS root's proofs, which the program rejects.
 * The real signature is read from the chain's history; nothing is invented —
 * when none is found the row stays honest and unpublished.
 *
 * Versions are NOT compared. Rows are numbered max(db, chain) + 1 and written
 * BEFORE the publish, so every publish the poll could not send (no authority
 * key — the default on a fresh deployment — or a failed send) leaves the row
 * version ahead of the chain's for good. A "chain has not reached this row"
 * guard on the version would then refuse this repair forever; root equality
 * is the test that matters, because the program pays against root R whatever
 * number either side gave it (claim.ts documents the same divergence).
 */
async function reconcilePublished(
  campaign: PollCampaign,
  allocation: AllocationView,
  now: Date,
  io: PollIo,
  summary: PollSummary
): Promise<void> {
  if (allocation.snapshotVersion === 0) return; // the zero root was never published
  try {
    const row = await io.latestSnapshotForRoot(campaign.id, allocation.snapshotRoot);
    if (!row || row.publishedTx !== null) return;
    const tx = await io.findPublishTx(campaign);
    if (!tx) {
      io.log(
        `[marketing-poll] ${campaign.ticker}: snapshot v${row.version} matches the on-chain root but no publish tx was found — left unpublished`
      );
      return;
    }
    await io.markSnapshotPublished(row.id, tx, now);
    summary.snapshotsPublished++;
    summary.snapshotsReconciled++;
    io.log(`[marketing-poll] ${campaign.ticker}: reconciled v${row.version} with on-chain root (${tx})`);
  } catch (e) {
    summary.errors.push(`campaign ${campaign.ticker}: reconcile failed: ${errMsg(e)}`);
  }
}

/**
 * Founder-curated: record the founder's own publish from the chain (review
 * [6]). The slices go live on chain the moment publish_curated_snapshot
 * confirms, but their snapshot rows — what /api/marketing/proof serves — are
 * written by a creator-authenticated request (the composer's record POST, the
 * dashboard's GET). One that answered before the server's RPC saw the
 * publish (NOT_PUBLISHED), or never arrived, left recipients with no proof
 * while the keeper burned their slices after the grace. Every run now records
 * it. A refusal is not an error of this run: NOT_PUBLISHED means nothing was
 * published, CURATED_ROOT_MISMATCH that the chain's slices are not the
 * staged ones (the dashboard says so to the founder) — both logged, neither
 * a write. A failure is recorded and the run continues.
 */
async function reconcileCuratedRecord(
  campaign: PollCampaign,
  allocation: AllocationView,
  io: PollIo,
  summary: PollSummary
): Promise<void> {
  const label = labelOf(campaign);
  try {
    const r = await io.reconcileCurated(campaign, allocation);
    if (!r.ok) {
      if (r.code !== "NOT_PUBLISHED") io.log(`[marketing-poll] ${label}: curated record not written (${r.code})`);
      return;
    }
    if (r.recorded) {
      summary.curatedRecorded++;
      io.log(`[marketing-poll] ${label}: recorded the founder's published slices v${r.version} from the chain — their proofs are served now`);
    }
  } catch (e) {
    summary.errors.push(`campaign ${label}: curated record failed: ${errMsg(e)} — retried next run`);
  }
}

/* ── Default IO: Prisma + X API + RPC ────────────────────────────────── */
//
// Dynamically imported so this module's static import graph carries no
// PrismaClient and no RPC client — the verify gate imports the planners
// above with nothing but Intl, regexes and node:crypto behind them.

export async function defaultPollIo(): Promise<PollIo> {
  const [{ prisma }, { Prisma }, tokenCrypto, oauth, api, campaignsLib, solana, evm, web3, encode, { getConnection }, bs58mod, preLaunch] =
    await Promise.all([
      import("@/lib/prisma"),
      import("@prisma/client"),
      import("@/lib/marketing/x/tokenCrypto"),
      import("@/lib/marketing/x/oauth"),
      import("@/lib/marketing/x/api"),
      import("@/lib/marketing/campaigns"),
      import("@/lib/marketing/onchain/solana"),
      import("@/lib/marketing/onchain/evm"),
      import("@solana/web3.js"),
      import("@/lib/marketing/onchain/encode"),
      import("@/lib/solanaConfig"),
      import("bs58"),
      import("@/lib/marketing/preLaunchServer"),
    ]);
  const bs58 = bs58mod.default;
  /** The settle's priority fee — the publish's own knob, read the same way
   *  (onchain/solana.ts): a modest fixed fee, overridable for a congested day. */
  const settleCuPrice = (): number => {
    const raw = Number(process.env.MARKETING_PUBLISH_CU_PRICE_MICRO_LAMPORTS);
    return Number.isFinite(raw) && raw >= 0 ? Math.floor(raw) : 10_000;
  };

  // One predicate for the load and both counts, so the gate, the page and the
  // recount can never disagree about which rows are "unread since the start".
  const unpolledSince = (since: Date) => ({
    revokedAt: null,
    OR: [{ lastPolledAt: null }, { lastPolledAt: { lt: since } }],
  });

  const campaignSelect = {
    id: true,
    ticker: true,
    chain: true,
    mint: true,
    status: true,
    registeredAt: true,
    allocationBps: true,
    createdById: true,
    onchainAddress: true,
    launchAt: true,
    claimEnd: true,
    taxEnd: true,
    lastSnapshotVersion: true,
  } as const;

  return {
    async loadCampaigns() {
      // DEPLOY-ORDER SAFETY: until prisma/sql/2026-10-17-pre-launch-marketing.sql
      // is applied there is no `mode` / `hashtag` column to select, and every
      // row is what it was — a legacy ticker campaign, OPEN. The probe is
      // strict (it throws on an unreachable database), so this read still
      // fails loudly when it should (scripts/verify-cron-db-honesty.ts).
      if (!(await campaignsLib.preLaunchSchemaReady())) {
        const rows = await prisma.marketingCampaign.findMany({ select: campaignSelect, orderBy: { registeredAt: "asc" } });
        return rows.map((r) => ({ ...r, hashtag: null, mode: "OPEN" as const }));
      }
      return prisma.marketingCampaign.findMany({
        select: { ...campaignSelect, hashtag: true, mode: true },
        orderBy: { registeredAt: "asc" },
      });
    },

    async loadAccounts(limit, notPolledSince) {
      return prisma.xAccount.findMany({
        where: unpolledSince(notPolledSince),
        select: {
          id: true,
          userId: true,
          xUserId: true,
          handle: true,
          accessToken: true,
          refreshToken: true,
          pollSinceId: true,
          pollGapSinceId: true,
          pollGapUntilId: true,
          lastPolledAt: true,
        },
        orderBy: { lastPolledAt: { sort: "asc", nulls: "first" } },
        take: limit,
      });
    },

    countAccounts: () => prisma.xAccount.count({ where: { revokedAt: null } }),

    countAccountsUnpolledSince: (since) => prisma.xAccount.count({ where: unpolledSince(since) }),

    decryptToken: (stored) => tokenCrypto.decryptXToken(stored),

    async refreshTokens(account, refreshToken) {
      let set: Awaited<ReturnType<typeof oauth.refreshAccessToken>>;
      try {
        set = await oauth.refreshAccessToken({ refreshToken });
      } catch (e) {
        // invalid_grant = the user revoked us at X. Anything else is transient.
        if (e instanceof oauth.XOAuthError && e.code === "invalid_grant") {
          await prisma.xAccount.update({
            where: { id: account.id },
            data: { revokedAt: new Date(), lastPollError: "REVOKED_AT_X: refresh token rejected (invalid_grant)" },
          });
        }
        return null;
      }
      // Persist BEFORE returning: X rotates refresh tokens, so the old one is
      // already dead and a crash here would lose the grant.
      await prisma.xAccount.update({
        where: { id: account.id },
        data: {
          accessToken: tokenCrypto.encryptXToken(set.accessToken),
          refreshToken: set.refreshToken ? tokenCrypto.encryptXToken(set.refreshToken) : undefined,
          tokenExpiresAt: set.expiresAt,
          scopes: set.scope,
        },
      });
      return set.accessToken;
    },

    fetchPosts: (args) => api.fetchUserPosts(args),

    async savePosts(account, posts, now, activeCampaignIds) {
      for (const p of posts) {
        const scoredIds = p.scores.map((s) => s.campaignId);
        await prisma.$transaction([
          prisma.xPost.upsert({
            where: { id: p.id },
            create: {
              id: p.id,
              xAccountId: account.id,
              authorXUserId: account.xUserId,
              kind: p.kind,
              text: p.text,
              postedAt: p.postedAt,
              likeCount: p.metrics.likeCount,
              replyCount: p.metrics.replyCount,
              repostCount: p.metrics.repostCount,
              quoteCount: p.metrics.quoteCount,
              tickers: p.tickers,
            },
            update: {
              kind: p.kind,
              text: p.text,
              likeCount: p.metrics.likeCount,
              replyCount: p.metrics.replyCount,
              repostCount: p.metrics.repostCount,
              quoteCount: p.metrics.quoteCount,
              tickers: p.tickers,
            },
          }),
          ...p.scores.map((s) =>
            prisma.xPostScore.upsert({
              where: { postId_campaignId: { postId: p.id, campaignId: s.campaignId } },
              create: { postId: p.id, campaignId: s.campaignId, points: new Prisma.Decimal(s.points.toFixed(6)) },
              update: { points: new Prisma.Decimal(s.points.toFixed(6)), computedAt: now },
            })
          ),
          // Only ACTIVE campaigns this post no longer credits lose their row;
          // a closed campaign's row is history and stays as it was.
          prisma.xPostScore.deleteMany({
            where: { postId: p.id, campaignId: { in: activeCampaignIds, notIn: scoredIds } },
          }),
        ]);
      }
    },

    async clearScores(postIds, activeCampaignIds) {
      if (postIds.length === 0 || activeCampaignIds.length === 0) return;
      await prisma.xPostScore.deleteMany({
        where: { postId: { in: postIds }, campaignId: { in: activeCampaignIds } },
      });
    },

    async deleteMissingPosts(accountId, coveredFrom, keepIds) {
      // XPostScore cascades (schema: onDelete Cascade), so the recompute that
      // follows drops the points with the post.
      const r = await prisma.xPost.deleteMany({
        where: { xAccountId: accountId, postedAt: { gt: coveredFrom }, id: { notIn: keepIds } },
      });
      return r.count;
    },

    async markAccount(accountId, patch) {
      await prisma.xAccount.update({ where: { id: accountId }, data: patch });
    },

    async recomputeScores(campaignIds) {
      for (const campaignId of campaignIds) {
        const rows = await prisma.xPostScore.findMany({
          where: { campaignId },
          select: { points: true, post: { select: { xAccount: { select: { userId: true } } } } },
        });
        const agg = new Map<string, { points: InstanceType<typeof Prisma.Decimal>; postCount: number }>();
        for (const r of rows) {
          const userId = r.post.xAccount.userId;
          const cur = agg.get(userId) ?? { points: new Prisma.Decimal(0), postCount: 0 };
          cur.points = cur.points.plus(r.points);
          cur.postCount += 1;
          agg.set(userId, cur);
        }
        const writes = [...agg.entries()].map(([userId, v]) =>
          prisma.xEngagementScore.upsert({
            where: { campaignId_userId: { campaignId, userId } },
            create: { campaignId, userId, points: v.points, postCount: v.postCount },
            update: { points: v.points, postCount: v.postCount },
          })
        );
        // Users whose every scored post is gone (removed by deleteMissingPosts,
        // cleared by clearScores, or re-split to zero) must not keep a stale row.
        await prisma.$transaction([
          ...writes,
          prisma.xEngagementScore.deleteMany({ where: { campaignId, userId: { notIn: [...agg.keys()] } } }),
        ]);
      }
    },

    async loadScores(campaignId) {
      const rows = await prisma.xEngagementScore.findMany({
        where: { campaignId },
        select: { userId: true, points: true },
      });
      return rows.map((r) => ({ userId: r.userId, points: r.points.toString() }));
    },

    async loadGrindScores(tag) {
      const rows = await prisma.grindScore.findMany({
        where: { tag, userId: { not: null } },
        select: { userId: true, score: true },
      });
      // toFixed(), not toString(): a Decimal prints in exponent form past
      // 1e21 or below 1e-7, which millipointsFromDecimalString would read as
      // garbage (0n — dropped). Fixed notation is exact at any magnitude.
      return rows.map((r) => ({ userId: r.userId as string, points: r.score.toFixed() }));
    },

    async syncGrindHashtag(campaign, clock) {
      const tag = campaign.hashtag;
      if (!tag || !campaign.mint) return null;
      const row = await prisma.grindHashtag.findUnique({
        where: { tag },
        select: { id: true, mint: true, activeUntil: true, lastPulledAt: true, lastCursor: true },
      });
      if (row) {
        if (row.mint !== campaign.mint) {
          console.error(`[marketing-poll] #${tag} is in the pull's registry for another mint (${row.mint ?? "none"}) — not re-pointed`);
          return null;
        }
        if (row.activeUntil.getTime() !== clock.activeUntil.getTime()) {
          await prisma.grindHashtag.update({ where: { id: row.id }, data: { activeUntil: clock.activeUntil } });
        }
        return { lastPulledAt: row.lastPulledAt, lastCursor: row.lastCursor };
      }
      try {
        await prisma.grindHashtag.create({
          data: { tag, mint: campaign.mint, kind: "MARKETING", activeFrom: clock.activeFrom, activeUntil: clock.activeUntil },
        });
      } catch (e) {
        // Another writer (a verifying metadata retry) won the race: re-read.
        if (!(e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002")) throw e;
        const again = await prisma.grindHashtag.findUnique({ where: { tag }, select: { mint: true, lastPulledAt: true, lastCursor: true } });
        return again && again.mint === campaign.mint ? { lastPulledAt: again.lastPulledAt, lastCursor: again.lastCursor } : null;
      }
      return { lastPulledAt: null, lastCursor: null };
    },

    resolveWalletLists: (userIds, chain) => campaignsLib.resolveWalletListsForUsers(userIds, chain),

    resolveAllWalletsForUser: (userId, chain) => campaignsLib.resolveAllWalletsForUser(userId, chain),

    authorityAddress: (chain) => (chain === "solana" ? solana.authorityAddress() : evm.authorityAddress()),

    async readAllocation(campaign) {
      if (!campaign.mint) return null;
      if (campaign.chain === "solana") {
        const r = await solana.readAllocation(campaign.mint);
        return r ? { address: r.address, allocation: r.allocation } : null;
      }
      if (campaign.chain === "robinhood") {
        // The deferred twin's seam (always null today). Its shape predates the
        // modes, so the farmed defaults are filled in — never a curated read.
        const r = await evm.readAllocation(campaign.mint);
        return r
          ? {
              address: r.address,
              allocation: {
                ...r.allocation,
                totalPoints: 0n,
                thresholdWallets: thresholdWalletsForBps(r.allocation.allocationBps),
                walletCapBps: DEFAULT_WALLET_CAP_BPS,
                curated: false,
                settled: r.allocation.swept,
              },
            }
          : null;
      }
      return null;
    },

    async readGate(campaign) {
      if (campaign.chain !== "solana" || !campaign.mint) return null;
      const r = await solana.readMarketingGate(getConnection(), campaign.mint);
      const g = r?.gate ?? null;
      return g ? { mode: g.mode, version: g.version, approvedCount: g.approvedCount } : null;
    },

    async readMembers(campaign) {
      if (campaign.chain !== "solana" || !campaign.mint) return [];
      const rows = await solana.readMarketingMembers(getConnection(), campaign.mint);
      return rows.map((m) => ({ wallet: m.wallet, status: m.status }));
    },

    async settle(campaign) {
      if (campaign.chain !== "solana" || !campaign.mint) return null;
      // The publish authority pays, as for the daily publish (an ops choice
      // — settle_marketing is permissionless and pays nobody).
      const authority = solana.authorityKeypair();
      if (!authority) return null;
      const connection = getConnection();
      const mint = new web3.PublicKey(campaign.mint);
      // The mint's own owner is its token program (every split mint is
      // Token-2022, but the chain says so rather than this file assuming it).
      const mintInfo = await connection.getAccountInfo(mint, "confirmed");
      if (!mintInfo) throw new Error(`mint ${campaign.mint} not found on chain`);
      const tx = new web3.Transaction().add(
        web3.ComputeBudgetProgram.setComputeUnitPrice({ microLamports: settleCuPrice() }),
        encode.ixSettle({ mint, tokenProgram: mintInfo.owner })
      );
      tx.feePayer = authority.publicKey;
      try {
        return await web3.sendAndConfirmTransaction(connection, tx, [authority], { commitment: "confirmed" });
      } catch (e) {
        // CONFIRMATION IS NOT INCLUSION (onchain/solana.ts's header): a tx
        // that landed while the confirmation poll expired is a settle that
        // happened. Re-read; settled → its signature, else rethrow.
        const fromError = (e as { signature?: unknown } | null)?.signature;
        const sig = typeof fromError === "string" && fromError ? fromError : tx.signature ? bs58.encode(tx.signature) : null;
        if (sig) {
          const after = await solana.readAllocation(mint, connection).catch(() => null);
          if (after?.allocation.settled) return sig;
        }
        throw e;
      }
    },

    async updateCampaign(campaignId, patch) {
      // `select` is load-bearing (review [3]): without it Prisma reads the
      // whole row back, every 2026-10-17 column included, and the update
      // throws "column does not exist" until the SQL is applied — on every
      // discovery, close and settle of every legacy campaign.
      await prisma.marketingCampaign.update({ where: { id: campaignId }, data: patch, select: { id: true } });
    },

    async writeSnapshot(campaignId, snapshot, version, now) {
      // ONE transaction (review [3]): the version row and the campaign's
      // lastSnapshotVersion land together or not at all.
      const [row] = await prisma.$transaction([
        prisma.marketingSnapshot.create({
          data: {
            campaignId,
            version,
            root: snapshot.rootHex,
            totalPoints: snapshot.totalPoints,
            participantCount: snapshot.participantCount,
            createdAt: now,
            leaves: {
              createMany: {
                data: snapshot.leaves.map((l) => ({
                  wallet: l.wallet,
                  userId: l.userId,
                  points: l.points,
                  index: l.index,
                })),
              },
            },
          },
          select: { id: true },
        }),
        prisma.marketingCampaign.update({
          where: { id: campaignId },
          data: { lastSnapshotVersion: version },
          select: { id: true },
        }),
      ]);
      return row.id;
    },

    async reconcileCurated(campaign, allocation) {
      if (campaign.chain !== "solana" || !campaign.mint) return { ok: false, code: "NOT_CURATED" };
      const r = await preLaunch.reconcileCurated(
        { id: campaign.id, mint: campaign.mint, lastSnapshotVersion: campaign.lastSnapshotVersion },
        allocation,
        null
      );
      return r.ok ? { ok: true, recorded: r.recorded, version: r.version } : { ok: false, code: r.code };
    },

    async publish(campaign, snapshot) {
      const args = { root: snapshot.root, totalPoints: snapshot.totalPoints, participantCount: snapshot.participantCount };
      if (campaign.chain === "solana") return solana.publishSnapshot({ mint: campaign.mint!, ...args });
      if (campaign.chain === "robinhood") return evm.publishSnapshot({ token: campaign.mint!, ...args });
      return null;
    },

    async markSnapshotPublished(snapshotId, tx, at) {
      await prisma.marketingSnapshot.update({
        where: { id: snapshotId },
        data: { publishedTx: tx, publishedAt: at },
      });
    },

    async latestSnapshotForRoot(campaignId, rootHex) {
      return prisma.marketingSnapshot.findFirst({
        where: { campaignId, root: rootHex },
        orderBy: { version: "desc" },
        select: { id: true, version: true, publishedTx: true },
      });
    },

    async findPublishTx(campaign) {
      if (!campaign.mint) return null;
      // A founder-curated root was published by the founder's own
      // publish_curated_snapshot, which the farmed lookup's log match does
      // not recognise.
      if (campaign.chain === "solana" && campaign.mode === "CURATED") return preLaunch.findCuratedPublishSignature(campaign.mint);
      if (campaign.chain === "solana") return solana.findPublishSnapshotSignature(campaign.mint);
      if (campaign.chain === "robinhood") return evm.findSnapshotPublishedTx(campaign.mint);
      return null;
    },

    log: (line) => console.log(line),
  };
}
