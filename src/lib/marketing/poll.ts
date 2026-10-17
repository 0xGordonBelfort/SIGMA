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

import "server-only";
import { CLAIM_GRACE_SECS, POLL_LAST_HOUR_EASTERN } from "@/lib/marketing/constants";
import { easternHour, isPollHourEastern, isSevenPmEastern, todaysPollStart } from "@/lib/marketing/eastern";
import { findTickers } from "@/lib/marketing/tickerMatch";
import { millipointsFromDecimalString, postPoints, splitAcross } from "@/lib/marketing/scoring";
import { buildTree, leafEvm, leafSolana, toHex } from "@/lib/marketing/merkle";
import type { MarketingCampaignStatus, MarketingChain, MerkleLeaf, XPostKind } from "@/lib/marketing/types";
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
  campaign: Pick<PollCampaign, "allocationBps">,
  allocation: Pick<AllocationView, "founder" | "allocationBps">,
  founderCandidates: ReadonlyArray<string>,
  chain: MarketingChain
): { ok: true } | { ok: false; reason: "BPS_MISMATCH" | "FOUNDER_MISMATCH" } {
  if (allocation.allocationBps !== campaign.allocationBps) return { ok: false, reason: "BPS_MISMATCH" };
  const eq = (a: string, b: string) =>
    chain === "solana" ? a.trim() === b.trim() : a.trim().toLowerCase() === b.trim().toLowerCase();
  if (!founderCandidates.some((w) => eq(w, allocation.founder))) return { ok: false, reason: "FOUNDER_MISMATCH" };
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
  totalPoints: bigint;
  participantCount: number;
  /** Sorted tree order — `index` is what the proof route looks up by. */
  leaves: Array<PlannedLeaf & { index: number }>;
}

/** Hash + sort + build. Chain picks the leaf byte layout (§2.5). */
export function buildSnapshot(leaves: ReadonlyArray<PlannedLeaf>, chain: MarketingChain): BuiltSnapshot {
  const hashed: Array<{ leaf: MerkleLeaf; planned: PlannedLeaf }> = leaves.map((l) => ({
    leaf: chain === "solana" ? leafSolana(l.wallet, l.points) : leafEvm(l.wallet, l.points),
    planned: l,
  }));
  const tree = buildTree(hashed.map((h) => h.leaf));
  const byHash = new Map(hashed.map((h) => [toHex(h.leaf.hash), h.planned]));
  const ordered = tree.leaves.map((leaf, index) => ({ ...byHash.get(toHex(leaf.hash))!, index }));
  const totalPoints = ordered.reduce((s, l) => s + l.points, 0n);
  return { root: tree.root, rootHex: toHex(tree.root), totalPoints, participantCount: ordered.length, leaves: ordered };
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
  loadScores(campaignId: string): Promise<ScoreRow[]>;
  resolveWallets(userIds: string[], chain: MarketingChain): Promise<Map<string, string>>;
  /** EVERY wallet the user has on the chain (membership test, not payout). */
  resolveAllWalletsForUser(userId: string, chain: MarketingChain): Promise<string[]>;
  /** The publish authority's address on the chain, or null when unset. */
  authorityAddress(chain: MarketingChain): string | null;
  /** Null when the mint has no allocation / the program is not configured;
   *  THROWS on an RPC failure. */
  readAllocation(campaign: PollCampaign): Promise<AllocationRead | null>;
  updateCampaign(campaignId: string, patch: CampaignPatch): Promise<void>;
  writeSnapshot(campaignId: string, snapshot: BuiltSnapshot, version: number, now: Date): Promise<string>;
  /** The tx signature/hash, or null when no authority key is configured. */
  publish(campaign: PollCampaign, snapshot: BuiltSnapshot): Promise<string | null>;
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
  const errors: string[] = [];
  const summary: PollSummary = {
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
    errors,
  };

  // Not wrapped: an unreachable database must throw out of here.
  const campaigns = await io.loadCampaigns();
  // Closed campaigns stay in the planner's divisor only (see planPostScores);
  // every other step — fetch floor, totals, snapshots — is about live ones.
  const active = campaigns.filter((c) => c.status !== "CLOSED");
  const activeIds = active.map((c) => c.id);
  summary.campaigns = active.length;

  // ── Accounts ──
  if (active.length === 0) {
    io.log("[marketing-poll] no active campaigns — timelines not fetched");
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
        const outcome = await pollAccount(account, campaigns, active, activeIds, now, io, summary, deadline, lastHour);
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
  if (summary.accountsRemaining > 0 || summary.recountFailed) {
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
      `[marketing-poll] ${unread} — snapshot deferred for ${active.length} campaign(s) to ` +
        (lastHour ? `tomorrow: this was the day's last continuation hour, and ${shortfall}` : "the next continuation hour")
    );
    summary.snapshotsDeferred = active.length;
    summary.publishSkipped += active.length;
    return summary;
  }
  for (const campaign of active) {
    try {
      await snapshotCampaign(campaign, now, io, summary);
    } catch (e) {
      errors.push(`campaign ${campaign.ticker}: ${errMsg(e)}`);
    }
  }

  return summary;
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

  // Whose allocation is this? (allocationMatchesRegistration explains why
  // an unmatched one is refused rather than adopted.)
  let foreign = false;
  if (read && campaign.chain === "solana") {
    const chain = campaign.chain;
    const candidates = campaign.createdById
      ? await io.resolveAllWalletsForUser(campaign.createdById, chain)
      : [io.authorityAddress(chain)].filter((w): w is string => !!w);
    const verdict = allocationMatchesRegistration(campaign, read.allocation, candidates, chain);
    if (!verdict.ok) {
      foreign = true;
      const a = read.allocation;
      const why =
        verdict.reason === "BPS_MISMATCH"
          ? `at ${a.allocationBps} bps, registered ${campaign.allocationBps} bps`
          : campaign.createdById
            ? `by ${a.founder}, not one of the creator's wallets`
            : `by ${a.founder}, not the publish authority${candidates.length === 0 ? " (none configured)" : ""}`;
      const line = `campaign ${campaign.ticker}: allocation at ${read.address} was created ${why} — not adopted`;
      summary.errors.push(line);
      io.log(`[marketing-poll] ${line}`);
    }
  }

  // Discovery: the launchpad created the allocation inside the launch
  // transaction, which no route of ours observed — the metadata route only
  // registered the ticker — so the poll is where the DB learns the clocks.
  if (read && !foreign && (!campaign.onchainAddress || !campaign.launchAt || !campaign.claimEnd)) {
    await io.updateCampaign(campaign.id, {
      onchainAddress: read.address,
      onchainDiscoveredAt: now,
      launchAt: new Date(Number(read.allocation.launchAt) * 1000),
      claimEnd: new Date(Number(read.allocation.claimEnd) * 1000),
      taxEnd: new Date(Number(read.allocation.taxEnd) * 1000),
      status: "FUNDED",
    });
    io.log(`[marketing-poll] ${campaign.ticker}: allocation discovered at ${read.address}`);
  }

  const decision = decideSnapshot(campaign, read, now, foreign);
  // A publish that landed but was never recorded must be repaired whether or
  // not a new snapshot is due — during the grace window too, when the proof
  // route still serves claims against it.
  if (read && !foreign && (decision.kind === "snapshot" || (decision.kind === "skip" && decision.reason === "CLAIM_WINDOW_CLOSED"))) {
    await reconcilePublished(campaign, read.allocation, now, io, summary);
  }
  if (decision.kind === "close") {
    await io.updateCampaign(campaign.id, { status: "CLOSED" });
    io.log(`[marketing-poll] ${campaign.ticker}: closed (${decision.reason})`);
    return;
  }
  if (decision.kind === "skip") {
    if (decision.reason === "UNSUPPORTED_CHAIN") {
      summary.errors.push(`campaign ${campaign.ticker}: chain "${campaign.chain}" has no allocation program`);
    } else if (decision.reason === "EVM_DEFERRED") {
      // Not an error: the product decision is recorded in the spec, and a
      // daily red line for it would train operators to ignore the list.
      io.log(`[marketing-poll] ${campaign.ticker}: robinhood campaign skipped — the EVM allocation is deferred`);
    }
    return;
  }
  const chain = campaign.chain as MarketingChain;
  const allocation = read!.allocation;

  const scores = await io.loadScores(campaign.id);
  const wallets = await io.resolveWallets(
    scores.map((s) => s.userId),
    chain
  );
  const planned = planSnapshotLeaves(scores, wallets);
  if (planned.leaves.length === 0) {
    io.log(
      `[marketing-poll] ${campaign.ticker}: no leaves (scores=${scores.length}, no wallet=${planned.skippedNoWallet}, zero=${planned.skippedZero})`
    );
    return;
  }
  const built = buildSnapshot(planned.leaves, chain);
  if (built.rootHex === allocation.snapshotRoot) {
    io.log(`[marketing-poll] ${campaign.ticker}: root unchanged (${built.participantCount} wallets) — nothing to publish`);
    return;
  }

  const version = Math.max(campaign.lastSnapshotVersion, allocation.snapshotVersion) + 1;
  const snapshotId = await io.writeSnapshot(campaign.id, built, version, now);
  await io.updateCampaign(campaign.id, { lastSnapshotVersion: version });
  summary.snapshotsWritten++;

  const tx = await io.publish(campaign, built);
  if (!tx) {
    summary.publishSkipped++;
    io.log(
      `[marketing-poll] ${campaign.ticker}: snapshot v${version} written (root ${built.rootHex.slice(0, 16)}…) — ` +
        `PUBLISH SKIPPED: no authority key configured for ${chain}`
    );
    return;
  }
  await io.markSnapshotPublished(snapshotId, tx, now);
  summary.snapshotsPublished++;
  io.log(`[marketing-poll] ${campaign.ticker}: snapshot v${version} published ${tx}`);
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

/* ── Default IO: Prisma + X API + RPC ────────────────────────────────── */
//
// Dynamically imported so this module's static import graph carries no
// PrismaClient and no RPC client — the verify gate imports the planners
// above with nothing but Intl, regexes and node:crypto behind them.

export async function defaultPollIo(): Promise<PollIo> {
  const [{ prisma }, { Prisma }, tokenCrypto, oauth, api, campaignsLib, solana, evm] = await Promise.all([
    import("@/lib/prisma"),
    import("@prisma/client"),
    import("@/lib/marketing/x/tokenCrypto"),
    import("@/lib/marketing/x/oauth"),
    import("@/lib/marketing/x/api"),
    import("@/lib/marketing/campaigns"),
    import("@/lib/marketing/onchain/solana"),
    import("@/lib/marketing/onchain/evm"),
  ]);

  // One predicate for the load and both counts, so the gate, the page and the
  // recount can never disagree about which rows are "unread since the start".
  const unpolledSince = (since: Date) => ({
    revokedAt: null,
    OR: [{ lastPolledAt: null }, { lastPolledAt: { lt: since } }],
  });

  return {
    async loadCampaigns() {
      const rows = await prisma.marketingCampaign.findMany({
        select: {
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
        },
        orderBy: { registeredAt: "asc" },
      });
      return rows;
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

    resolveWallets: (userIds, chain) => campaignsLib.resolveWalletsForUsers(userIds, chain),

    resolveAllWalletsForUser: (userId, chain) => campaignsLib.resolveAllWalletsForUser(userId, chain),

    authorityAddress: (chain) => (chain === "solana" ? solana.authorityAddress() : evm.authorityAddress()),

    async readAllocation(campaign) {
      if (!campaign.mint) return null;
      if (campaign.chain === "solana") {
        const r = await solana.readAllocation(campaign.mint);
        return r ? { address: r.address, allocation: r.allocation } : null;
      }
      if (campaign.chain === "robinhood") {
        const r = await evm.readAllocation(campaign.mint);
        return r ? { address: r.address, allocation: r.allocation } : null;
      }
      return null;
    },

    async updateCampaign(campaignId, patch) {
      await prisma.marketingCampaign.update({ where: { id: campaignId }, data: patch });
    },

    async writeSnapshot(campaignId, snapshot, version, now) {
      const row = await prisma.marketingSnapshot.create({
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
      });
      return row.id;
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
      if (campaign.chain === "solana") return solana.findPublishSnapshotSignature(campaign.mint);
      if (campaign.chain === "robinhood") return evm.findSnapshotPublishedTx(campaign.mint);
      return null;
    },

    log: (line) => console.log(line),
  };
}
